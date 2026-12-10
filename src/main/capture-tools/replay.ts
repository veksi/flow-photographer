import type { Locator, Page } from 'playwright-core';
import { guardSentences } from '../../shared/guard-sentences.ts';
import type { Recipe, RecipeStep, Target } from '../../shared/types.ts';
import { isLoginPage, probeLoginFields } from '../login-page.ts';
import { createCovered } from './covered.ts';
import type { Covered } from './covered.ts';
import type { Guard } from './guards.ts';
import { actionRefusal, toLocator } from './outline.ts';
import { endCheckOf, isLocalPath, isRecipe, matchesEnd } from './recipe.ts';

export interface ReplayOptions {
	testAddress: string;
	/** The language this replay runs in; null is the app's default. */
	language: string | null;
	guard: Guard;
	allowFormSubmit: boolean;
	/** The flow context's settle: after each step, so the data a step loads is on the page before the next. */
	settle: () => Promise<void>;
	/**
	 * Given in a flow that runs with the saved session: asked once, the first time a step lands on a
	 * login page or on another host (a single sign-on). True (the session is gone) ends the replay as
	 * expired; false makes a login page an ordinary in-app page, such as Change password, and another
	 * host an ordinary refusal.
	 */
	sessionGone?: () => Promise<boolean>;
}

export interface PlayOptions extends ReplayOptions {
	/** The secret parts a step by hand brought in: an `open` with a marker is filled from them. */
	covered?: Covered;
	/** Asked at a `hand` step. Null when the designer did it; else why the replay stops. Left out: a hand step stops the replay. */
	onHand?: (step: RecipeStep, index: number) => Promise<string | null>;
}

type Stopped = { ok: false; reason: string; expired: boolean };
export type ReplayResult = { ok: true } | Stopped;
/** A play that stopped: `at` is the index of the step it stopped at. */
export type PlayResult = { ok: true } | (Stopped & { at: number });

export const handNeedsYou = 'This screen needs a step you do by hand.';
export const handComesFirst = 'This step needs the step by hand first.';

/** The reason of a replay that ended as expired. */
export const savedLoginGone = 'The saved login no longer works.';

/** Each step gets this long to find its element and to act. */
const stepTimeoutMs = 10_000;

/** What a step says about the element it is for, as a name a designer knows. */
function nameOf(target: Target): string {
	return 'testId' in target ? target.testId : 'role' in target ? target.name : target.text;
}

/** A target with the markers in its text filled in; null when a marker was never learned. */
function filledTarget(target: Target, covered: Covered): Target | null {
	if ('testId' in target) {
		const testId = covered.fill(target.testId);

		return testId === null ? null : { ...target, testId };
	}

	if ('role' in target) {
		const name = covered.fill(target.name);

		return name === null ? null : { ...target, name };
	}

	const text = covered.fill(target.text);

	return text === null ? null : { ...target, text };
}

/** A step that did not work, with the sentence to show. */
class StepFailure extends Error {}

async function onLoginPage(page: Page, testAddress: string): Promise<boolean> {
	// A page that is not an http page (blank, a browser error page) says nothing about a login.
	if (!/^https?:/i.test(page.url())) return false;

	try {
		const fields = await page.evaluate(probeLoginFields);

		return isLoginPage({ url: page.url(), ...fields }, testAddress);
	} catch {
		return false;
	}
}

/** Runs one step, asking the live tools' question before anything that acts. Throws a StepFailure. */
async function runStep(page: Page, step: RecipeStep, at: number, options: PlayOptions): Promise<void> {
	const rules = { testAddress: options.testAddress, allowFormSubmit: options.allowFormSubmit };

	if (step.do === 'hand') {
		const stop = options.onHand ? await options.onHand(step, at) : handNeedsYou;

		if (stop !== null) throw new StepFailure(stop);

		return;
	}

	if (step.do === 'open') {
		// A marker stands for a part the step by hand brought in: without it, the address can't be built.
		const path = (options.covered ?? createCovered()).fill(step.value ?? '');

		// A part may hold a `/`: what it fills to is a path on the test host, as an open step's value is.
		if (path === null || !isLocalPath(path)) throw new StepFailure(handComesFirst);

		const url = new URL(path, new URL(options.testAddress).origin);

		await page.goto(url.href, { timeout: stepTimeoutMs, waitUntil: 'load' });

		return;
	}

	if (step.do === 'wait') {
		if (step.value !== undefined) {
			const text = step.value;

			await page
				.getByText(text)
				.first()
				.waitFor({ state: 'visible', timeout: stepTimeoutMs })
				.catch(() => {
					throw new StepFailure(`Never saw "${text}".`);
				});
		} else await page.waitForTimeout(step.ms ?? 0);

		return;
	}

	if (step.do === 'press') {
		const key = step.value ?? '';
		const refusal = key === 'Enter' ? await actionRefusal(page, null, 'enter', rules) : null;

		if (refusal) throw new StepFailure(refusal);

		await page.keyboard.press(key);

		return;
	}

	const target = step.target;

	if (!target) throw new StepFailure('A step has no element to act on.');

	// A marker stands for a part the step by hand brought in; the page is searched with the part itself.
	const filled = filledTarget(target, options.covered ?? createCovered());

	if (!filled) throw new StepFailure(handComesFirst);

	const locator: Locator = toLocator(page, filled);
	// Said as it is kept, with markers, never with the part.
	const name = nameOf(target);

	try {
		await locator.waitFor({ state: 'visible', timeout: stepTimeoutMs });
	} catch (error) {
		const text = error instanceof Error ? error.message : '';

		throw new StepFailure(
			text.includes('strict mode violation') ? `More than one element matches "${name}".` : `Couldn't find "${name}".`
		);
	}

	const refusal = await actionRefusal(page, locator, step.do, rules);

	if (refusal) throw new StepFailure(refusal);

	try {
		if (step.do === 'click') await locator.click({ timeout: stepTimeoutMs });
		else if (step.do === 'fill') await locator.fill(step.value ?? '', { timeout: stepTimeoutMs });
		else await locator.selectOption({ label: step.value ?? '' }, { timeout: stepTimeoutMs });
	} catch {
		const verb = step.do === 'click' ? 'click' : step.do === 'fill' ? 'type into' : 'choose in';

		throw new StepFailure(`Couldn't ${verb} "${name}".`);
	}
}

/** Wraps a session check so it is asked once; later asks say the session is fine. */
function askOnce(check: (() => Promise<boolean>) | undefined): () => Promise<boolean> {
	let asked = false;

	return async () => {
		if (!check || asked) return false;

		asked = true;

		return check().catch(() => false);
	};
}

/** A navigation the guard stopped. In a session flow, a page on another host may be the login of a gone session. */
async function refusedBy(refusal: string, sessionGone: () => Promise<boolean>): Promise<Stopped> {
	return refusal === guardSentences.offHost && (await sessionGone())
		? { ok: false, reason: savedLoginGone, expired: true }
		: { ok: false, reason: refusal, expired: false };
}

/**
 * Plays steps on a page with every check `replayRecipe` makes after a step, and no end check. It stops
 * at the first refusal, step that can't be done or hand step that is not done, saying which step
 * (`at`); as expired when the session check says the saved session is gone. A hand step is given to
 * `onHand`; without it, the play stops there.
 */
export async function playSteps(page: Page, steps: RecipeStep[], options: PlayOptions): Promise<PlayResult> {
	let sessionChecked = false;
	let seenHand = false;

	/** In a session flow, asks the session check, once per play. */
	const sessionGone = async (): Promise<boolean> => {
		if (!options.sessionGone || sessionChecked) return false;

		sessionChecked = true;

		return options.sessionGone().catch(() => false);
	};

	// Anything the guard stopped before the play started is not this play's.
	options.guard.takeRefusal();

	for (const [at, step] of steps.entries()) {
		let failure: string | null = null;

		try {
			await runStep(page, step, at, options);
		} catch (error) {
			failure = error instanceof StepFailure ? error.message : `Couldn't do the step "${step.do}".`;
		}

		// A navigation the guard stopped explains a failure, and ends a play that seemed to go on.
		const refusal = options.guard.takeRefusal();

		if (refusal) return { ...(await refusedBy(refusal, sessionGone)), at };

		// Also after a click that only changes the route: its data comes later, and the end check reads it.
		if (failure === null) await options.settle();

		// An address the page was on before a step by hand has nothing secret in it: the run that made the steps saw it too.
		if (step.do === 'hand') seenHand = true;
		else if (options.covered && !seenHand && /^https?:/i.test(page.url())) options.covered.see(page.url());

		// In a session flow, a login page may mean the session is gone, whatever step got there.
		if (options.sessionGone && !sessionChecked && (await onLoginPage(page, options.testAddress))) {
			if (await sessionGone()) return { ok: false, reason: savedLoginGone, expired: true, at };
		}

		if (failure !== null) return { ok: false, reason: failure, expired: false, at };
	}

	return { ok: true };
}

/**
 * Plays a recipe on a page of a flow context, with no Claude. Every action goes through the
 * question the live tools ask (`actionRefusal`), because a recipe may have come from a teammate:
 * what was fine once is not assumed fine now. It ends as broken on the first refusal, on a step
 * that can't be done (a step by hand included: there is nobody to do it), or when the page it ends
 * on is not the one recorded, also when the guard stopped a page on another host after the last
 * step; as expired when the session check says the saved session is gone.
 */
export async function replayRecipe(page: Page, recipe: Recipe, options: ReplayOptions): Promise<ReplayResult> {
	if (!isRecipe(recipe)) return { ok: false, reason: 'The saved recipe is not valid.', expired: false };

	// One session check for the steps and the end of the replay.
	const sessionGone = askOnce(options.sessionGone);
	const played = await playSteps(page, recipe.steps, {
		...options,
		...(options.sessionGone ? { sessionGone } : {}),
	});

	if (!played.ok) return { ok: false, reason: played.reason, expired: played.expired };

	const loginPage = await onLoginPage(page, options.testAddress);
	let result: ReplayResult;

	try {
		const seen = { ...(await endCheckOf(page, options.guard.status())), loginPage };
		const reason = matchesEnd(recipe.end, seen, recipe.language === options.language);

		result = reason === null ? { ok: true } : { ok: false, reason, expired: false };
	} catch {
		// The page changed under the check (a script redirected it): that is the page's doing, not an error.
		result = { ok: false, reason: `Couldn't read the page it ended on.`, expired: false };
	}

	// A page that went to another host after the last step. The guard took it back, so the check
	// may have read the way back and passed: the refusal decides.
	const refusal = options.guard.takeRefusal();

	return refusal ? refusedBy(refusal, sessionGone) : result;
}
