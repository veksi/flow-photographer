import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { accessValues, flowStates, screenKinds } from '../shared/types.ts';
import type {
	Access,
	Conflict,
	ConflictChoice,
	Flow,
	FlowEdit,
	FlowList,
	SaveFlowsResult,
	ScannedFlow,
	ScannedScreen,
	Screen,
	SharedFlowList,
	Similar,
} from '../shared/types.ts';
import { isLocalPath } from './capture-tools/recipe.ts';
import { checkFlowList } from './flow-check.ts';
import { slug, uniqueId } from './flow-ids.ts';
import { maxStoredFlows, maxStoredScreens, mergeScan, newFlow, newScreen } from './merge-scan.ts';
import { uuidPattern } from './projects.ts';
import { createQueue, damagedPath, writeAtomic } from './storage.ts';

/**
 * The flows of a project and the screens in each, as the designer will pick them for screenshots.
 *
 * Claude's scan suggests the list; the designer edits it. Ids stay put across scans and edits,
 * because screenshots, Figma frames and recipes are filed under `<flow id>:<screen id>`. A rescan
 * therefore only adds to the list (see `merge-scan.ts`): it changes nothing that is there and marks
 * what it no longer finds instead of deleting it.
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
export const maxName = 120;
/** The longest start path a flow may have, one limit for the scan, the editor and a share. */
export const maxStart = 2000;
const maxReason = 200;
/** What one flow, or the shared list, may name: the longest file list and path the store keeps. */
export const maxFiles = 30;
const maxPath = 300;

const emptyList = (): FlowList => ({
	scannedAt: null,
	dismissed: [],
	flows: [],
	conflicts: [],
	resolved: [],
	sharedFiles: [],
});

/** A start is a path on the test address: one slash first, no host, backslash or control character. */
export const isStartPath = (value: unknown): value is string => isLocalPath(value) && value.length <= maxStart;

const text = (value: unknown, max = maxName): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/**
 * The file paths in a scan answer, cleaned so they can be matched against `git diff` output: strings
 * only, trimmed, a leading `./` and trailing slashes dropped. Refused: an absolute path, one with a `.`
 * or `..` segment (a lone `.` would be the whole repo) or a backslash (git names files with `/`), an
 * empty one and one over 300 characters. Repeats are dropped and the first 30 kept. Anything that is
 * not a list gives `[]`.
 */
export function repoPaths(value: unknown): string[] {
	if (!Array.isArray(value)) return [];

	const paths = new Set<string>();

	for (const entry of value) {
		if (typeof entry !== 'string') continue;

		const file = entry
			.trim()
			.replace(/^(\.\/)+/, '')
			.replace(/\/+$/, '');

		if (!file || file.length > maxPath || file.startsWith('/') || file.includes('\\')) continue;
		if (file.split('/').some((part) => part === '.' || part === '..')) continue;
		paths.add(file);
		if (paths.size === maxFiles) break;
	}

	return [...paths];
}

/** The hidden item Claude says a scanned item duplicates: kept only with both an id and a reason. */
function similar(value: any): { similarTo: Similar } | undefined {
	const id = text(value?.id);
	const reason = text(value?.reason, maxReason);

	return id && reason ? { similarTo: { id, reason } } : undefined;
}

/**
 * Reads `claude -p --output-format json` output and checks the suggested flows. Text is trimmed
 * and the list capped, so a long answer can't flood the window.
 */
export function parseScanResult(
	stdout: string
): { ok: true; flows: ScannedFlow[]; sharedFiles: string[] } | { ok: false; message: string } {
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
		// One past the limit, so a start that is too long is refused rather than cut.
		const start = text(flow?.start, maxStart + 1);

		if (!name || !isStartPath(start) || !accessValues.includes(flow?.access) || !Array.isArray(flow?.screens)) {
			return { ok: false, message: `Claude's answer had a flow that doesn't fit: ${name || 'no name'}.` };
		}

		const screens: ScannedScreen[] = [];

		for (const screen of flow.screens.slice(0, maxScreens)) {
			const screenName = text(screen?.name);

			if (!screenName || !screenKinds.includes(screen?.kind)) {
				return { ok: false, message: `Claude's answer had a screen that doesn't fit in ${name}.` };
			}
			screens.push({
				...(text(screen.id) && { id: text(screen.id) }),
				name: screenName,
				kind: screen.kind,
				...similar(screen.similarTo),
			});
		}
		parsed.push({
			...(text(flow.id) && { id: text(flow.id) }),
			name,
			start,
			access: flow.access,
			files: repoPaths(flow.files),
			screens,
			...similar(flow.similarTo),
		});
	}

	return { ok: true, flows: parsed, sharedFiles: repoPaths(output.structured_output.sharedFiles) };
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
		if (!isStartPath(text(flow?.start, maxStart + 1))) errors[`${i}.start`] = 'Start with a /, e.g. /offers/new.';
		// Without an access the stored one stays, so only a new flow must carry one.
		const isNew = !flow?.id || !byId.has(flow.id);

		if (flow?.access === undefined ? isNew : !accessValues.includes(flow.access)) {
			errors[`${i}.access`] = 'Choose whether it needs a login.';
		}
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
 * items as edited, a changed access becomes the designer's (an edit without one keeps the stored access), new items get ids, and the state and
 * deleted flags are taken as sent. Flows and screens left out are kept, in their place. `now` is
 * the ISO time a flow leaves `active`.
 */
function applyEdits(list: FlowList, edits: FlowEdit[], now: string): FlowList {
	const byId = new Map(list.flows.map((flow) => [flow.id, flow]));
	const taken = new Set([...list.dismissed, ...byId.keys()]);
	const sent = edits.map((edit): Flow => {
		const old = edit.id ? byId.get(edit.id) : undefined;
		const name = text(edit.name);
		const start = text(edit.start, maxStart);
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
			// An edit without an access keeps the stored one, so a form opened before a scan can't undo it.
			access: edit.access ?? old?.access ?? 'unknown',
			accessFrom: !old || (edit.access !== undefined && edit.access !== old.access) ? 'designer' : old.accessFrom,
			origin: old?.origin ?? 'designer',
			edited: old ? old.edited || old.name !== name || old.start !== start : true,
			missing: old?.missing ?? false,
			state: edit.state,
			hiddenAt: edit.state === 'active' ? null : old?.state === edit.state && old.hiddenAt ? old.hiddenAt : now,
			addedAt: old?.addedAt ?? null,
			files: old?.files ?? [],
			screens: keepUnsent(old?.screens ?? [], screens),
		};
	});

	const flows = keepUnsent(list.flows, sent);

	return { ...list, flows, conflicts: list.conflicts.filter((conflict) => stillHidden(conflict, flows)) };
}

/**
 * Whether the item a conflict is about is still hidden, so the conflict stands. A screen conflict
 * also needs its flow to be active: a flow that is hidden takes no new screens.
 */
function stillHidden(conflict: Conflict, flows: Flow[]): boolean {
	if (conflict.kind === 'flow') return flows.some((flow) => flow.id === conflict.hiddenId && flow.state !== 'active');

	const flow = flows.find((other) => other.id === conflict.flowId);

	return flow?.state === 'active' && flow.screens.some((screen) => screen.id === conflict.hiddenId && screen.deleted);
}

/**
 * Settles one pending conflict. `old` keeps the hidden item and remembers the new one as dropped.
 * `new` adds it as a scan would have: a flow at the end of the list, a screen at the end of its
 * active flow, in both cases with an id that is still free. A full list or flow refuses it, and the
 * conflict stays. A conflict that is gone, or whose flow is no longer active, changes nothing.
 */
function applyChoice(list: FlowList, conflict: Conflict, choice: ConflictChoice): FlowList {
	const conflicts = list.conflicts.filter((other) => other !== conflict);

	if (choice === 'old') return { ...list, conflicts, resolved: [...list.resolved, conflict.id] };

	if (conflict.kind === 'flow') {
		if (list.flows.length >= maxStoredFlows)
			throw new Error(`The list is full: it holds at most ${maxStoredFlows} flows.`);

		const taken = new Set([...list.dismissed, ...list.flows.map((flow) => flow.id)]);
		const flow = newFlow(conflict.item, uniqueId(conflict.item.id ?? slug(conflict.item.name), taken), list.scannedAt);

		return { ...list, conflicts, flows: [...list.flows, flow] };
	}

	const flow = list.flows.find((other) => other.id === conflict.flowId);

	if (flow?.state !== 'active') return list;
	if (flow.screens.length >= maxStoredScreens) throw new Error(`A flow holds at most ${maxStoredScreens} screens.`);

	const taken = new Set(flow.screens.map((screen) => screen.id));
	const screen = newScreen(conflict.item, uniqueId(conflict.item.id ?? slug(conflict.item.name), taken));

	return {
		...list,
		conflicts,
		flows: list.flows.map((other) => (other === flow ? { ...flow, screens: [...flow.screens, screen] } : other)),
	};
}

const strings = (value: unknown): string[] =>
	Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : [];

/**
 * A stored list with the fields lists had before states and files existed filled in: flows are
 * active, screens are not deleted, there are no conflicts and nothing dropped, and no file is known.
 */
function withDefaults(list: FlowList): FlowList {
	return {
		...list,
		sharedFiles: strings(list.sharedFiles),
		conflicts: Array.isArray(list.conflicts) ? list.conflicts : [],
		resolved: Array.isArray(list.resolved) ? list.resolved : [],
		flows: list.flows.map((flow) => ({
			...flow,
			state: flowStates.includes(flow.state) ? flow.state : 'active',
			hiddenAt: flow.hiddenAt ?? null,
			addedAt: flow.addedAt ?? null,
			files: strings(flow.files),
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

		applyScan: (projectId: string, scanned: ScannedFlow[], now: string, sharedFiles: string[] = []) =>
			exclusive(async () => {
				const merged = mergeScan(await read(projectId), scanned, now, sharedFiles);

				return { list: await write(projectId, merged.list), summary: merged.summary };
			}),

		saveEdits: (projectId: string, edits: FlowEdit[], now: string = new Date().toISOString()) =>
			exclusive(async (): Promise<SaveFlowsResult> => {
				const list = await read(projectId);
				const errors = validateEdits(edits, list);

				if (Object.keys(errors).length) return { ok: false, errors };

				return { ok: true, list: await write(projectId, applyEdits(list, edits, now)) };
			}),

		resolveConflict: (projectId: string, conflictId: string, choice: ConflictChoice) =>
			exclusive(async () => {
				const list = await read(projectId);
				const conflict = list.conflicts.find((other) => other.id === conflictId);

				return conflict ? write(projectId, applyChoice(list, conflict, choice)) : list;
			}),

		/**
		 * Sets the access of active flows the app checked itself, unless the designer set it or hid the flow meanwhile.
		 * `checked` is by flow id.
		 */
		setCheckedAccess: (projectId: string, checked: ReadonlyMap<string, Access>) =>
			exclusive(async () => {
				const list = await read(projectId);

				return write(projectId, {
					...list,
					flows: list.flows.map((flow) => {
						const access = checked.get(flow.id);

						return access && flow.state === 'active' && flow.accessFrom !== 'designer'
							? { ...flow, access, accessFrom: 'check' }
							: flow;
					}),
				});
			}),

		/**
		 * Writes a whole flow list from a share, ids, `hiddenAt`, `dismissed` and `resolved` as given, after
		 * `checkFlowList`. This Mac's scan time stays, with the held-back conflicts whose hidden item is
		 * still hidden; a project with no list yet starts with neither.
		 */
		importList: (projectId: string, shared: SharedFlowList) =>
			exclusive(async () => {
				const checked = checkFlowList(shared);

				if (!checked.ok) throw new Error(checked.error);

				const stored = await read(projectId);
				const { flows } = checked.list;

				return write(projectId, {
					scannedAt: stored.scannedAt,
					dismissed: checked.list.dismissed,
					flows,
					conflicts: stored.conflicts.filter((conflict) => stillHidden(conflict, flows)),
					resolved: checked.list.resolved,
					sharedFiles: checked.list.sharedFiles,
				});
			}),

		remove: (projectId: string) => exclusive(() => rm(fileOf(projectId), { force: true })),
	};
}
