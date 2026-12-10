import type { Page } from 'playwright-core';
import { designerTextProblem, maxHandReason } from '../../shared/by-hand.ts';
import type { EndCheck, HandStep, Recipe, RecipeStep, Target } from '../../shared/types.ts';
import { stepKinds } from '../../shared/types.ts';
import { maxStoredScreens } from '../merge-scan.ts';

/**
 * Recipes: the steps that reach a screen, and the check that a replay ended on the right one.
 * A recipe can come from a teammate's shared project, so `isRecipe` accepts nothing it does not
 * know, and replay still asks every action's question again (`replay.ts`).
 */

/** Most actions a run may spend to reach one screen. */
export const stepsPerScreen = 40;
/** Most steps in a recipe. Steps add up over a whole session: a full flow of screens, at most this many actions each. */
export const maxSteps = maxStoredScreens * stepsPerScreen;
const maxText = 2000;
export const maxWaitMs = 5000;
export const pressKeys = ['Enter', 'Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An id looks like all digits, a UUID, or 6 or more letters and digits with a digit among them. */
export function isIdSegment(segment: string): boolean {
	return /^\d+$/.test(segment) || uuid.test(segment) || (/^[a-z0-9]{6,}$/i.test(segment) && /\d/.test(segment));
}

function patternOfPath(path: string): string {
	const pattern = path
		.split('/')
		.map((segment) => (isIdSegment(segment) ? '*' : segment))
		.join('/');

	return pattern.length > 1 ? pattern.replace(/\/+$/, '') || '/' : '/';
}

/**
 * The path of a page with its ids as `*`, so `/offers/42` and `/offers/43` are the same screen.
 * A hash route (`#/offers/42`) counts as a path of its own; a query, and a hash that is not a
 * route, are left out.
 */
export function pathPattern(url: string): string {
	let parsed: URL;

	try {
		parsed = new URL(url);
	} catch {
		return '/';
	}

	const path = patternOfPath(parsed.pathname);

	if (!parsed.hash.startsWith('#/')) return path;

	const route = parsed.hash.slice(1).split('?')[0] ?? '';

	return `${path}#${patternOfPath(route)}`;
}

/** A heading compared across runs: lower case, one space between words, numbers as `#`. */
export function normalizeHeading(text: string): string {
	return text.trim().replace(/\s+/g, ' ').toLowerCase().replace(/\d+/g, '#');
}

/** What the page shows now: its path pattern, the status of its document and its first heading. */
export async function endCheckOf(page: Page, status: number): Promise<EndCheck> {
	const heading = await page.evaluate(() => {
		const visible = [...document.querySelectorAll('h1')].find((element) => element.checkVisibility());

		return (visible?.textContent?.trim() || document.title).slice(0, 200);
	});

	return { path: pathPattern(page.url()), status, heading: normalizeHeading(heading) };
}

/** Null when the page is the one the recipe ended on, otherwise why not. */
export function matchesEnd(
	expected: EndCheck,
	seen: EndCheck & { loginPage: boolean },
	compareHeading: boolean
): string | null {
	// A login page is a screen of its own: it counts only where the recipe recorded one.
	if (seen.loginPage !== (expected.loginPage === true)) {
		return seen.loginPage ? 'Ended on a login page.' : 'Ended on a page that is not a login page.';
	}
	// An error page is never the screen, whatever the recipe says it ended on.
	if (seen.status < 200 || seen.status >= 400) return `The page answered ${seen.status}.`;
	if (seen.path !== expected.path) return `Ended on ${seen.path} instead of ${expected.path}.`;
	if (compareHeading && seen.heading !== expected.heading) {
		return `The heading was "${seen.heading}", not "${expected.heading}".`;
	}

	return null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.length <= maxText;
const hasOnly = (value: Record<string, unknown>, keys: string[]) =>
	Object.keys(value).every((key) => keys.includes(key));

function isTarget(value: unknown): value is Target {
	if (!isObject(value)) return false;
	if (value['nth'] !== undefined && !(Number.isInteger(value['nth']) && (value['nth'] as number) >= 0)) return false;

	if (hasOnly(value, ['testId', 'nth']) && 'testId' in value) return isText(value['testId']);
	if (hasOnly(value, ['role', 'name', 'nth']) && 'role' in value) return isText(value['role']) && isText(value['name']);
	if (hasOnly(value, ['text', 'nth']) && 'text' in value) return isText(value['text']);

	return false;
}

/**
 * A path on the test host: one slash first, no scheme, host, backslash or control character (a tab
 * or line break inside `//` is dropped by the URL parser and would make it a host), and one that
 * resolves to the same origin it is given.
 */
export const isLocalPath = (value: unknown): value is string => {
	if (!isText(value) || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return false;
	if ([...value].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f)) return false;

	try {
		return new URL(value, 'http://test.invalid').origin === 'http://test.invalid';
	} catch {
		return false;
	}
};

/** Whether a recipe has a step only the designer can do. */
export const hasHandStep = (recipe: Pick<Recipe, 'steps'>): boolean => recipe.steps.some((step) => step.do === 'hand');

function isHand(value: unknown): value is HandStep {
	if (!isObject(value) || !hasOnly(value, ['reason', 'note', 'end']) || !('end' in value)) return false;

	const { reason, note, end } = value;

	return (
		isText(reason) &&
		reason.length >= 1 &&
		reason.length <= maxHandReason &&
		designerTextProblem(reason, 'note') === null &&
		isText(note) &&
		designerTextProblem(note, 'note') === null &&
		isObject(end) &&
		Object.keys(end).length === 2 &&
		isText(end['path']) &&
		isText(end['heading'])
	);
}

function isStep(value: unknown): value is RecipeStep {
	if (!isObject(value) || !hasOnly(value, ['do', 'target', 'value', 'ms', 'hand'])) return false;

	const { target, value: text, ms } = value;
	const kind = value['do'];

	if (!stepKinds.includes(kind as RecipeStep['do'])) return false;

	// Only a step by hand has a `hand`, and it has nothing else.
	if (kind === 'hand') {
		return isHand(value['hand']) && target === undefined && text === undefined && ms === undefined;
	}

	if (value['hand'] !== undefined) return false;

	switch (kind) {
		case 'open':
			return isLocalPath(text) && target === undefined && ms === undefined;
		case 'click':
			return isTarget(target) && text === undefined && ms === undefined;
		case 'fill':
		case 'choose':
			return isTarget(target) && isText(text) && ms === undefined;
		case 'press':
			return pressKeys.includes(text as (typeof pressKeys)[number]) && target === undefined && ms === undefined;
		default:
			// wait: text to see, or a pause.
			return (
				target === undefined &&
				((isText(text) && ms === undefined) ||
					(text === undefined && typeof ms === 'number' && Number.isInteger(ms) && ms >= 0 && ms <= maxWaitMs))
			);
	}
}

function isEnd(value: unknown): value is EndCheck {
	return (
		isObject(value) &&
		hasOnly(value, ['path', 'status', 'heading', 'loginPage']) &&
		(value['loginPage'] === undefined || typeof value['loginPage'] === 'boolean') &&
		isText(value['path']) &&
		// A recipe ends on a page that loaded: never an error page.
		Number.isInteger(value['status']) &&
		(value['status'] as number) >= 200 &&
		(value['status'] as number) < 400 &&
		isText(value['heading'])
	);
}

/** Whether `value` is a recipe this app could have written: known kinds and keys, nothing oversized. */
export function isRecipe(value: unknown): value is Recipe {
	return (
		isObject(value) &&
		hasOnly(value, ['steps', 'end', 'language', 'savedAt', 'broken']) &&
		Array.isArray(value['steps']) &&
		value['steps'].length <= maxSteps &&
		value['steps'].every(isStep) &&
		isEnd(value['end']) &&
		(value['language'] === null || isText(value['language'])) &&
		isText(value['savedAt']) &&
		(value['broken'] === null || isText(value['broken']))
	);
}
