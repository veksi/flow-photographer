import { compareVariant } from '../shared/design.ts';
import { screenStoreKey } from '../shared/screen-key.ts';
import type {
	CaptureScope,
	DesignLink,
	FigmaPlacements,
	Flow,
	Project,
	ScreenCaptures,
	ScreenRef,
} from '../shared/types.ts';
import { variantList } from '../shared/variants.ts';
import { screensInScope } from './capture-scope.ts';
import { figmaPageOf } from './design-link.ts';
import { scriptFor } from './figma-script.ts';
import type { ScriptData, ScriptFlow, ScriptScreen } from './figma-script.ts';

/**
 * What a placement places: the screenshots of a capture run's scope that are new or changed since they were last
 * placed, split into batches, each with its own built script. A batch is one `use_figma` call and one `upload_assets`
 * call, so it holds at most 60 pictures and its script at most what `use_figma` takes as code.
 */

export interface PlannedPicture {
	ref: ScreenRef;
	variant: string;
	/** Absolute path from the capture record. */
	file: string;
	/** Of the capture, to tell later whether it changed. */
	sha256: string;
	linked: boolean;
}
export interface Batch {
	/** `flow-photographer batch <n>`, from 1. */
	name: string;
	code: string;
	/** What `code` was built from: what main checks the script's answer against. */
	data: ScriptData;
	/** In the order the script returns its frames, which is the order of `upload_assets`' nodeIds. */
	pictures: PlannedPicture[];
}
export interface PlacementWork {
	fileKey: string;
	batches: Batch[];
	total: number;
}

const maxPictures = 60;

export const batchName = (n: number) => `flow-photographer batch ${n}`;

/** A flow's part in a batch: the flow as the script has it, and the picture of each frame, screen by screen. */
interface Part {
	flow: ScriptFlow;
	pictures: PlannedPicture[][];
}

/**
 * Flows with the same name would share a section in the page, so the second and later ones get ` (2)`, ` (3)`. It is
 * counted over the whole project, so a flow keeps its name whatever a run's scope is.
 */
function sectionNames(flows: Flow[]): Map<string, string> {
	const used = new Set<string>();
	const names = new Map<string, string>();

	for (const { id, name } of flows) {
		let unique = name;

		for (let n = 2; used.has(unique); n += 1) unique = `${name} (${n})`;
		used.add(unique);
		names.set(id, unique);
	}

	return names;
}

/** Null when nothing is to be placed (no Figma page, nothing new or changed in scope). */
export function placementWork({
	project,
	flows,
	scope,
	captures,
	placed,
	links,
}: {
	project: Project;
	flows: Flow[];
	scope: CaptureScope;
	/** By `screenStoreKey`. */
	captures: Record<string, ScreenCaptures>;
	placed: FigmaPlacements;
	/** By `screenStoreKey`. */
	links: Record<string, DesignLink>;
}): PlacementWork | null {
	const page = figmaPageOf(project.figmaPage ?? '');

	if (!page) return null;

	const { fileKey } = page;
	const variants = variantList(project.variants);
	const names = sectionNames(flows);
	const sections = Object.entries(placed.sections).filter(([, section]) => section.fileKey === fileKey);
	const parts: Part[] = [];

	for (const { flow, screens } of screensInScope(flows, scope)) {
		const sectionId = Object.hasOwn(placed.sections, flow.id) ? placed.sections[flow.id] : undefined;
		const scriptScreens: ScriptScreen[] = [];
		const pictures: PlannedPicture[][] = [];

		for (const { screen, place } of screens) {
			const key = screenStoreKey(flow.id, screen.id);
			const taken = captures[key]?.captures;
			const stored = Object.hasOwn(placed.frames, key) ? placed.frames[key] : undefined;
			const link = Object.hasOwn(links, key) ? links[key] : undefined;
			const compared = compareVariant(variants, taken, null);
			const row = String(place).padStart(2, '0');
			const frames: ScriptScreen['frames'] = [];
			const planned: PlannedPicture[] = [];

			for (const variant of variants) {
				const entry = taken && Object.hasOwn(taken, variant.name) ? taken[variant.name] : undefined;

				if (!entry) continue;

				const frame = stored && Object.hasOwn(stored, variant.name) ? stored[variant.name] : undefined;
				const known = frame?.fileKey === fileKey ? frame : null;

				if (known && known.sha256 === entry.sha256) continue;

				// Linked whatever file the design is in; only a design in this file can have its frame beside it.
				const linked = link !== undefined && variant.name === compared?.name;

				frames.push({
					variant: variant.name,
					name: `${row} ${screen.name} · ${variant.name}`,
					width: entry.width,
					height: entry.height,
					knownId: known?.nodeId ?? null,
					designId: linked && link.fileKey === fileKey ? link.nodeId : null,
				});
				planned.push({
					ref: { flowId: flow.id, screenId: screen.id },
					variant: variant.name,
					file: entry.file,
					sha256: entry.sha256,
					linked,
				});
			}

			if (!frames.length) continue;
			scriptScreens.push({ id: screen.id, row: place, frames });
			pictures.push(planned);
		}

		if (!scriptScreens.length) continue;
		parts.push({
			flow: {
				id: flow.id,
				name: names.get(flow.id) ?? flow.name,
				sectionId: sectionId?.fileKey === fileKey ? sectionId.nodeId : null,
				screens: scriptScreens,
			},
			pictures,
		});
	}

	if (!parts.length) return null;

	const appSections = sections.map(([, section]) => section.nodeId);
	// Every flow's section name, so a batch sees the sections the batches before it made.
	const appSectionNames = [...names.values()];
	const dataOf = (batch: Part[]): ScriptData => ({
		pageId: page.nodeId,
		appSections,
		appSectionNames,
		flows: batch.map((part) => part.flow),
	});
	const size = (batch: Part[]) => batch.reduce((sum, part) => sum + part.pictures.flat().length, 0);
	const fits = (batch: Part[]) => {
		if (size(batch) > maxPictures) return false;

		try {
			scriptFor(dataOf(batch));

			return true;
		} catch {
			return false;
		}
	};
	/** The batch with some of a flow's screens added: to the flow's own part when the batch ends with it. */
	const added = (batch: Part[], part: Part): Part[] => {
		const last = batch.at(-1);

		if (last?.flow.id !== part.flow.id) return [...batch, part];

		return [
			...batch.slice(0, -1),
			{
				flow: { ...last.flow, screens: [...last.flow.screens, ...part.flow.screens] },
				pictures: [...last.pictures, ...part.pictures],
			},
		];
	};

	const batches: Part[][] = [[]];

	for (const part of parts) {
		const current = batches[batches.length - 1] ?? [];
		const whole = added(current, part);

		if (fits(whole)) {
			batches[batches.length - 1] = whole;
		} else if (current.length > 0 && fits([part])) {
			batches.push([part]);
		} else {
			// A flow too big for a batch on its own goes screen by screen. A screen's variants stay together, and a
			// screen that is too big for an empty batch still gets one: `scriptFor` then says so.
			part.flow.screens.forEach((screen, index) => {
				const piece: Part = { flow: { ...part.flow, screens: [screen] }, pictures: [part.pictures[index] ?? []] };
				const open = batches[batches.length - 1] ?? [];
				const next = added(open, piece);

				if (open.length === 0 || fits(next)) batches[batches.length - 1] = next;
				else batches.push([piece]);
			});
		}
	}

	return {
		fileKey,
		batches: batches.map((batch, index) => {
			const data = dataOf(batch);

			return {
				name: batchName(index + 1),
				code: scriptFor(data),
				data,
				pictures: batch.flatMap((part) => part.pictures.flat()),
			};
		}),
		total: batches.reduce((sum, batch) => sum + size(batch), 0),
	};
}
