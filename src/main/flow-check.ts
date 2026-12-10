import { isDeepStrictEqual } from 'node:util';
import { cleanDesignerText, designerTextProblem } from '../shared/by-hand.ts';
import { accessValues, flowStates, screenKinds } from '../shared/types.ts';
import type { Flow, Screen, SharedFlowList } from '../shared/types.ts';
import { isStartPath, maxName, repoPaths } from './flow-limits.ts';
import { maxStoredFlows, maxStoredScreens } from './merge-scan.ts';

/**
 * A whole flow list from outside this Mac (a share), checked and rebuilt with only the known fields.
 * The flow store's own saves never take a whole list; an import does, so this is where it is checked.
 * A share is refused rather than cleaned: a cleaned list would be a partial import.
 */

export const maxItemId = 120;
export const maxListKeys = 5000;
const maxResolvedKey = 2000;
const maxNameInMessage = 120;

export type FlowListCheck = { ok: true; list: SharedFlowList } | { ok: false; error: string };

const listError = 'This share has a broken flow list.';
const flowError = (flow: string) => `This share has a broken flow "${flow}".`;
const screenError = (screen: string, flow: string) => `This share has a broken screen "${screen}" in "${flow}".`;

// What came from outside is unchecked until the checks below have looked at it.
type Raw = any;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string =>
	typeof value === 'string' && value.length >= 1 && value.length <= maxItemId;
const isName = (value: unknown): value is string =>
	typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= maxName;
const isTime = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
	values.some((item) => item === value);
const isFlag = (value: unknown): value is boolean => typeof value === 'boolean';
const isTextList = (value: unknown, max: number, longest: number): value is string[] =>
	Array.isArray(value) &&
	value.length <= max &&
	value.every((item) => typeof item === 'string' && item.length >= 1 && item.length <= longest);
/** A list of repo paths `repoPaths` leaves exactly as it is. */
const isRepoPaths = (value: unknown): value is string[] =>
	Array.isArray(value) && isDeepStrictEqual(repoPaths(value), value);

/** What a message calls an item: its name, else its id, cut so a message stays short. */
function nameOf(item: Raw): string {
	const name = isName(item?.name) ? item.name.trim() : typeof item?.id === 'string' ? item.id : '?';

	return name.slice(0, maxNameInMessage);
}

function screenIsValid(screen: Raw): boolean {
	return (
		isRecord(screen) &&
		isId(screen.id) &&
		isName(screen.name) &&
		isOneOf(screenKinds, screen.kind) &&
		isOneOf(['scan', 'designer'] as const, screen.origin) &&
		isFlag(screen.edited) &&
		isFlag(screen.missing) &&
		isFlag(screen.deleted)
	);
}

function flowIsValid(flow: Raw): boolean {
	return (
		isRecord(flow) &&
		isId(flow.id) &&
		isName(flow.name) &&
		isStartPath(flow.start) &&
		isOneOf(accessValues, flow.access) &&
		isOneOf(['scan', 'check', 'designer'] as const, flow.accessFrom) &&
		isOneOf(['scan', 'designer'] as const, flow.origin) &&
		isFlag(flow.edited) &&
		isFlag(flow.missing) &&
		isOneOf(flowStates, flow.state) &&
		(flow.state === 'active' ? flow.hiddenAt === null : isTime(flow.hiddenAt)) &&
		(flow.addedAt === null || isTime(flow.addedAt)) &&
		isRepoPaths(flow.files) &&
		// A share from before notes has none.
		(flow.notes === undefined ||
			(typeof flow.notes === 'string' && designerTextProblem(flow.notes, 'notes') === null)) &&
		Array.isArray(flow.screens) &&
		flow.screens.length <= maxStoredScreens
	);
}

function rebuildScreen(screen: Raw): Screen {
	return {
		id: screen.id,
		name: screen.name.trim(),
		kind: screen.kind,
		origin: screen.origin,
		edited: screen.edited,
		missing: screen.missing,
		deleted: screen.deleted,
	};
}

function rebuildFlow(flow: Raw): Flow {
	return {
		id: flow.id,
		name: flow.name.trim(),
		start: flow.start,
		access: flow.access,
		accessFrom: flow.accessFrom,
		origin: flow.origin,
		edited: flow.edited,
		missing: flow.missing,
		state: flow.state,
		hiddenAt: flow.hiddenAt,
		addedAt: flow.addedAt,
		files: [...flow.files],
		notes: flow.notes === undefined ? '' : cleanDesignerText(flow.notes),
		screens: flow.screens.map(rebuildScreen),
	};
}

export function checkFlowList(value: unknown): FlowListCheck {
	const list = value as Raw;
	const refuse = (error: string): FlowListCheck => ({ ok: false, error });

	if (
		!isRecord(list) ||
		!Array.isArray(list.flows) ||
		list.flows.length > maxStoredFlows ||
		!isRepoPaths(list.sharedFiles) ||
		!isTextList(list.dismissed, maxListKeys, maxItemId) ||
		!isTextList(list.resolved, maxListKeys, maxResolvedKey)
	) {
		return refuse(listError);
	}

	const flowIds = new Set<string>();

	for (const flow of list.flows) {
		if (!flowIsValid(flow) || flowIds.has(flow.id)) return refuse(flowError(nameOf(flow)));
		flowIds.add(flow.id);

		const screenIds = new Set<string>();

		for (const screen of flow.screens) {
			if (!screenIsValid(screen) || screenIds.has(screen.id)) {
				return refuse(screenError(nameOf(screen), nameOf(flow)));
			}
			screenIds.add(screen.id);
		}
	}

	return {
		ok: true,
		list: {
			flows: list.flows.map(rebuildFlow),
			sharedFiles: [...list.sharedFiles],
			dismissed: [...list.dismissed],
			resolved: [...list.resolved],
		},
	};
}
