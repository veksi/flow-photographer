export interface ScriptFrame {
	variant: string;
	/** `NN Screen name · variant`. */
	name: string;
	width: number;
	height: number;
	knownId: string | null;
	/** The linked design frame, when it is in this file. */
	designId: string | null;
}
export interface ScriptScreen {
	id: string;
	row: number;
	frames: ScriptFrame[];
}
export interface ScriptFlow {
	id: string;
	name: string;
	sectionId: string | null;
	screens: ScriptScreen[];
}
export interface ScriptData {
	pageId: string | null;
	/** Ids of every section the app made on this page, to place a new one below them. */
	appSections: string[];
	/** Names of the sections of every flow in the project, so a batch sees the sections other batches made. */
	appSectionNames: string[];
	flows: ScriptFlow[];
}
export interface ScriptResult {
	sections: { flowId: string; nodeId: string; how: 'made' | 'found' | 'reused' }[];
	frames: { flowId: string; screenId: string; variant: string; nodeId: string }[];
}

/** The subset of Figma's Plugin API the script uses; member names as in Figma's documented API. */
export interface FigmaNodeSubset {
	readonly id: string;
	readonly type: string;
	name: string;
	x: number;
	y: number;
	readonly width: number;
	readonly height: number;
	readonly parent: FigmaParentSubset | null;
}
export interface FigmaParentSubset extends FigmaNodeSubset {
	/** Of a frame: `'NONE'` unless it lays out its children itself. */
	readonly layoutMode?: string;
	readonly children: readonly FigmaNodeSubset[];
	appendChild(child: FigmaNodeSubset): void;
}
export interface FigmaSectionSubset extends FigmaParentSubset {
	resizeWithoutConstraints(width: number, height: number): void;
}
export interface FigmaFrameSubset extends FigmaParentSubset {
	fills: readonly unknown[];
	resize(width: number, height: number): void;
}
export interface FigmaSubset {
	readonly root: { readonly children: readonly FigmaParentSubset[] };
	readonly currentPage: FigmaParentSubset;
	getNodeByIdAsync(id: string): Promise<FigmaNodeSubset | null>;
	setCurrentPageAsync(page: FigmaParentSubset): Promise<void>;
	createSection(): FigmaSectionSubset;
	createFrame(): FigmaFrameSubset;
}

/**
 * The script `use_figma` runs in the Figma file. Its source is sent as text (`String(placeFrames)`), so it uses only
 * its two parameters and erasable syntax: no imports, no module-level values, no helpers outside it.
 * It never deletes, moves or renames a node it didn't make in this call.
 */
export async function placeFrames(figma: FigmaSubset, data: ScriptData): Promise<ScriptResult> {
	const GAP = 80;
	const ROW_GAP = 160;
	const PADDING = 80;
	const SECTION_GAP = 400;

	const pageOf = (node: FigmaNodeSubset | null): FigmaParentSubset | null => {
		let at = node;
		while (at && at.type !== 'PAGE') at = at.parent;
		return at as FigmaParentSubset | null;
	};
	const lowestBottom = (nodes: readonly FigmaNodeSubset[]) => Math.max(...nodes.map((node) => node.y + node.height));
	const rightmost = (nodes: readonly FigmaNodeSubset[]) =>
		nodes.reduce((last, node) => (node.x + node.width > last.x + last.width ? node : last));

	const page =
		data.pageId === null ? (figma.root.children[0] ?? null) : pageOf(await figma.getNodeByIdAsync(data.pageId));
	if (!page) throw new Error('The Figma page is gone.');
	await figma.setCurrentPageAsync(page);

	const madeSections: FigmaNodeSubset[] = [];
	const nextSectionY = async () => {
		const appSections = new Set<FigmaNodeSubset>();
		for (const id of data.appSections) {
			const node = await figma.getNodeByIdAsync(id);
			if (node && node.parent && node.parent.id === page.id) appSections.add(node);
		}
		for (const node of page.children) {
			if (node.type === 'SECTION' && data.appSectionNames.includes(node.name)) appSections.add(node);
		}
		const above = appSections.size > 0 ? [...appSections, ...madeSections] : page.children;
		return above.length > 0 ? lowestBottom(above) + SECTION_GAP : 0;
	};

	const designs = new Map<string, FigmaNodeSubset | null>();
	const designFrame = async (id: string) => {
		if (!designs.has(id)) {
			const node = await figma.getNodeByIdAsync(id);
			const parent = node?.parent ?? null;
			// Only beside a design that sits on a page, in a section or in a frame without auto layout: anywhere else a
			// frame cannot be added, or adding it would move the designer's own nodes.
			const usable =
				node !== null &&
				node.type !== 'PAGE' &&
				node.type !== 'DOCUMENT' &&
				parent !== null &&
				(parent.type === 'PAGE' ||
					parent.type === 'SECTION' ||
					(parent.type === 'FRAME' && parent.layoutMode === 'NONE'));
			designs.set(id, usable ? node : null);
		}
		return designs.get(id) ?? null;
	};

	const result: ScriptResult = { sections: [], frames: [] };
	const used = new Set<string>();

	for (const flow of data.flows) {
		let home: FigmaSectionSubset | null = null;
		let how: 'found' | 'reused' = 'reused';
		const fresh = { section: false };
		if (flow.sectionId !== null) {
			const node = await figma.getNodeByIdAsync(flow.sectionId);
			if (node && node.type === 'SECTION' && pageOf(node)?.id === page.id) home = node as FigmaSectionSubset;
		}
		if (!home) {
			how = 'found';
			home = (page.children.find((node) => node.type === 'SECTION' && node.name === flow.name) ??
				null) as FigmaSectionSubset | null;
		}
		// A new section is made when the first frame goes into it, never for a flow whose frames all go beside designs.
		const homeOf = async (): Promise<FigmaSectionSubset> => {
			if (!home) {
				fresh.section = true;
				const y = await nextSectionY();
				home = figma.createSection();
				home.name = flow.name;
				home.x = 0;
				home.y = y;
				madeSections.push(home);
			}
			return home;
		};

		const placed = new Map<ScriptFrame, FigmaNodeSubset>();
		const madeHere: FigmaNodeSubset[] = [];
		const screens = [...flow.screens].sort((a, b) => a.row - b.row);
		for (const screen of screens) {
			// What exists comes first, so what is missing goes after the last frame of the row.
			for (const frame of screen.frames) {
				const design = frame.designId !== null ? await designFrame(frame.designId) : null;
				const inside: FigmaParentSubset | null = design?.parent ?? home;
				let found: FigmaNodeSubset | null = null;
				if (frame.knownId !== null) {
					const node = await figma.getNodeByIdAsync(frame.knownId);
					if (node && node.type === 'FRAME' && !used.has(node.id)) found = node;
				}
				if (!found && inside) {
					found =
						inside.children.find((node) => node.type === 'FRAME' && node.name === frame.name && !used.has(node.id)) ??
						null;
				}
				if (found) {
					used.add(found.id);
					placed.set(frame, found);
				}
			}
			for (const frame of screen.frames) {
				if (placed.has(frame)) continue;
				const design = frame.designId !== null ? await designFrame(frame.designId) : null;
				const inside: FigmaParentSubset = design?.parent ?? (await homeOf());
				const row: FigmaNodeSubset[] = screen.frames
					.map((other) => placed.get(other))
					.filter((node): node is FigmaNodeSubset => !!node && node.parent?.id === inside.id);
				if (design) row.push(design);
				let x = PADDING;
				let y = inside.children.length > 0 ? lowestBottom(inside.children) + ROW_GAP : PADDING;
				if (row.length > 0) {
					const last = rightmost(row);
					x = last.x + last.width + GAP;
					y = last.y;
				}
				const made = figma.createFrame();
				made.name = frame.name;
				made.resize(frame.width, frame.height);
				made.fills = [];
				inside.appendChild(made);
				made.x = x;
				made.y = y;
				used.add(made.id);
				placed.set(frame, made);
				if (inside.id === home?.id) madeHere.push(made);
			}
		}

		if (home && (fresh.section || madeHere.length > 0)) {
			const right = Math.max(PADDING, ...madeHere.map((node) => node.x + node.width)) + PADDING;
			const bottom = Math.max(PADDING, ...madeHere.map((node) => node.y + node.height)) + PADDING;
			if (fresh.section) home.resizeWithoutConstraints(right, bottom);
			else home.resizeWithoutConstraints(Math.max(home.width, right), Math.max(home.height, bottom));
		}

		if (home) result.sections.push({ flowId: flow.id, nodeId: home.id, how: fresh.section ? 'made' : how });
		for (const screen of flow.screens) {
			for (const frame of screen.frames) {
				const node = placed.get(frame);
				if (!node) throw new Error('A frame was not placed.');
				result.frames.push({ flowId: flow.id, screenId: screen.id, variant: frame.variant, nodeId: node.id });
			}
		}
	}
	return result;
}

/** What `use_figma` accepts as `code`, at most. */
const codeLimit = 50_000;

/** The `use_figma` code for one batch: the data as one JSON literal, then the fixed script. */
export function scriptFor(data: ScriptData): string {
	const code = `const data = ${JSON.stringify(data)};\nreturn await (${String(placeFrames)})(figma, data);`;
	if (code.length > codeLimit) {
		throw new Error(`The Figma script is ${code.length} characters long; the limit is ${codeLimit}.`);
	}
	return code;
}

const nodeIdPattern = /^\d+:\d+$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isNodeId = (value: unknown): value is string => typeof value === 'string' && nodeIdPattern.test(value);
const hows = new Set(['made', 'found', 'reused']);

/**
 * What main accepts back: one frame per asked screen and variant, ids in `123:456` form, and a section for each flow
 * that has a frame without a design to go beside. Nothing else. Null otherwise.
 */
export function checkedResult(data: ScriptData, value: unknown): ScriptResult | null {
	if (!isRecord(value) || !Array.isArray(value.sections) || !Array.isArray(value.frames)) return null;
	const nodeIds = new Set<string>();

	const sections = new Map<string, ScriptResult['sections'][number]>();
	for (const entry of value.sections) {
		if (!isRecord(entry) || typeof entry.flowId !== 'string' || !isNodeId(entry.nodeId)) return null;
		if (typeof entry.how !== 'string' || !hows.has(entry.how)) return null;
		if (sections.has(entry.flowId) || nodeIds.has(entry.nodeId)) return null;
		nodeIds.add(entry.nodeId);
		sections.set(entry.flowId, { flowId: entry.flowId, nodeId: entry.nodeId, how: entry.how as 'made' });
	}

	const keyOf = (flowId: string, screenId: string, variant: string) => JSON.stringify([flowId, screenId, variant]);
	const frames = new Map<string, ScriptResult['frames'][number]>();
	for (const entry of value.frames) {
		if (!isRecord(entry) || typeof entry.flowId !== 'string' || typeof entry.screenId !== 'string') return null;
		if (typeof entry.variant !== 'string' || !isNodeId(entry.nodeId)) return null;
		const key = keyOf(entry.flowId, entry.screenId, entry.variant);
		if (frames.has(key) || nodeIds.has(entry.nodeId)) return null;
		nodeIds.add(entry.nodeId);
		frames.set(key, { flowId: entry.flowId, screenId: entry.screenId, variant: entry.variant, nodeId: entry.nodeId });
	}

	const checked: ScriptResult = { sections: [], frames: [] };
	for (const flow of data.flows) {
		const section = sections.get(flow.id);
		// A flow whose frames all go beside designs may have no section: the script makes one only for a frame in it.
		if (section) checked.sections.push(section);
		else if (flow.screens.some((screen) => screen.frames.some((frame) => frame.designId === null))) return null;
		for (const screen of flow.screens) {
			for (const frame of screen.frames) {
				const asked = frames.get(keyOf(flow.id, screen.id, frame.variant));
				if (!asked) return null;
				checked.frames.push(asked);
			}
		}
	}
	if (sections.size !== checked.sections.length || frames.size !== checked.frames.length) return null;
	return checked;
}
