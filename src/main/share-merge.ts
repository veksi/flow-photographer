import { isDeepStrictEqual } from 'node:util';
import { screenStoreKey } from '../shared/screen-key.ts';
import { describeStep } from '../shared/recipe-text.ts';
import { detectors } from '../shared/types.ts';
import { flowKey, normalizedName, normalizedPath, parseKey, screenKey } from './merge-scan.ts';
import type {
	Access,
	DesignLink,
	Detector,
	Flow,
	FlowList,
	FlowState,
	Project,
	Screen,
	ScreenRecipes,
	ShareBundle,
	ShareChoice,
	ShareDifference,
	SharedFlowList,
	SharedSettings,
	ShareSide,
} from '../shared/types.ts';

/**
 * Update mine: what a share would change in the designer's project, and their project with the chosen
 * side of each difference. Pure: nothing here reads or writes the stores.
 */

/** The designer's project as the four stores hold it. */
export interface ShareSnapshot {
	project: Project;
	list: FlowList;
	recipes: Record<string, ScreenRecipes>;
	links: Record<string, DesignLink>;
}

export interface MergedShare {
	/** Only the fields chosen as theirs. */
	settings: Partial<SharedSettings>;
	list: SharedFlowList;
	recipes: Record<string, ScreenRecipes>;
	links: Record<string, DesignLink>;
}

/** The settings the review lists, in its order. `stacks` is not one: mine comes from my own app repo. */
const settingFields = ['name', 'testAddress', 'figmaPage', 'variants', 'masking', 'allowedWritePaths'] as const;
type SettingField = (typeof settingFields)[number];

const settingLabels: Record<SettingField, string> = {
	name: 'Name',
	testAddress: 'Test address',
	figmaPage: 'Figma page',
	variants: 'Variants',
	masking: 'Masking',
	allowedWritePaths: 'Write paths',
};

const detectorNames: Record<Detector, string> = { email: 'email', iban: 'IBAN', phone: 'phone', card: 'card' };

const listed = (values: readonly (string | number)[], none: string) => (values.length ? values.join(', ') : none);

/** A setting's value as the lines of a card. */
function settingLines(settings: SharedSettings, field: SettingField): string[] {
	switch (field) {
		case 'name':
		case 'testAddress':
			return [settings[field]];
		case 'figmaPage':
			return [settings.figmaPage ?? 'Not set'];
		case 'variants': {
			const { widths, themes, languages } = settings.variants;

			return [
				`Widths: ${listed(widths, 'none')}`,
				`Themes: ${listed(themes, 'none')}`,
				`Languages: ${listed(languages, 'default')}`,
			];
		}
		case 'masking': {
			const on = detectors.filter((detector) => settings.masking.detectors[detector]).map((d) => detectorNames[d]);

			return [`Covers: ${listed(on, 'nothing')}`, ...settings.masking.selectors];
		}
		case 'allowedWritePaths':
			return settings.allowedWritePaths.length ? [...settings.allowedWritePaths] : ['None'];
	}
}

const side = (title: string, lines: string[]): ShareSide => ({ title, lines });

function settingDifferences(mine: Project, theirs: ShareBundle['project']): ShareDifference[] {
	return settingFields
		.filter((field) => !isDeepStrictEqual(mine[field], theirs[field]))
		.map((field) => ({
			id: JSON.stringify(['setting', field]),
			group: 'project',
			kind: 'changed',
			label: settingLabels[field],
			context: null,
			mine: side(settingLabels[field], settingLines(mine, field)),
			theirs: side(settingLabels[field], settingLines(theirs, field)),
		}));
}

/**
 * Pairs each of their items with mine: by id first, then by `key` among my items not yet taken, first in
 * my order. Ids go first for all items, so an item matched by id is never taken by another's key.
 */
function match<T extends { id: string }>(mine: T[], theirs: T[], key: (item: T) => string): Map<string, T | null> {
	const pairs = new Map<string, T | null>();
	const taken = new Set<T>();

	for (const item of theirs) {
		const same = mine.find((other) => other.id === item.id);

		if (same) {
			pairs.set(item.id, same);
			taken.add(same);
		}
	}
	for (const item of theirs) {
		if (pairs.has(item.id)) continue;

		const same = mine.find((other) => !taken.has(other) && key(other) === key(item)) ?? null;

		pairs.set(item.id, same);
		if (same) taken.add(same);
	}

	return pairs;
}

const matchFlows = (mine: Flow[], theirs: Flow[]) => match(mine, theirs, (flow) => normalizedPath(flow.start));
const matchScreens = (mine: Screen[], theirs: Screen[]) => match(mine, theirs, (screen) => normalizedName(screen.name));

const accessLabels: Record<Access, string> = {
	'logged-in': 'Logged in',
	'logged-out': 'Logged out',
	unknown: 'Not sure',
};
const stateLabels: Record<FlowState, string> = { active: 'Active', ignored: 'Ignored', deleted: 'Deleted' };
const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

const maxNotesInLine = 120;

function flowLines(flow: Flow, isNew: boolean): string[] {
	const lines = [
		`Starts at ${flow.start}`,
		accessLabels[flow.access],
		stateLabels[flow.state],
		...(flow.notes
			? [`Notes for Claude: ${flow.notes.slice(0, maxNotesInLine)}${flow.notes.length > maxNotesInLine ? '…' : ''}`]
			: []),
	];

	return isNew ? [...lines, counted(flow.screens.filter((screen) => !screen.deleted).length, 'screen')] : lines;
}

const idOf = (...parts: string[]) => JSON.stringify(parts);

const flowDiffers = (mine: Flow, theirs: Flow) =>
	mine.name !== theirs.name ||
	normalizedPath(mine.start) !== normalizedPath(theirs.start) ||
	mine.access !== theirs.access ||
	mine.state !== theirs.state ||
	mine.notes !== theirs.notes;

const screenDiffers = (mine: Screen, theirs: Screen) =>
	mine.name !== theirs.name || mine.kind !== theirs.kind || mine.deleted !== theirs.deleted;

function screenLines(screen: Screen): string[] {
	return [screen.kind === 'page' ? 'Page' : 'State', ...(screen.deleted ? ['Deleted'] : [])];
}

/** My flow with their name, start, access, state and notes, `hiddenAt` and `edited` set as the editor sets them. */
function takeFlow(mine: Flow, theirs: Flow, now: string): Flow {
	const renamed = mine.name !== theirs.name || normalizedPath(mine.start) !== normalizedPath(theirs.start);

	return {
		...mine,
		name: theirs.name,
		start: theirs.start,
		access: theirs.access,
		accessFrom: theirs.accessFrom,
		state: theirs.state,
		notes: theirs.notes,
		hiddenAt: theirs.state === mine.state ? mine.hiddenAt : theirs.state === 'active' ? null : now,
		edited: mine.edited || renamed,
	};
}

function takeScreen(mine: Screen, theirs: Screen): Screen {
	return {
		...mine,
		name: theirs.name,
		kind: theirs.kind,
		deleted: theirs.deleted,
		edited: mine.edited || mine.name !== theirs.name || mine.kind !== theirs.kind,
	};
}

function flowDifferences(mine: ShareSnapshot, theirs: ShareBundle): ShareDifference[] {
	const pairs = matchFlows(mine.list.flows, theirs.flows.flows);
	const differences: ShareDifference[] = [];

	for (const flow of theirs.flows.flows) {
		const mineFlow = pairs.get(flow.id);

		if (!mineFlow) {
			// A flow I dropped stays dropped: the joined `dismissed` keeps it out.
			if (mine.list.dismissed.includes(flow.id)) continue;
			differences.push({
				id: idOf('flow', flow.id),
				group: 'flows',
				kind: 'new',
				label: 'Flow',
				context: null,
				mine: null,
				theirs: side(flow.name, flowLines(flow, true)),
			});
			continue;
		}
		if (flowDiffers(mineFlow, flow)) {
			differences.push({
				id: idOf('flow', flow.id),
				group: 'flows',
				kind: 'changed',
				label: 'Flow',
				context: null,
				mine: side(mineFlow.name, flowLines(mineFlow, false)),
				theirs: side(flow.name, flowLines(flow, false)),
			});
		}

		const screens = matchScreens(mineFlow.screens, flow.screens);

		for (const screen of flow.screens) {
			const mineScreen = screens.get(screen.id);

			if (mineScreen && !screenDiffers(mineScreen, screen)) continue;
			differences.push({
				id: idOf('screen', flow.id, screen.id),
				group: 'flows',
				kind: mineScreen ? 'changed' : 'new',
				label: 'Screen',
				context: mineFlow.name,
				mine: mineScreen ? side(mineScreen.name, screenLines(mineScreen)) : null,
				theirs: side(screen.name, screenLines(screen)),
			});
		}
	}

	return differences;
}

function recipeLines(recipes: ScreenRecipes): string[] {
	const variants = Object.keys(recipes.byVariant).length;
	const steps = recipes.recipe ? recipes.recipe.steps.map(describeStep) : ['No recipe for every variant'];

	return variants ? [...steps, `+ ${counted(variants, 'variant recipe')}`] : steps;
}

/**
 * Each screen both of us have, theirs paired with mine: their recipes and links are listed against mine and
 * land under my ids. Screens and flows only theirs has bring their own and are not listed apart.
 */
function* matchedScreens(mine: ShareSnapshot, theirs: ShareBundle) {
	const flows = matchFlows(mine.list.flows, theirs.flows.flows);

	for (const flow of theirs.flows.flows) {
		const mineFlow = flows.get(flow.id);

		if (!mineFlow) continue;

		const screens = matchScreens(mineFlow.screens, flow.screens);

		for (const screen of flow.screens) {
			const mineScreen = screens.get(screen.id);

			if (!mineScreen) continue;
			yield {
				ids: [flow.id, screen.id] as const,
				theirKey: screenStoreKey(flow.id, screen.id),
				myKey: screenStoreKey(mineFlow.id, mineScreen.id),
				context: `${mineFlow.name} › ${mineScreen.name}`,
			};
		}
	}
}

function recipeDifferences(mine: ShareSnapshot, theirs: ShareBundle): ShareDifference[] {
	const differences: ShareDifference[] = [];
	const item = (
		kind: 'recipe' | 'link',
		ids: readonly [string, string],
		context: string,
		lines: (value: never) => string[],
		mineValue: unknown,
		theirValue: unknown
	): ShareDifference => ({
		id: idOf(kind, ...ids),
		group: 'recipes',
		kind: mineValue ? 'changed' : 'new',
		label: kind === 'recipe' ? 'Recipe' : 'Design link',
		context,
		mine: mineValue ? side(kind === 'recipe' ? 'Recipe' : 'Design link', lines(mineValue as never)) : null,
		theirs: side(kind === 'recipe' ? 'Recipe' : 'Design link', lines(theirValue as never)),
	});

	for (const { ids, theirKey, myKey, context } of matchedScreens(mine, theirs)) {
		const theirRecipe = theirs.recipes[theirKey];
		const myRecipe = mine.recipes[myKey];
		const theirLink = theirs.designLinks[theirKey];
		const myLink = mine.links[myKey];

		if (theirRecipe && !isDeepStrictEqual(theirRecipe, myRecipe)) {
			differences.push(item('recipe', ids, context, recipeLines, myRecipe, theirRecipe));
		}
		if (theirLink && !isDeepStrictEqual(theirLink, myLink)) {
			differences.push(item('link', ids, context, (link: DesignLink) => [link.url], myLink, theirLink));
		}
	}

	return differences;
}

export function shareDifferences(mine: ShareSnapshot, theirs: ShareBundle): ShareDifference[] {
	return [
		...settingDifferences(mine.project, theirs.project),
		...flowDifferences(mine, theirs),
		...recipeDifferences(mine, theirs),
	];
}

/**
 * Null when `choices` names exactly the listed items, each with a choice of its kind (Mine or Theirs for
 * a difference, Add or Skip for a new item); else the sentence that sends the designer back to the share.
 * Apply recomputes the differences first, so this also catches a project that changed under the review.
 */
export function checkChoices(differences: ShareDifference[], choices: Record<string, ShareChoice>): string | null {
	const allowed = (item: ShareDifference): ShareChoice[] =>
		item.kind === 'changed' ? ['mine', 'theirs'] : ['add', 'skip'];
	const valid =
		Object.keys(choices).length === differences.length &&
		differences.every((item) => Object.hasOwn(choices, item.id) && allowed(item).includes(choices[item.id]));

	return valid ? null : 'Your project changed since the review opened. Open the share again.';
}

const union = (mine: string[], theirs: string[]) => [...new Set([...mine, ...theirs])];

/**
 * Their `dismissed` and `resolved` entries with my ids for the flows and screens I matched with theirs: a
 * scan on this Mac knows those items by my ids. Entries that don't parse, or that name something I did not
 * match, stay as they are.
 */
function rememberedWithMyIds(mine: ShareSnapshot, theirs: ShareBundle) {
	const flowIds = new Map<string, string>();
	const screenIds = new Map<string, string>();
	const pairs = matchFlows(mine.list.flows, theirs.flows.flows);

	for (const flow of theirs.flows.flows) {
		const mineFlow = pairs.get(flow.id);

		if (!mineFlow) continue;
		flowIds.set(flow.id, mineFlow.id);
		for (const [screenId, mineScreen] of matchScreens(mineFlow.screens, flow.screens)) {
			if (mineScreen) screenIds.set(screenStoreKey(flow.id, screenId), mineScreen.id);
		}
	}

	const resolved = (key: string): string => {
		const parsed = parseKey(key);

		if (parsed?.kind === 'flow') {
			const id = flowIds.get(parsed.id);

			return id === undefined ? key : flowKey(id, parsed.start);
		}
		if (parsed?.kind === 'screen') {
			const flowId = flowIds.get(parsed.flowId);

			if (flowId === undefined) return key;

			return screenKey(flowId, screenIds.get(screenStoreKey(parsed.flowId, parsed.id)) ?? parsed.id, parsed.name);
		}

		return key;
	};

	return {
		dismissed: theirs.flows.dismissed.map((id) => flowIds.get(id) ?? id),
		resolved: theirs.flows.resolved.map(resolved),
	};
}

/** Mine with the chosen side of each difference. It never removes an item of mine. */
export function mergeShare(
	mine: ShareSnapshot,
	theirs: ShareBundle,
	choices: Record<string, ShareChoice>,
	now: string
): MergedShare {
	const settings: Partial<SharedSettings> = {};

	for (const field of settingFields) {
		if (choices[idOf('setting', field)] === 'theirs') Object.assign(settings, { [field]: theirs.project[field] });
	}

	const flows = structuredClone(mine.list.flows);
	const recipes = { ...mine.recipes };
	const links = { ...mine.links };
	const pairs = matchFlows(mine.list.flows, theirs.flows.flows);

	/** A new screen or flow brings its own recipe and link: theirs under `from`, written under `to`. */
	const carry = (from: string, to: string) => {
		if (theirs.recipes[from]) recipes[to] = theirs.recipes[from];
		if (theirs.designLinks[from]) links[to] = theirs.designLinks[from];
	};

	for (const flow of theirs.flows.flows) {
		const mineFlow = pairs.get(flow.id);

		if (!mineFlow) {
			if (choices[idOf('flow', flow.id)] !== 'add') continue;
			flows.push(structuredClone(flow));
			for (const screen of flow.screens) carry(screenStoreKey(flow.id, screen.id), screenStoreKey(flow.id, screen.id));
			continue;
		}

		const index = flows.findIndex((other) => other.id === mineFlow.id);
		let merged = flows[index];

		if (choices[idOf('flow', flow.id)] === 'theirs') merged = takeFlow(merged, flow, now);
		// Files are found by this Mac's scans: mine win while I have any.
		merged = { ...merged, files: mineFlow.files.length ? merged.files : [...flow.files] };

		const screens = matchScreens(mineFlow.screens, flow.screens);

		for (const screen of flow.screens) {
			const mineScreen = screens.get(screen.id);
			const choice = choices[idOf('screen', flow.id, screen.id)];

			if (mineScreen && choice === 'theirs') {
				merged = {
					...merged,
					screens: merged.screens.map((other) => (other.id === mineScreen.id ? takeScreen(other, screen) : other)),
				};
			} else if (!mineScreen && choice === 'add') {
				merged = { ...merged, screens: [...merged.screens, structuredClone(screen)] };
				carry(screenStoreKey(flow.id, screen.id), screenStoreKey(mineFlow.id, screen.id));
			}
		}
		flows[index] = merged;
	}

	for (const { ids, theirKey, myKey } of matchedScreens(mine, theirs)) {
		const recipe = choices[idOf('recipe', ...ids)];
		const link = choices[idOf('link', ...ids)];

		if ((recipe === 'theirs' || recipe === 'add') && theirs.recipes[theirKey])
			recipes[myKey] = theirs.recipes[theirKey];
		if ((link === 'theirs' || link === 'add') && theirs.designLinks[theirKey])
			links[myKey] = theirs.designLinks[theirKey];
	}

	const remembered = rememberedWithMyIds(mine, theirs);

	return {
		settings,
		list: {
			flows,
			sharedFiles: mine.list.sharedFiles.length ? [...mine.list.sharedFiles] : [...theirs.flows.sharedFiles],
			dismissed: union(mine.list.dismissed, remembered.dismissed),
			resolved: union(mine.list.resolved, remembered.resolved),
		},
		recipes,
		links,
	};
}
