import type { Flow, FlowList, ScannedFlow, ScannedScreen, Screen } from '../shared/types.ts';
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
 * A scanned screen without an id is the one its name names, so a rescan finds it again; a repeat
 * within one scan gets `-2`, `-3`, …
 */
function mergeScreens(existing: Screen[], scanned: ScannedScreen[], active: boolean) {
	const known = new Set(existing.map((screen) => screen.id));
	const seen = new Set<string>();
	const found = new Set<string>();
	const added: Screen[] = [];

	for (const item of scanned) {
		const id = uniqueId(item.id || slug(item.name), seen);

		if (known.has(id)) found.add(id);
		else if (active && existing.length + added.length < maxStoredScreens) added.push(newScreen(item, id));
	}

	return {
		screens: [
			...existing.map((screen) =>
				active && !screen.deleted ? { ...screen, missing: screen.origin === 'scan' && !found.has(screen.id) } : screen
			),
			...added,
		],
		added: added.length,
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
 * A scanned flow without an id is the one its name names; a repeat within one scan gets `-2`,
 * `-3`, … The list stops growing at 500 flows, and `summary.leftOut` counts the flows that did not fit.
 */
export function mergeScan(
	list: FlowList,
	scanned: ScannedFlow[],
	now: string
): { list: FlowList; summary: ScanSummary } {
	const known = new Set(list.flows.map((flow) => flow.id));
	const dismissed = new Set(list.dismissed);
	const seen = new Set<string>();
	const found = new Map<string, ScannedFlow>();
	const added: Flow[] = [];
	const addedAt = list.scannedAt === null ? null : now;
	let leftOut = 0;
	let screensAdded = 0;

	for (const item of scanned) {
		const id = uniqueId(item.id || slug(item.name), seen);

		if (known.has(id)) found.set(id, item);
		else if (dismissed.has(id)) continue;
		else if (list.flows.length + added.length < maxStoredFlows) added.push(newFlow(item, id, addedAt));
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
		const merged = mergeScreens(flow.screens, item?.screens ?? [], active);

		screensAdded += merged.added;

		return {
			...flow,
			missing: active ? flow.origin === 'scan' && !item : flow.missing,
			access: fillsAccess ? item.access : flow.access,
			accessFrom: fillsAccess ? 'scan' : flow.accessFrom,
			screens: merged.screens,
		};
	});

	return {
		list: { scannedAt: now, dismissed: list.dismissed, flows: [...flows, ...added] },
		summary: { flows: added.length, screens: screensAdded, leftOut, conflicts: 0 },
	};
}
