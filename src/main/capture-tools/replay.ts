import type { Locator, Page } from 'playwright-core';
import type { Recipe, RecipeStep, Target } from '../../shared/types.ts';
import { isLoginPage, probeLoginFields } from '../login-page.ts';
import type { Guard } from './guards.ts';
import { actionRefusal, toLocator } from './outline.ts';
import { endCheckOf, isRecipe, matchesEnd } from './recipe.ts';

export interface ReplayOptions {
	testAddress: string;
	/** The language this replay runs in; null is the app's default. */
	language: string | null;
	guard: Guard;
	allowFormSubmit: boolean;
	/**
	 * Given in a flow that runs with the saved session: asked once, the first time a step lands on a
	 * login page. True (the session is gone) ends the replay as expired; false makes the page an
	 * ordinary in-app page, such as Change password.
	 */
	sessionGone?: () => Promise<boolean>;
}

export type ReplayResult = { ok: true } | { ok: false; reason: string; expired: boolean };

/** Each step gets this long to find its element and to act. */
const stepTimeoutMs = 10_000;
const idleTimeoutMs = 5000;

/** What a step says about the element it is for, as a name a designer knows. */
function nameOf(target: Target): string {
	return 'testId' in target ? target.testId : 'role' in target ? target.name : target.text;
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

/** Waits for the page to be done with a step: loaded, and quiet for a moment if it can be. */
async function settle(page: Page): Promise<void> {
	await page.waitForLoadState('load', { timeout: stepTimeoutMs }).catch(() => undefined);
	await page.waitForLoadState('networkidle', { timeout: idleTimeoutMs }).catch(() => undefined);
}

/** Runs one step, asking the live tools' question before anything that acts. Throws a StepFailure. */
async function runStep(page: Page, step: RecipeStep, options: ReplayOptions): Promise<void> {
	const rules = { testAddress: options.testAddress, allowFormSubmit: options.allowFormSubmit };

	if (step.do === 'open') {
		const url = new URL(step.value ?? '', new URL(options.testAddress).origin);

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

	const locator: Locator = toLocator(page, target);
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

/**
 * Plays a recipe on a page of a flow context, with no Claude. Every action goes through the
 * question the live tools ask (`actionRefusal`), because a recipe may have come from a teammate:
 * what was fine once is not assumed fine now. It ends as broken on the first refusal, on a step
 * that can't be done, or when the page it ends on is not the one recorded; as expired when the
 * session check says the saved session is gone.
 */
export async function replayRecipe(page: Page, recipe: Recipe, options: ReplayOptions): Promise<ReplayResult> {
	if (!isRecipe(recipe)) return { ok: false, reason: 'The saved recipe is not valid.', expired: false };

	/** The end check, as the result of a replay that stopped here. */
	const finish = async (): Promise<ReplayResult> => {
		const loginPage = await onLoginPage(page, options.testAddress);

		try {
			const seen = { ...(await endCheckOf(page, options.guard.status())), loginPage };
			const reason = matchesEnd(recipe.end, seen, recipe.language === options.language);

			return reason === null ? { ok: true } : { ok: false, reason, expired: false };
		} catch {
			// The page changed under the check (a script redirected it): that is the page's doing, not an error.
			return { ok: false, reason: `Couldn't read the page it ended on.`, expired: false };
		}
	};

	// Anything the guard stopped before the replay started is not this replay's.
	options.guard.takeRefusal();

	let sessionChecked = false;

	for (const step of recipe.steps) {
		let failure: string | null = null;

		try {
			await runStep(page, step, options);
		} catch (error) {
			failure = error instanceof StepFailure ? error.message : `Couldn't do the step "${step.do}".`;
		}

		// A navigation the guard stopped explains a failure, and ends a replay that seemed to go on.
		const refusal = options.guard.takeRefusal();

		if (refusal) return { ok: false, reason: refusal, expired: false };

		if (failure === null) await settle(page);

		// In a session flow, a login page may mean the session is gone, whatever step got there.
		if (options.sessionGone && !sessionChecked && (await onLoginPage(page, options.testAddress))) {
			sessionChecked = true;

			if (await options.sessionGone().catch(() => false)) {
				return { ok: false, reason: 'The saved login no longer works.', expired: true };
			}
		}

		if (failure !== null) return { ok: false, reason: failure, expired: false };
	}

	return finish();
}
