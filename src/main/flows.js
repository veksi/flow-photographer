import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { uuidPattern, writeAtomic } from './projects.js';

/**
 * The flows of a project and the screens in each, as the designer will pick them for screenshots.
 *
 * Claude's scan suggests the list; the designer edits it. Ids stay put across scans and edits,
 * because screenshots, Figma frames and recipes are filed under `<flow id>:<screen id>`. A rescan
 * therefore merges into the list: it keeps the designer's edits and order, adds what is new, and
 * marks what it no longer finds instead of deleting it.
 *
 * Stored per project in `<userData>/flows/<project id>.json`.
 */

/** @typedef {'logged-in' | 'logged-out' | 'unknown'} Access */

/**
 * @typedef {object} Screen
 * @property {string} id Unique within its flow.
 * @property {string} name
 * @property {'page' | 'state'} kind A page of its own, or a state of a page (a modal, an error, an empty list).
 * @property {'scan' | 'designer'} origin
 * @property {boolean} edited The designer changed it, so a rescan leaves it alone.
 * @property {boolean} missing The last scan no longer found it.
 */

/**
 * @typedef {object} Flow
 * @property {string} id Unique within the project.
 * @property {string} name
 * @property {string} start URL path where the flow starts.
 * @property {Access} access Whether the flow starts behind the login.
 * @property {'scan' | 'check' | 'designer'} accessFrom Who decided `access`.
 * @property {'scan' | 'designer'} origin
 * @property {boolean} edited
 * @property {boolean} missing
 * @property {Screen[]} screens
 */

/**
 * @typedef {object} FlowList
 * @property {string | null} scannedAt
 * @property {string[]} dismissed Ids of scanned flows the designer deleted; rescans don't add them back.
 * @property {Flow[]} flows
 */

/**
 * What a scan suggests, and what the editor sends. `id` is missing for new items.
 *
 * @typedef {{ id?: string, name: string, kind: 'page' | 'state' }} ScannedScreen
 * @typedef {{ id?: string, name: string, start: string, access: Access, screens: ScannedScreen[] }} ScannedFlow
 */

const maxFlows = 40;
const maxScreens = 15;
const maxName = 120;
const accessValues = ['logged-in', 'logged-out', 'unknown'];
const kinds = ['page', 'state'];

/** @returns {FlowList} */
const emptyList = () => ({ scannedAt: null, dismissed: [], flows: [] });

/**
 * A short kebab-case id from a name: lowercase ASCII letters and digits, at most 48 characters.
 *
 * @param {string} name
 */
export function slug(name) {
	const id = name
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 48)
		.replace(/-+$/, '');

	return id || 'item';
}

/**
 * `wanted` when free, otherwise `wanted-2`, `wanted-3`, …
 *
 * @param {string} wanted
 * @param {Set<string>} taken Updated with the id returned.
 */
function uniqueId(wanted, taken) {
	let id = wanted;

	for (let n = 2; taken.has(id); n++) id = `${wanted}-${n}`;
	taken.add(id);

	return id;
}

/**
 * Merges one list of items into another by id: existing items keep their place (and their fields
 * when the designer edited them), new ones go at the end, and scanned items no longer found are
 * marked missing.
 *
 * @template {{ id: string, origin: 'scan' | 'designer', edited: boolean, missing: boolean }} T
 * @template {{ id?: string, name: string }} S
 * @param {T[]} existing
 * @param {S[]} scanned
 * @param {Set<string>} skip Ids not to add back.
 * @param {(old: T | undefined, item: S, id: string) => T} build
 */
function mergeById(existing, scanned, skip, build) {
	const byId = new Map(existing.map((item) => [item.id, item]));
	const taken = new Set([...byId.keys(), ...skip]);
	/** @type {Map<string, T>} */
	const updated = new Map();
	/** @type {T[]} */
	const added = [];

	for (const item of scanned) {
		const old = item.id ? byId.get(item.id) : undefined;

		if (old && !updated.has(old.id)) updated.set(old.id, build(old, item, old.id));
		else if (!(item.id && skip.has(item.id)))
			added.push(build(undefined, item, uniqueId(item.id || slug(item.name), taken)));
	}

	return [...existing.map((item) => updated.get(item.id) ?? { ...item, missing: item.origin === 'scan' }), ...added];
}

/**
 * @param {FlowList} list
 * @param {ScannedFlow[]} scanned
 * @param {string} now ISO time of the scan.
 * @returns {FlowList}
 */
export function mergeScan(list, scanned, now) {
	const flows = mergeById(list.flows, scanned, new Set(list.dismissed), (old, item, id) => {
		// The designer's choice always stands; the app's own check stands until the scan is sure.
		const keepAccess =
			old && (old.accessFrom === 'designer' || (old.accessFrom === 'check' && item.access === 'unknown'));

		return {
			id,
			name: old?.edited ? old.name : item.name,
			start: old?.edited ? old.start : item.start,
			access: keepAccess ? old.access : item.access,
			accessFrom: keepAccess ? old.accessFrom : 'scan',
			origin: old?.origin ?? 'scan',
			edited: old?.edited ?? false,
			missing: false,
			screens: mergeById(old?.screens ?? [], item.screens, new Set(), (oldScreen, screen, screenId) => ({
				id: screenId,
				name: oldScreen?.edited ? oldScreen.name : screen.name,
				kind: oldScreen?.edited ? oldScreen.kind : screen.kind,
				origin: oldScreen?.origin ?? 'scan',
				edited: oldScreen?.edited ?? false,
				missing: false,
			})),
		};
	});

	return { scannedAt: now, dismissed: list.dismissed, flows };
}

/** @param {unknown} value */
const text = (value) => (typeof value === 'string' ? value.trim().slice(0, maxName) : '');

/**
 * Reads `claude -p --output-format json` output and checks the suggested flows. Text is trimmed
 * and the list capped, so a long answer can't flood the window.
 *
 * @param {string} stdout
 * @returns {{ ok: true, flows: ScannedFlow[] } | { ok: false, message: string }}
 */
export function parseScanResult(stdout) {
	/** @type {any} */
	let output;

	try {
		output = JSON.parse(stdout);
	} catch {
		return { ok: false, message: "Claude's answer couldn't be read." };
	}
	if (output?.is_error) {
		return { ok: false, message: `Claude stopped: ${text(output.result) || 'no reason given'}` };
	}

	const flows = output?.structured_output?.flows;

	if (!Array.isArray(flows)) return { ok: false, message: "Claude's answer had no list of flows." };

	/** @type {ScannedFlow[]} */
	const parsed = [];

	for (const flow of flows.slice(0, maxFlows)) {
		const name = text(flow?.name);
		const start = text(flow?.start);

		if (!name || !start.startsWith('/') || !accessValues.includes(flow?.access) || !Array.isArray(flow?.screens)) {
			return { ok: false, message: `Claude's answer had a flow that doesn't fit: ${name || 'no name'}.` };
		}

		/** @type {ScannedScreen[]} */
		const screens = [];

		for (const screen of flow.screens.slice(0, maxScreens)) {
			const screenName = text(screen?.name);

			if (!screenName || !kinds.includes(screen?.kind)) {
				return { ok: false, message: `Claude's answer had a screen that doesn't fit in ${name}.` };
			}
			screens.push({ ...(text(screen.id) && { id: text(screen.id) }), name: screenName, kind: screen.kind });
		}
		parsed.push({ ...(text(flow.id) && { id: text(flow.id) }), name, start, access: flow.access, screens });
	}

	return { ok: true, flows: parsed };
}

/**
 * Checks what the editor sends. Errors are keyed by position: `0.name`, `2.screens.1.name`.
 *
 * @param {ScannedFlow[]} edits
 */
function validateEdits(edits) {
	/** @type {Record<string, string>} */
	const errors = {};

	if (!Array.isArray(edits) || edits.length > maxFlows * 2) return { list: 'Not a list of flows.' };
	edits.forEach((flow, i) => {
		if (!text(flow?.name)) errors[`${i}.name`] = 'Enter a name.';
		if (!text(flow?.start).startsWith('/')) errors[`${i}.start`] = 'Start with a /, e.g. /offers/new.';
		if (!accessValues.includes(flow?.access)) errors[`${i}.access`] = 'Choose whether it needs a login.';
		if (!Array.isArray(flow?.screens) || flow.screens.length > maxScreens * 2) {
			errors[`${i}.screens`] = 'Not a list of screens.';

			return;
		}
		flow.screens.forEach((screen, j) => {
			if (!text(screen?.name)) errors[`${i}.screens.${j}.name`] = 'Enter a name.';
			if (!kinds.includes(screen?.kind)) errors[`${i}.screens.${j}.kind`] = 'Choose page or state.';
		});
	});

	return errors;
}

/**
 * Applies the editor's list: changed names mark items as edited, a changed access becomes the
 * designer's, new items get ids, and deleted scanned flows are remembered as dismissed.
 *
 * @param {FlowList} list
 * @param {ScannedFlow[]} edits
 * @returns {FlowList}
 */
function applyEdits(list, edits) {
	const byId = new Map(list.flows.map((flow) => [flow.id, flow]));
	const taken = new Set([
		...list.dismissed,
		...edits.flatMap((flow) => (flow.id && byId.has(flow.id) ? [flow.id] : [])),
	]);
	/** @type {Flow[]} */
	const flows = edits.map((edit) => {
		const old = edit.id ? byId.get(edit.id) : undefined;
		const name = text(edit.name);
		const start = text(edit.start);
		const screenById = new Map((old?.screens ?? []).map((screen) => [screen.id, screen]));
		const screenTaken = new Set(edit.screens.flatMap((s) => (s.id && screenById.has(s.id) ? [s.id] : [])));

		return {
			id: old?.id ?? uniqueId(slug(name), taken),
			name,
			start,
			access: edit.access,
			accessFrom: old && old.access === edit.access ? old.accessFrom : 'designer',
			origin: old?.origin ?? 'designer',
			edited: old ? old.edited || old.name !== name || old.start !== start : true,
			missing: old?.missing ?? false,
			screens: edit.screens.map((screenEdit) => {
				const oldScreen = screenEdit.id ? screenById.get(screenEdit.id) : undefined;
				const screenName = text(screenEdit.name);

				return {
					id: oldScreen?.id ?? uniqueId(slug(screenName), screenTaken),
					name: screenName,
					kind: screenEdit.kind,
					origin: oldScreen?.origin ?? 'designer',
					edited: oldScreen
						? oldScreen.edited || oldScreen.name !== screenName || oldScreen.kind !== screenEdit.kind
						: true,
					missing: oldScreen?.missing ?? false,
				};
			}),
		};
	});
	const kept = new Set(flows.map((flow) => flow.id));
	const dismissed = [
		...list.dismissed,
		...list.flows.filter((flow) => flow.origin === 'scan' && !kept.has(flow.id)).map((flow) => flow.id),
	];

	return { ...list, dismissed, flows };
}

/** @param {{ dataDir: string }} folders */
export function createFlowStore({ dataDir }) {
	const flowsDir = path.join(dataDir, 'flows');
	let queue = Promise.resolve();

	/**
	 * @template T
	 * @param {() => Promise<T>} change
	 * @returns {Promise<T>}
	 */
	function exclusive(change) {
		const result = queue.then(change, change);

		queue = result.then(
			() => undefined,
			() => undefined
		);

		return result;
	}

	/** @param {string} projectId */
	function fileOf(projectId) {
		if (!uuidPattern.test(projectId)) throw new Error('Not a project id.');

		return path.join(flowsDir, `${projectId}.json`);
	}

	/**
	 * @param {string} projectId
	 * @returns {Promise<FlowList>}
	 */
	async function read(projectId) {
		const file = fileOf(projectId);
		let content;

		try {
			content = await readFile(file, 'utf8');
		} catch {
			return emptyList();
		}
		try {
			const list = JSON.parse(content);

			if (Array.isArray(list?.flows) && Array.isArray(list?.dismissed)) return list;
		} catch {
			// Damaged: kept aside below.
		}
		await rename(file, `${file}.damaged-${Date.now()}`).catch(() => undefined);

		return emptyList();
	}

	/**
	 * @param {string} projectId
	 * @param {FlowList} list
	 */
	async function write(projectId, list) {
		await mkdir(flowsDir, { recursive: true });
		await writeAtomic(fileOf(projectId), `${JSON.stringify(list, null, '\t')}\n`);

		return list;
	}

	return {
		/** @param {string} projectId */
		get: (projectId) => exclusive(() => read(projectId)),

		/**
		 * @param {string} projectId
		 * @param {ScannedFlow[]} scanned
		 * @param {string} now
		 */
		applyScan: (projectId, scanned, now) =>
			exclusive(async () => write(projectId, mergeScan(await read(projectId), scanned, now))),

		/**
		 * @param {string} projectId
		 * @param {ScannedFlow[]} edits
		 * @returns {Promise<{ ok: true, list: FlowList } | { ok: false, errors: Record<string, string> }>}
		 */
		saveEdits: (projectId, edits) =>
			exclusive(async () => {
				const errors = validateEdits(edits);

				if (Object.keys(errors).length) return { ok: false, errors };

				return { ok: true, list: await write(projectId, applyEdits(await read(projectId), edits)) };
			}),

		/**
		 * Sets the access of flows the app checked itself, unless the designer set it meanwhile.
		 *
		 * @param {string} projectId
		 * @param {Record<string, Access>} checked By flow id.
		 */
		setCheckedAccess: (projectId, checked) =>
			exclusive(async () => {
				const list = await read(projectId);

				return write(projectId, {
					...list,
					flows: list.flows.map((flow) =>
						checked[flow.id] && flow.accessFrom !== 'designer'
							? { ...flow, access: /** @type {Access} */ (checked[flow.id]), accessFrom: 'check' }
							: flow
					),
				});
			}),

		/** @param {string} projectId */
		remove: (projectId) => exclusive(() => rm(fileOf(projectId), { force: true })),
	};
}
