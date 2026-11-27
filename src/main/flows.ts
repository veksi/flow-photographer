import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { accessValues, flowStates, screenKinds } from '../shared/types.ts';
import type {
	Access,
	Flow,
	FlowEdit,
	FlowList,
	SaveFlowsResult,
	ScannedFlow,
	ScannedScreen,
	Screen,
} from '../shared/types.ts';
import { slug, uniqueId } from './flow-ids.ts';
import { uuidPattern } from './projects.ts';
import { createQueue, damagedPath, writeAtomic } from './storage.ts';

/**
 * The flows of a project and the screens in each, as the designer will pick them for screenshots.
 *
 * Claude's scan suggests the list; the designer edits it. Ids stay put across scans and edits,
 * because screenshots, Figma frames and recipes are filed under `<flow id>:<screen id>`. A rescan
 * therefore merges into the list: it keeps the designer's edits and order, adds what is new, and
 * marks what it no longer finds instead of deleting it.
 *
 * Nothing is thrown away. A deleted or ignored flow and a deleted screen stay in the list with their
 * state, and a save changes only what it sends: whatever it leaves out stays as it is, in its place.
 *
 * Stored per project in `<userData>/flows/<project id>.json`.
 */

export type FlowStore = ReturnType<typeof createFlowStore>;

/** What one scan may return. */
export const maxFlows = 40;
export const maxScreens = 15;
/** What a list may hold in all: scans add to it and keep what they no longer find. */
const maxStoredFlows = 500;
const maxStoredScreens = 100;
const maxName = 120;

const emptyList = (): FlowList => ({ scannedAt: null, dismissed: [], flows: [] });

/**
 * Merges one list of items into another by id: existing items keep their place (and their fields
 * when the designer edited them), new ones go at the end, and scanned items no longer found are
 * marked missing.
 *
 * A scanned item without an id is the one its name names, so a rescan finds it again; a repeat
 * within one scan gets `-2`, `-3`, … `skip` holds the ids not to add back, and the list stops
 * growing at `limit` items.
 */
function mergeById<
	T extends { id: string; origin: 'scan' | 'designer'; edited: boolean; missing: boolean },
	S extends { id?: string; name: string },
>(
	existing: T[],
	scanned: S[],
	skip: Set<string>,
	limit: number,
	build: (old: T | undefined, item: S, id: string) => T
): T[] {
	const byId = new Map(existing.map((item) => [item.id, item]));
	const seen = new Set<string>();
	const updated = new Map<string, T>();
	const added: T[] = [];

	for (const item of scanned) {
		const id = uniqueId(item.id || slug(item.name), seen);
		const old = byId.get(id);

		if (old) updated.set(id, build(old, item, id));
		else if (!skip.has(id) && existing.length + added.length < limit) added.push(build(undefined, item, id));
	}

	return [...existing.map((item) => updated.get(item.id) ?? { ...item, missing: item.origin === 'scan' }), ...added];
}

/**
 * Merges a scan into the list. `now` is the ISO time of the scan.
 */
export function mergeScan(list: FlowList, scanned: ScannedFlow[], now: string): FlowList {
	const flows = mergeById<Flow, ScannedFlow>(
		list.flows,
		scanned,
		new Set(list.dismissed),
		maxStoredFlows,
		(old, item, id) => {
			// The designer's choice always stands; the app's own check stands until the scan is sure.
			const keepAccess =
				old !== undefined &&
				(old.accessFrom === 'designer' || (old.accessFrom === 'check' && item.access === 'unknown'));

			return {
				id,
				name: old?.edited ? old.name : item.name,
				start: old?.edited ? old.start : item.start,
				access: keepAccess ? old.access : item.access,
				accessFrom: keepAccess ? old.accessFrom : ('scan' as const),
				origin: old?.origin ?? 'scan',
				edited: old?.edited ?? false,
				missing: false,
				state: old?.state ?? 'active',
				hiddenAt: old?.hiddenAt ?? null,
				addedAt: old?.addedAt ?? null,
				screens: mergeById<Screen, ScannedScreen>(
					old?.screens ?? [],
					item.screens,
					new Set(),
					maxStoredScreens,
					(oldScreen, screen, screenId) => ({
						id: screenId,
						name: oldScreen?.edited ? oldScreen.name : screen.name,
						kind: oldScreen?.edited ? oldScreen.kind : screen.kind,
						origin: oldScreen?.origin ?? 'scan',
						edited: oldScreen?.edited ?? false,
						missing: false,
						deleted: oldScreen?.deleted ?? false,
					})
				),
			};
		}
	);

	return { scannedAt: now, dismissed: list.dismissed, flows };
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim().slice(0, maxName) : '');

/**
 * Reads `claude -p --output-format json` output and checks the suggested flows. Text is trimmed
 * and the list capped, so a long answer can't flood the window.
 */
export function parseScanResult(stdout: string): { ok: true; flows: ScannedFlow[] } | { ok: false; message: string } {
	// What Claude answered is unchecked until the loops below have looked at it.
	let output: any;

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

	const parsed: ScannedFlow[] = [];

	for (const flow of flows.slice(0, maxFlows)) {
		const name = text(flow?.name);
		const start = text(flow?.start);

		if (!name || !start.startsWith('/') || !accessValues.includes(flow?.access) || !Array.isArray(flow?.screens)) {
			return { ok: false, message: `Claude's answer had a flow that doesn't fit: ${name || 'no name'}.` };
		}

		const screens: ScannedScreen[] = [];

		for (const screen of flow.screens.slice(0, maxScreens)) {
			const screenName = text(screen?.name);

			if (!screenName || !screenKinds.includes(screen?.kind)) {
				return { ok: false, message: `Claude's answer had a screen that doesn't fit in ${name}.` };
			}
			screens.push({ ...(text(screen.id) && { id: text(screen.id) }), name: screenName, kind: screen.kind });
		}
		parsed.push({ ...(text(flow.id) && { id: text(flow.id) }), name, start, access: flow.access, screens });
	}

	return { ok: true, flows: parsed };
}

/**
 * Checks what the editor sends against the stored list. Errors are keyed by position: `0.name`,
 * `2.screens.1.name`.
 */
function validateEdits(edits: FlowEdit[], list: FlowList): Record<string, string> {
	const errors: Record<string, string> = {};

	if (!Array.isArray(edits) || edits.length > maxStoredFlows) return { list: 'Not a list of flows.' };

	const byId = new Map(list.flows.map((flow) => [flow.id, flow]));
	const flowIds = new Set<string>();

	edits.forEach((flow, i) => {
		if (flow?.id && flowIds.has(flow.id)) errors[`${i}.id`] = 'This flow is in the list twice.';
		if (flow?.id) flowIds.add(flow.id);
		if (!text(flow?.name)) errors[`${i}.name`] = 'Enter a name.';
		if (!text(flow?.start).startsWith('/')) errors[`${i}.start`] = 'Start with a /, e.g. /offers/new.';
		if (!accessValues.includes(flow?.access)) errors[`${i}.access`] = 'Choose whether it needs a login.';
		if (!flowStates.includes(flow?.state)) errors[`${i}.state`] = 'Choose active, ignored or deleted.';
		if (!Array.isArray(flow?.screens) || flow.screens.length > maxStoredScreens) {
			errors[`${i}.screens`] = 'Not a list of screens.';

			return;
		}

		const screenIds = new Set<string>();

		flow.screens.forEach((screen, j) => {
			if (screen?.id && screenIds.has(screen.id)) errors[`${i}.screens.${j}.id`] = 'This screen is in the flow twice.';
			if (screen?.id) screenIds.add(screen.id);
			if (!text(screen?.name)) errors[`${i}.screens.${j}.name`] = 'Enter a name.';
			if (!screenKinds.includes(screen?.kind)) errors[`${i}.screens.${j}.kind`] = 'Choose page or state.';
			if (typeof screen?.deleted !== 'boolean') errors[`${i}.screens.${j}.deleted`] = 'Choose whether it is deleted.';
		});

		// Screens left out are kept, so they count too.
		const kept = flow.id ? (byId.get(flow.id)?.screens.filter((screen) => !screenIds.has(screen.id)).length ?? 0) : 0;

		if (flow.screens.length + kept > maxStoredScreens) {
			errors[`${i}.screens`] = `The flow is full: it holds at most ${maxStoredScreens} screens.`;
		}
	});

	// Flows left out are kept, so they count too.
	const kept = list.flows.filter((flow) => !flowIds.has(flow.id)).length;

	if (!Object.keys(errors).length && edits.length + kept > maxStoredFlows) {
		errors.list = `The list is full: it holds at most ${maxStoredFlows} flows.`;
	}

	return errors;
}

/**
 * The items sent, in the order sent, then each stored item that was not sent: right after the item
 * that precedes it in the stored order, or first when it was the first.
 */
function keepUnsent<T extends { id: string }>(stored: T[], sent: T[]): T[] {
	const result = [...sent];
	const sentIds = new Set(sent.map((item) => item.id));

	stored.forEach((item, i) => {
		const before = stored[i - 1];

		if (sentIds.has(item.id)) return;
		result.splice(before ? result.findIndex((other) => other.id === before.id) + 1 : 0, 0, item);
	});

	return result;
}

/**
 * Applies the editor's flows to the list. A save changes only what it sends: changed names mark
 * items as edited, a changed access becomes the designer's, new items get ids, and the state and
 * deleted flags are taken as sent. Flows and screens left out are kept, in their place. `now` is
 * the ISO time a flow leaves `active`.
 */
function applyEdits(list: FlowList, edits: FlowEdit[], now: string): FlowList {
	const byId = new Map(list.flows.map((flow) => [flow.id, flow]));
	const taken = new Set([...list.dismissed, ...byId.keys()]);
	const sent = edits.map((edit): Flow => {
		const old = edit.id ? byId.get(edit.id) : undefined;
		const name = text(edit.name);
		const start = text(edit.start);
		const screenById = new Map((old?.screens ?? []).map((screen) => [screen.id, screen]));
		const screenTaken = new Set(screenById.keys());
		const screens = edit.screens.map((screenEdit): Screen => {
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
				deleted: screenEdit.deleted,
			};
		});

		return {
			id: old?.id ?? uniqueId(slug(name), taken),
			name,
			start,
			access: edit.access,
			accessFrom: old && old.access === edit.access ? old.accessFrom : ('designer' as const),
			origin: old?.origin ?? 'designer',
			edited: old ? old.edited || old.name !== name || old.start !== start : true,
			missing: old?.missing ?? false,
			state: edit.state,
			hiddenAt: edit.state === 'active' ? null : old?.state === edit.state && old.hiddenAt ? old.hiddenAt : now,
			addedAt: old?.addedAt ?? null,
			screens: keepUnsent(old?.screens ?? [], screens),
		};
	});

	return { ...list, flows: keepUnsent(list.flows, sent) };
}

/**
 * A stored list with the fields lists had before states existed filled in: flows are active, and
 * screens are not deleted.
 */
function withDefaults(list: FlowList): FlowList {
	return {
		...list,
		flows: list.flows.map((flow) => ({
			...flow,
			state: flowStates.includes(flow.state) ? flow.state : 'active',
			hiddenAt: flow.hiddenAt ?? null,
			addedAt: flow.addedAt ?? null,
			screens: flow.screens.map((screen) => ({ ...screen, deleted: screen.deleted === true })),
		})),
	};
}

export function createFlowStore({ dataDir }: { dataDir: string }) {
	const flowsDir = path.join(dataDir, 'flows');
	const exclusive = createQueue();

	function fileOf(projectId: string): string {
		if (!uuidPattern.test(projectId)) throw new Error('Not a project id.');

		return path.join(flowsDir, `${projectId}.json`);
	}

	async function read(projectId: string): Promise<FlowList> {
		const file = fileOf(projectId);
		let content: string;

		try {
			content = await readFile(file, 'utf8');
		} catch {
			return emptyList();
		}
		try {
			const list = JSON.parse(content);

			if (Array.isArray(list?.flows) && Array.isArray(list?.dismissed)) return withDefaults(list);
		} catch {
			// Damaged: kept aside below.
		}
		await rename(file, damagedPath(file)).catch(() => undefined);

		return emptyList();
	}

	async function write(projectId: string, list: FlowList): Promise<FlowList> {
		await mkdir(flowsDir, { recursive: true });
		await writeAtomic(fileOf(projectId), `${JSON.stringify(list, null, '\t')}\n`);

		return list;
	}

	return {
		get: (projectId: string) => exclusive(() => read(projectId)),

		applyScan: (projectId: string, scanned: ScannedFlow[], now: string) =>
			exclusive(async () => write(projectId, mergeScan(await read(projectId), scanned, now))),

		saveEdits: (projectId: string, edits: FlowEdit[], now: string = new Date().toISOString()) =>
			exclusive(async (): Promise<SaveFlowsResult> => {
				const list = await read(projectId);
				const errors = validateEdits(edits, list);

				if (Object.keys(errors).length) return { ok: false, errors };

				return { ok: true, list: await write(projectId, applyEdits(list, edits, now)) };
			}),

		/**
		 * Sets the access of flows the app checked itself, unless the designer set it meanwhile.
		 * `checked` is by flow id.
		 */
		setCheckedAccess: (projectId: string, checked: Record<string, Access>) =>
			exclusive(async () => {
				const list = await read(projectId);

				return write(projectId, {
					...list,
					flows: list.flows.map((flow) =>
						checked[flow.id] && flow.accessFrom !== 'designer'
							? { ...flow, access: checked[flow.id] as Access, accessFrom: 'check' }
							: flow
					),
				});
			}),

		remove: (projectId: string) => exclusive(() => rm(fileOf(projectId), { force: true })),
	};
}
