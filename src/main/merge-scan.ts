import type { Conflict, Flow, FlowList, ScannedFlow, ScannedScreen, Screen, Similar } from '../shared/types.ts';
import { slug, uniqueId } from './flow-ids.ts';

/** What a list may hold in all: scans add to it and keep what they no longer find. */
export const maxStoredFlows = 500;
export const maxStoredScreens = 100;

export interface ScanSummary {
	/** Flows added. */
	flows: number;
	/** Screens added to flows that existed before. */
	screens: number;
	/** New flows dropped because the list is full. */
	leftOut: number;
	conflicts: number;
}

/** A start path as the app compares it: trimmed, without trailing slashes (`/` stays `/`). */
export const normalizedPath = (start: string) => start.trim().replace(/\/+$/, '') || '/';

/**
 * The key of a scanned flow in `Conflict.id` and `FlowList.resolved`: its id and start, so a changed
 * item is a new one. The start is compared as the app's own check does, so `/offers/` is `/offers`.
 */
export function flowKey(id: string, start: string): string {
	return JSON.stringify(['flow', id, normalizedPath(start)]);
}

export const normalizedName = (name: string) => name.trim().toLowerCase();

/** The key of a scanned screen: its flow, id and name, the name compared as the app's "Same name" check does. */
export function screenKey(flowId: string, id: string, name: string): string {
	return JSON.stringify(['screen', flowId, id, normalizedName(name)]);
}

/** What a key made by `flowKey` or `screenKey` names (with the start or name as normalised there), or null for any other text. */
export function parseKey(
	key: string
): { kind: 'flow'; id: string; start: string } | { kind: 'screen'; flowId: string; id: string; name: string } | null {
	let parts: unknown;

	try {
		parts = JSON.parse(key);
	} catch {
		return null;
	}
	if (!Array.isArray(parts) || !parts.slice(1).every((part) => typeof part === 'string')) return null;

	const [kind, a, b, c] = parts;

	if (kind === 'flow' && parts.length === 3) return { kind, id: a, start: b };
	if (kind === 'screen' && parts.length === 4) return { kind, flowId: a, id: b, name: c };

	return null;
}

/** A scanned flow or screen without its `similarTo`. */
function withoutSimilar<T extends { similarTo?: Similar }>({
	similarTo: _similarTo,
	...item
}: T): Omit<T, 'similarTo'> {
	return item;
}

/** The hidden item a new scanned item may duplicate, and who says so. */
interface Suspicion {
	hiddenId: string;
	reason: string;
	from: 'claude' | 'app';
}

/**
 * Claude's `similarTo` when it names one of the `hidden` items, else the app's own match (`same`,
 * the first hidden item that looks the same) with the reason `appReason`. A `similarTo` that names
 * anything else is ignored.
 */
function suspicion(
	similarTo: ScannedFlow['similarTo'],
	hidden: { id: string }[],
	same: { id: string } | undefined,
	appReason: string
): Suspicion | null {
	if (similarTo && hidden.some((item) => item.id === similarTo.id)) {
		return { hiddenId: similarTo.id, reason: similarTo.reason, from: 'claude' };
	}

	return same ? { hiddenId: same.id, reason: appReason, from: 'app' } : null;
}

export function newScreen(item: ScannedScreen, id: string): Screen {
	return { id, name: item.name, kind: item.kind, origin: 'scan', edited: false, missing: false, deleted: false };
}

/** A flow the scan found, with its screens. `addedAt` is the scan's time, or null for the first scan. */
export function newFlow(item: ScannedFlow, id: string, addedAt: string | null): Flow {
	const seen = new Set<string>();

	return {
		id,
		name: item.name,
		start: item.start,
		access: item.access,
		accessFrom: 'scan',
		origin: 'scan',
		edited: false,
		missing: false,
		state: 'active',
		hiddenAt: null,
		addedAt,
		files: item.files ?? [],
		notes: '',
		screens: item.screens
			.slice(0, maxStoredScreens)
			.map((screen) => newScreen(screen, uniqueId(screen.id || slug(screen.name), seen))),
	};
}

/**
 * The screens of a flow after a scan: the existing ones as they are (marked missing when the scan
 * does not return them), then the new ones. A hidden flow (`active` false) takes no new screens, and
 * neither it nor a deleted screen has its mark changed.
 *
 * A new screen that looks like a deleted one of the flow is held back as a conflict instead.
 * One the designer already dropped (`resolved`) is skipped first, whatever is hidden now.
 *
 * A scanned screen without an id is the one its name names, so a rescan finds it again; a repeat
 * within one scan gets `-2`, `-3`, …
 */
function mergeScreens(flow: Flow, scanned: ScannedScreen[], resolved: Set<string>) {
	const existing = flow.screens;
	const active = flow.state === 'active';
	const deleted = existing.filter((screen) => screen.deleted);
	const known = new Set(existing.map((screen) => screen.id));
	const seen = new Set<string>();
	const found = new Set<string>();
	const added: Screen[] = [];
	const conflicts: Conflict[] = [];

	for (const item of scanned) {
		const id = uniqueId(item.id || slug(item.name), seen);

		if (known.has(id)) {
			found.add(id);
			continue;
		}
		if (!active) continue;

		const key = screenKey(flow.id, id, item.name);

		// The designer already decided this one is a duplicate, whatever is hidden now.
		if (resolved.has(key)) continue;

		const name = normalizedName(item.name);
		const suspected = suspicion(
			item.similarTo,
			deleted,
			deleted.find((screen) => normalizedName(screen.name) === name),
			'Same name'
		);

		if (suspected) {
			conflicts.push({
				id: key,
				kind: 'screen',
				flowId: flow.id,
				item: { ...withoutSimilar(item), id },
				...suspected,
			});
		} else if (existing.length + added.length < maxStoredScreens) added.push(newScreen(item, id));
	}

	return {
		screens: [
			...existing.map((screen) =>
				active && !screen.deleted ? { ...screen, missing: screen.origin === 'scan' && !found.has(screen.id) } : screen
			),
			...added,
		],
		added: added.length,
		conflicts,
	};
}

/**
 * Merges a scan into the list. `now` is the ISO time of the scan.
 *
 * A scan only adds: new flows go at the end, new screens at the end of an active flow. It never
 * changes an existing flow or screen (name, start, kind, order, state) and never adds back what the
 * designer deleted. It marks what it no longer finds as missing and clears the mark when the item
 * is back, but changes nothing on a hidden item: not on an ignored or deleted flow and its screens,
 * not on a deleted screen. The one thing it fills in is the access of an active flow that is still "Not sure"
 * and that the designer did not set.
 *
 * The one exception to "only adds": `files` and `sharedFiles` are replaced on active flows, because they
 * are not the designer's and outdated marks need them current. An empty list keeps the old one.
 *
 * A new flow or screen that looks like a hidden one (an ignored or deleted flow, a deleted screen of
 * the same active flow) is not added. It becomes a pending conflict instead. An item the designer
 * already dropped (`list.resolved`) is skipped before anything else: not added, no conflict, not
 * counted, whatever is hidden now. `conflicts` is rebuilt on every scan: it holds
 * only what this scan found. Claude says what looks alike with `similarTo`; the app adds two checks
 * of its own, the same start path for a flow and the same name for a screen. A scanned item whose id
 * is a hidden item's id is that item, not a conflict.
 *
 * A scanned flow without an id is the one its name names; a repeat within one scan gets `-2`,
 * `-3`, … The list stops growing at 500 flows, and `summary.leftOut` counts the flows that did not fit.
 */
export function mergeScan(
	list: FlowList,
	scanned: ScannedFlow[],
	now: string,
	sharedFiles: string[] = []
): { list: FlowList; summary: ScanSummary } {
	const known = new Set(list.flows.map((flow) => flow.id));
	const dismissed = new Set(list.dismissed);
	const seen = new Set<string>();
	const found = new Map<string, ScannedFlow>();
	const resolved = new Set(list.resolved);
	const hiddenFlows = list.flows.filter((flow) => flow.state !== 'active');
	const added: Flow[] = [];
	const conflicts: Conflict[] = [];
	const addedAt = list.scannedAt === null ? null : now;
	let leftOut = 0;
	let screensAdded = 0;

	for (const item of scanned) {
		const id = uniqueId(item.id || slug(item.name), seen);

		if (known.has(id)) {
			found.set(id, item);
			continue;
		}
		if (dismissed.has(id)) continue;

		const key = flowKey(id, item.start);

		// The designer already decided this one is a duplicate, whatever is hidden now.
		if (resolved.has(key)) continue;

		const start = normalizedPath(item.start);
		const suspected = suspicion(
			item.similarTo,
			hiddenFlows,
			hiddenFlows.find((flow) => normalizedPath(flow.start) === start),
			'Same start path'
		);

		if (suspected) {
			conflicts.push({
				id: key,
				kind: 'flow',
				item: { ...withoutSimilar(item), id, screens: item.screens.map(withoutSimilar) },
				...suspected,
			});
		} else if (list.flows.length + added.length < maxStoredFlows) added.push(newFlow(item, id, addedAt));
		else leftOut++;
	}

	const flows = list.flows.map((flow): Flow => {
		const item = found.get(flow.id);
		const active = flow.state === 'active';
		const fillsAccess =
			item !== undefined &&
			item.access !== 'unknown' &&
			active &&
			flow.access === 'unknown' &&
			flow.accessFrom !== 'designer';
		const merged = mergeScreens(flow, item?.screens ?? [], resolved);

		screensAdded += merged.added;
		conflicts.push(...merged.conflicts);

		return {
			...flow,
			missing: active ? flow.origin === 'scan' && !item : flow.missing,
			access: fillsAccess ? item.access : flow.access,
			accessFrom: fillsAccess ? 'scan' : flow.accessFrom,
			files: active && item?.files?.length ? item.files : flow.files,
			screens: merged.screens,
		};
	});

	return {
		list: {
			scannedAt: now,
			dismissed: list.dismissed,
			flows: [...flows, ...added],
			conflicts,
			resolved: list.resolved,
			sharedFiles: sharedFiles.length ? sharedFiles : (list.sharedFiles ?? []),
		},
		summary: { flows: added.length, screens: screensAdded, leftOut, conflicts: conflicts.length },
	};
}
