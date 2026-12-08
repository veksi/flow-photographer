import { screenStoreKey } from '../../../shared/screen-key.ts';
import type {
	Access,
	CaptureRecord,
	DesignLink,
	Flow,
	FlowList,
	FigmaFrames,
	OutdatedReport,
	Screen,
	ScreenKind,
	ScreenRef,
} from '../../../shared/types.ts';
import { statusChoice, statusChoices, type StatusChoice } from './flowStatus.ts';

export const shotChoices = ['none', 'couldnt', 'changed', 'outdated'] as const;
export type ShotChoice = (typeof shotChoices)[number];
export const designChoices = ['linked', 'unlinked'] as const;
export type DesignChoice = (typeof designChoices)[number];
export const figmaChoices = ['placed', 'unplaced'] as const;
export type FigmaChoice = (typeof figmaChoices)[number];

const accessChoices = ['logged-in', 'logged-out', 'unknown'] as const satisfies readonly Access[];
const kindChoices = ['page', 'state'] as const satisfies readonly ScreenKind[];
const originChoices = ['scan', 'designer'] as const satisfies readonly Screen['origin'][];

export interface FlowFilter {
	text: string;
	access: Access[];
	status: StatusChoice[];
	kind: ScreenKind[];
	shots: ShotChoice[];
	design: DesignChoice[];
	figma: FigmaChoice[];
	origin: Screen['origin'][];
}

export const emptyFilter: FlowFilter = {
	text: '',
	access: [],
	status: [],
	kind: [],
	shots: [],
	design: [],
	figma: [],
	origin: [],
};

/** Any text besides spaces, or any choice. */
export function isFiltering(filter: FlowFilter): boolean {
	return (
		filter.text.trim() !== '' || hasChoices(filter, ['access', 'status', 'kind', 'shots', 'design', 'figma', 'origin'])
	);
}

function hasChoices(filter: FlowFilter, groups: Exclude<keyof FlowFilter, 'text'>[]): boolean {
	return groups.some((group) => filter[group].length > 0);
}

/** What the matching reads. A record is `undefined` until its query has loaded. */
export interface FilterData {
	list: FlowList;
	captures: CaptureRecord | undefined;
	outdated: OutdatedReport | undefined;
	links: Record<string, DesignLink> | undefined;
	frames: FigmaFrames | undefined;
}

/** A flow to show: its matching live screens, in order, and how many live screens it has. */
export interface FlowMatch {
	flow: Flow;
	screens: Screen[];
	live: number;
}

/** A screen's choices from the records. A choice is missing while its record has not loaded, so a filter on it passes nothing. */
interface ScreenChoices {
	shots: ShotChoice[];
	design: DesignChoice[];
	figma: FigmaChoice[];
}

function screenChoices(data: FilterData, flowId: string, screenId: string): ScreenChoices {
	const key = screenStoreKey(flowId, screenId);
	const shots: ShotChoice[] = [];

	if (data.captures) {
		const record = data.captures.screens[key];
		const outcome = record?.last?.outcome;

		if (!record || Object.keys(record.captures).length === 0) shots.push('none');
		if (outcome === 'couldnt' || outcome === 'recipe-broke') shots.push('couldnt');
		if (record && Object.values(record.captures).some((entry) => entry.compare?.result === 'changed'))
			shots.push('changed');
	}

	if (data.outdated) {
		const state = data.outdated.screens[key]?.state;

		if (state === 'outdated' || state === 'maybe-outdated') shots.push('outdated');
	}

	return {
		shots,
		design: data.links ? [key in data.links ? 'linked' : 'unlinked'] : [],
		figma: data.frames ? [(data.frames[key]?.length ?? 0) > 0 ? 'placed' : 'unplaced'] : [],
	};
}

/** A group with no choice passes everything; with choices, a screen passes when any one applies. */
function anyChosen<T>(chosen: readonly T[], has: readonly T[]): boolean {
	return chosen.length === 0 || has.some((choice) => chosen.includes(choice));
}

function liveScreens(flow: Flow): Screen[] {
	return flow.screens.filter((screen) => !screen.deleted);
}

export function matchFlows(data: FilterData, filter: FlowFilter): FlowMatch[] {
	const text = filter.text.trim().toLowerCase();
	const screenFiltering = hasChoices(filter, ['kind', 'shots', 'design', 'figma', 'origin']);
	const matches: FlowMatch[] = [];

	for (const flow of data.list.flows) {
		const statusPasses =
			filter.status.length === 0
				? flow.state === 'active'
				: filter.status.includes(statusChoice(flow, data.list.scannedAt));

		if (!statusPasses || !anyChosen(filter.access, [flow.access])) continue;

		const live = liveScreens(flow);
		const flowHasText =
			text === '' || flow.name.toLowerCase().includes(text) || flow.start.toLowerCase().includes(text);
		const screens = live.filter((screen) => {
			if (!flowHasText && !screen.name.toLowerCase().includes(text)) return false;

			const choices = screenChoices(data, flow.id, screen.id);

			return (
				anyChosen(filter.kind, [screen.kind]) &&
				anyChosen(filter.origin, [screen.origin]) &&
				anyChosen(filter.shots, choices.shots) &&
				anyChosen(filter.design, choices.design) &&
				anyChosen(filter.figma, choices.figma)
			);
		});

		if (screens.length > 0 || (live.length === 0 && !screenFiltering && flowHasText))
			matches.push({ flow, screens, live: live.length });
	}

	return matches;
}

/** The matching screens of the active flows, in list order: what a run takes. */
export function matchRefs(matches: FlowMatch[]): ScreenRef[] {
	return matches
		.filter(({ flow }) => flow.state === 'active')
		.flatMap(({ flow, screens }) => screens.map((screen) => ({ flowId: flow.id, screenId: screen.id })));
}

export interface ChoiceCounts {
	access: Record<Access, number>;
	status: Record<StatusChoice, number>;
	kind: Record<ScreenKind, number>;
	shots: Record<ShotChoice, number>;
	design: Record<DesignChoice, number>;
	figma: Record<FigmaChoice, number>;
	origin: Record<Screen['origin'], number>;
}

function zeroed<T extends string>(choices: readonly T[]): Record<T, number> {
	return Object.fromEntries(choices.map((choice) => [choice, 0])) as Record<T, number>;
}

/** How many there are of each choice in the whole project, whatever the filter is. */
export function countChoices(data: FilterData): ChoiceCounts {
	const counts: ChoiceCounts = {
		access: zeroed(accessChoices),
		status: zeroed(statusChoices),
		kind: zeroed(kindChoices),
		shots: zeroed(shotChoices),
		design: zeroed(designChoices),
		figma: zeroed(figmaChoices),
		origin: zeroed(originChoices),
	};

	for (const flow of data.list.flows) {
		counts.access[flow.access] += 1;
		counts.status[statusChoice(flow, data.list.scannedAt)] += 1;

		if (flow.state !== 'active') continue;

		for (const screen of liveScreens(flow)) {
			const choices = screenChoices(data, flow.id, screen.id);

			counts.kind[screen.kind] += 1;
			counts.origin[screen.origin] += 1;

			for (const choice of choices.shots) counts.shots[choice] += 1;
			for (const choice of choices.design) counts.design[choice] += 1;
			for (const choice of choices.figma) counts.figma[choice] += 1;
		}
	}

	return counts;
}
