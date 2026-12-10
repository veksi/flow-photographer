import type {
	DesignFile,
	EndCheck,
	Target,
	SharedFlowList,
	SharedProject,
	DesignLink,
	Flow,
	FlowList,
	Project,
	Recipe,
	RecipeBook,
	RecipeStep,
	Screen,
	ScreenRecipes,
	ShareBundle,
} from '../shared/types.ts';
import { stacks } from '../shared/types.ts';
import { parseScreenStoreKey, screenStoreKey } from '../shared/screen-key.ts';
import { checkCaptureSettings } from './capture-settings.ts';
import { isRecipe } from './capture-tools/recipe.ts';
import { parseDesignLink } from './design-link.ts';
import { checkFlowList } from './flow-check.ts';
import { projectInput, variantName } from './ipc-input.ts';
import { projectFieldErrors, uuidPattern } from './projects.ts';

/**
 * What travels in a share. Every object is rebuilt from an allow-list of fields and never spread from a
 * stored one, so a field added to a stored value later stays on this Mac until it is named here.
 */

function sharedScreen(screen: Screen): Screen {
	return {
		id: screen.id,
		name: screen.name,
		kind: screen.kind,
		origin: screen.origin,
		edited: screen.edited,
		missing: screen.missing,
		deleted: screen.deleted,
	};
}

function sharedFlow(flow: Flow): Flow {
	return {
		id: flow.id,
		name: flow.name,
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
		notes: flow.notes,
		screens: flow.screens.map(sharedScreen),
	};
}

function sharedTarget(target: Target): Target {
	const nth = target.nth === undefined ? {} : { nth: target.nth };

	if ('testId' in target) return { testId: target.testId, ...nth };
	if ('role' in target) return { role: target.role, name: target.name, ...nth };

	return { text: target.text, ...nth };
}

function sharedStep(step: RecipeStep): RecipeStep {
	return {
		do: step.do,
		...(step.hand === undefined
			? {}
			: {
					hand: {
						reason: step.hand.reason,
						note: step.hand.note,
						end: { path: step.hand.end.path, heading: step.hand.end.heading },
					},
				}),
		...(step.target === undefined ? {} : { target: sharedTarget(step.target) }),
		...(step.value === undefined ? {} : { value: step.value }),
		...(step.ms === undefined ? {} : { ms: step.ms }),
	};
}

function sharedEnd(end: EndCheck): EndCheck {
	return {
		path: end.path,
		status: end.status,
		heading: end.heading,
		...(end.loginPage === undefined ? {} : { loginPage: end.loginPage }),
	};
}

/** A recipe as it travels (`savedAt` and `broken` included: the test data in it is the point). */
export function sharedRecipe(recipe: Recipe): Recipe {
	return {
		steps: recipe.steps.map(sharedStep),
		end: sharedEnd(recipe.end),
		language: recipe.language,
		savedAt: recipe.savedAt,
		broken: recipe.broken,
	};
}

export function sharedScreenRecipes(value: ScreenRecipes): ScreenRecipes {
	return {
		recipe: value.recipe === null ? null : sharedRecipe(value.recipe),
		byVariant: Object.fromEntries(
			Object.entries(value.byVariant).map(([variant, recipe]) => [variant, sharedRecipe(recipe)])
		),
	};
}

function sharedLink(link: DesignLink): DesignLink {
	return { fileKey: link.fileKey, nodeId: link.nodeId, url: link.url };
}

export function buildBundle(input: {
	project: Project;
	list: FlowList;
	book: RecipeBook;
	design: DesignFile;
	now: string;
}): ShareBundle {
	const { project, list, book, design } = input;

	return {
		format: 'flow-photographer',
		version: 1,
		exportedAt: input.now,
		project: {
			id: project.id,
			name: project.name,
			testAddress: project.testAddress,
			figmaPage: project.figmaPage,
			stacks: project.stacks === null ? null : [...project.stacks],
			variants: structuredClone(project.variants),
			masking: structuredClone(project.masking),
			allowedWritePaths: [...project.allowedWritePaths],
		},
		flows: {
			flows: list.flows.map(sharedFlow),
			sharedFiles: [...list.sharedFiles],
			dismissed: [...list.dismissed],
			resolved: [...list.resolved],
		},
		recipes: Object.fromEntries(Object.entries(book.screens).map(([key, value]) => [key, sharedScreenRecipes(value)])),
		designLinks: Object.fromEntries(Object.entries(design.links).map(([key, link]) => [key, sharedLink(link)])),
	};
}

export type BundleCheck = { ok: true; bundle: ShareBundle } | { ok: false; error: string };

// What came from outside is unchecked until the checks below have looked at it.
type Raw = any;

const settingError = (field: string) => `This share has a broken project setting: ${field}.`;

/** The project fields the form also takes, in the order they are checked. */
const formFields = ['name', 'testAddress', 'figmaPage', 'variants', 'masking', 'allowedWritePaths'] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

function checkProject(value: unknown): { ok: true; project: SharedProject } | { ok: false; error: string } {
	if (!isRecord(value) || typeof value.id !== 'string' || !uuidPattern.test(value.id)) {
		return { ok: false, error: 'This share has a broken project id.' };
	}
	// Each field on its own through the window's shape checks, so the message can name the one that broke.
	for (const field of formFields) {
		try {
			projectInput({ [field]: value[field] });
		} catch {
			return { ok: false, error: settingError(field) };
		}
	}

	const shaped = projectInput(Object.fromEntries(formFields.map((field) => [field, value[field]])));
	const [field] = Object.keys({
		...projectFieldErrors({ name: shaped.name, testAddress: shaped.testAddress, figmaPage: shaped.figmaPage ?? null }),
		...checkCaptureSettings(shaped),
	});

	if (field) return { ok: false, error: settingError(field) };
	if (
		value.stacks !== null &&
		!(Array.isArray(value.stacks) && value.stacks.every((stack) => stacks.some((known) => known === stack)))
	) {
		return { ok: false, error: settingError('stacks') };
	}

	return {
		ok: true,
		project: {
			id: value.id,
			name: shaped.name.trim(),
			testAddress: shaped.testAddress.trim(),
			figmaPage: typeof shaped.figmaPage === 'string' && shaped.figmaPage.trim() ? shaped.figmaPage.trim() : null,
			stacks: value.stacks === null ? null : [...(value.stacks as SharedProject['stacks'] & object)],
			variants: structuredClone(shaped.variants as SharedProject['variants']),
			masking: structuredClone(shaped.masking as SharedProject['masking']),
			allowedWritePaths: [...(shaped.allowedWritePaths as string[])],
		},
	};
}

type Keyed<T> = { ok: true; value: Record<string, T> } | { ok: false; error: string };

/** The name of each screen of the checked list, by its store key: recipes and links may only name these. */
function screenNames(list: SharedFlowList): Map<string, string> {
	return new Map(
		list.flows.flatMap((flow) => flow.screens.map((screen) => [screenStoreKey(flow.id, screen.id), screen.name]))
	);
}

/**
 * A map keyed by screen store keys, each key a screen of the bundle and each value rebuilt by `read`
 * (null when it doesn't check out). A key that names no screen gets `unknown`; a broken value `broken(name)`.
 */
function checkKeyed<T>(
	value: unknown,
	names: Map<string, string>,
	read: (item: unknown) => T | null,
	unknown: string,
	broken: (screen: string) => string
): Keyed<T> {
	if (!isRecord(value)) return { ok: false, error: unknown };

	const entries: [string, T][] = [];

	for (const [key, item] of Object.entries(value)) {
		const name = parseScreenStoreKey(key) ? names.get(key) : undefined;

		if (name === undefined) return { ok: false, error: unknown };

		const rebuilt = read(item);

		if (rebuilt === null) return { ok: false, error: broken(name) };
		entries.push([key, rebuilt]);
	}

	return { ok: true, value: Object.fromEntries(entries) };
}

function readRecipes(value: unknown): ScreenRecipes | null {
	if (!isRecord(value) || !isRecord(value.byVariant)) return null;
	if (value.recipe !== null && !isRecipe(value.recipe)) return null;

	const byVariant: [string, unknown][] = Object.entries(value.byVariant);

	for (const [variant, recipe] of byVariant) {
		try {
			variantName(variant);
		} catch {
			return null;
		}
		if (!isRecipe(recipe)) return null;
	}

	return sharedScreenRecipes({
		recipe: value.recipe as Recipe | null,
		byVariant: Object.fromEntries(byVariant) as Record<string, Recipe>,
	});
}

function readLink(value: unknown): DesignLink | null {
	if (!isRecord(value) || typeof value.url !== 'string') return null;

	const parsed = parseDesignLink(value.url);

	return parsed.ok ? parsed.link : null;
}

/** An incoming bundle, every field checked as window input is, and rebuilt with only the known fields. */
export function checkBundle(raw: unknown): BundleCheck {
	const input = raw as Raw;
	const project = checkProject(input?.project);

	if (!project.ok) return project;

	const flows = checkFlowList(input.flows);

	if (!flows.ok) return flows;

	const names = screenNames(flows.list);
	const recipes = checkKeyed(
		input.recipes,
		names,
		readRecipes,
		'This share has a broken recipe.',
		(screen) => `This share has a broken recipe for "${screen}".`
	);

	if (!recipes.ok) return recipes;

	const links = checkKeyed(
		input.designLinks,
		names,
		readLink,
		'This share has a broken design link.',
		(screen) => `This share has a broken design link for "${screen}".`
	);

	if (!links.ok) return links;
	if (typeof input.exportedAt !== 'string' || Number.isNaN(Date.parse(input.exportedAt))) {
		return { ok: false, error: 'This share has a broken export time.' };
	}

	return {
		ok: true,
		bundle: {
			format: 'flow-photographer',
			version: 1,
			exportedAt: input.exportedAt,
			project: project.project,
			flows: flows.list,
			recipes: recipes.value,
			designLinks: links.value,
		},
	};
}
