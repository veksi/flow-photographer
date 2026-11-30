import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Browser, BrowserServer, Page } from 'playwright-core';
import type { Recipe, RecipeStep, Variant } from '../../shared/types.ts';
import { connectBrowser, isBrowserInstalled, launchBrowserServer } from '../browser.ts';
import { loggedInState, startLoginSite } from '../testing/login-site.ts';
import { offerRecipe } from '../testing/recipes.ts';
import { openFlowContext } from './context.ts';
import { replayRecipe } from './replay.ts';
import type { ReplayOptions } from './replay.ts';
import { probeLoginFields } from '../login-page.ts';

const skip = (await isBrowserInstalled()) ? false : 'Chromium for Playwright is not installed';
const defaultVariant: Variant = { name: 'default', width: 1440, theme: 'light', language: null };

let site: Awaited<ReturnType<typeof startLoginSite>>;
let server: BrowserServer | undefined;
let browser: Browser | undefined;
let statePath: string;

before(async () => {
	site = await startLoginSite();

	if (!skip) {
		server = await launchBrowserServer();
		browser = await connectBrowser(server.wsEndpoint());
	}
});

after(async () => {
	await browser?.close();
	await server?.close();
	await site?.close();
});

/** A fresh page (logged in unless told otherwise) with the guards of a flow, and a replay of `recipe` on it. */
async function replay(
	t: TestContext,
	recipe: Recipe,
	options: {
		loggedIn?: boolean;
		allowFormSubmit?: boolean;
		language?: string | null;
		/** Runs on the page before the replay: to serve a page the test site does not have. */
		prepare?: (page: Page) => Promise<unknown>;
	} = {}
) {
	assert.ok(browser);

	site.writes.length = 0;

	const { loggedIn = true, allowFormSubmit = false, language = null } = options;
	const path = loggedIn ? await storageState(t) : null;
	const { context, page, guard } = await openFlowContext(browser, {
		variant: defaultVariant,
		storageStatePath: path,
		guard: { base: site.url, allowFormSubmit, allowedWritePaths: [] },
	});

	t.after(() => context.close());
	await options.prepare?.(page);

	const result = await replayRecipe(page, recipe, { testAddress: site.url, language, guard, allowFormSubmit });

	return { result, page };
}

async function storageState(t: TestContext): Promise<string> {
	const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
	const { tmpdir } = await import('node:os');
	const { join } = await import('node:path');
	const folder = await mkdtemp(join(tmpdir(), 'replay-test-'));

	t.after(() => rm(folder, { recursive: true, force: true }));
	statePath = join(folder, 'state.json');
	await writeFile(statePath, JSON.stringify(loggedInState()));

	return statePath;
}

const withSteps = (...steps: RecipeStep[]): Recipe => ({ ...offerRecipe, steps });

test('a saved recipe replays on a fresh page', { skip }, async (t) => {
	const { result, page } = await replay(t, offerRecipe);

	assert.deepEqual(result, { ok: true });
	assert.equal(await page.getByRole('textbox', { name: 'Company name' }).inputValue(), 'Test Company');
	assert.equal(await page.getByRole('combobox', { name: 'Country' }).inputValue(), 'Slovenia');
});

test('a changed heading breaks the recipe', { skip }, async (t) => {
	const { result } = await replay(t, { ...offerRecipe, end: { ...offerRecipe.end, heading: 'old heading' } });

	assert.deepEqual(result, {
		ok: false,
		reason: 'The heading was "new offer", not "old heading".',
		loginPage: false,
	});
});

test('a missing element breaks it with its name', { skip }, async (t) => {
	const { result } = await replay(
		t,
		withSteps({ do: 'open', value: '/offers' }, { do: 'click', target: { role: 'button', name: 'Archive all' } })
	);

	assert.deepEqual(result, { ok: false, reason: `Couldn't find "Archive all".`, loginPage: false });
});

test('replay keeps the same guardrails', { skip }, async (t) => {
	const { result } = await replay(
		t,
		withSteps({ do: 'open', value: '/offers/new' }, { do: 'click', target: { role: 'button', name: 'Create offer' } })
	);

	assert.equal(result.ok, false);
	assert.match(
		(result as { reason: string }).reason,
		/^Submitting forms is off for this project\./,
		'the same sentence as the live tools'
	);
	assert.deepEqual(site.writes, []);
});

test('replay refuses to press Enter in a form', { skip }, async (t) => {
	const { result } = await replay(
		t,
		withSteps(
			{ do: 'open', value: '/offers/new' },
			{ do: 'click', target: { role: 'textbox', name: 'Company name' } },
			{ do: 'press', value: 'Enter' }
		)
	);

	assert.equal(result.ok, false);
	assert.match((result as { reason: string }).reason, /^Submitting forms is off/);
	assert.deepEqual(site.writes, []);
});

test('a step that sends a page to another host breaks the recipe', { skip }, async (t) => {
	const { result } = await replay(
		t,
		withSteps({ do: 'open', value: '/offers' }, { do: 'click', target: { role: 'link', name: 'Redirect away' } })
	);

	assert.deepEqual(result, {
		ok: false,
		reason: 'That page is on another host, so it was not opened.',
		loginPage: false,
	});
});

test('a replay that lands on the login page says so', { skip }, async (t) => {
	const { result } = await replay(t, withSteps({ do: 'open', value: '/app' }), { loggedIn: false });

	assert.deepEqual(result, { ok: false, reason: 'Ended on a login page.', loginPage: true });
});

test('heading is skipped in another language', { skip }, async (t) => {
	const recipe: Recipe = { ...offerRecipe, language: 'hr', end: { ...offerRecipe.end, heading: 'nova ponuda' } };
	const { result } = await replay(t, recipe, { language: 'en' });

	assert.deepEqual(result, { ok: true });
});

test('keys and waits replay, and an invalid recipe is not run', { skip }, async (t) => {
	const waited = await replay(
		t,
		withSteps(
			{ do: 'open', value: '/slow' },
			{ do: 'wait', value: 'Ready' },
			{ do: 'wait', ms: 200 },
			{ do: 'press', value: 'Tab' }
		),
		{}
	);

	assert.equal(waited.result.ok, false, 'the end check is for /offers/new, so this one ends elsewhere');
	assert.match((waited.result as { reason: string }).reason, /^Ended on \/slow instead of \/offers\/new\./);

	// A shared recipe is data from someone else: a step that is not valid is never run.
	const { result } = await replay(t, withSteps({ do: 'open', value: '//evil.example.com/x' }));

	assert.deepEqual(result, { ok: false, reason: 'The saved recipe is not valid.', loginPage: false });
});

test('an end on an error page is never reached', { skip }, async (t) => {
	// The test site answers 404, with a page, for /missing.
	const { result } = await replay(t, {
		...offerRecipe,
		steps: [{ do: 'open', value: '/missing' }],
		end: { path: '/missing', status: 200, heading: 'not found' },
	});

	assert.deepEqual(result, { ok: false, reason: 'The page answered 404.', loginPage: false });

	// A shared recipe that records the error page as its end is not valid, so it is not even run.
	const shared = await replay(t, {
		...offerRecipe,
		steps: [{ do: 'open', value: '/missing' }],
		end: { path: '/missing', status: 404, heading: '' },
	});

	assert.deepEqual(shared.result, { ok: false, reason: 'The saved recipe is not valid.', loginPage: false });
});

test('replay never throws for what a page does', async () => {
	let readings = 0;
	// A page whose script moves it on while the end is read: the heading read fails like Playwright's would.
	const page = {
		url: () => `${site.url}offers`,
		goto: async () => null,
		waitForLoadState: async () => undefined,
		evaluate: async (read: unknown) => {
			if (read === probeLoginFields) return { hasPasswordField: false, hasOneTimeCodeField: false };

			readings++;

			throw new Error('Execution context was destroyed, most likely because of a navigation');
		},
	} as unknown as Page;
	const guard = { takeRefusal: () => null, status: () => 200 } as unknown as ReplayOptions['guard'];
	const result = await replayRecipe(page, withSteps({ do: 'open', value: '/offers' }), {
		testAddress: site.url,
		language: null,
		guard,
		allowFormSubmit: false,
	});

	assert.equal(readings, 1);
	assert.deepEqual(result, { ok: false, reason: `Couldn't read the page it ended on.`, loginPage: false });
});

test('replay never types into a secret field that is not on a login page', { skip }, async (t) => {
	// A revealed password: a text box that the browser still fills in as a password.
	const html = `<!doctype html><title>Reveal</title><h1>Reveal</h1>
		<input type="text" autocomplete="current-password" aria-label="Password">`;
	const prepare = (page: Page) =>
		page.route('**/reveal', (route) => route.fulfill({ contentType: 'text/html', body: html }));
	const recipe: Recipe = {
		...offerRecipe,
		steps: [
			{ do: 'open', value: '/reveal' },
			{ do: 'fill', target: { role: 'textbox', name: 'Password' }, value: 'hunter2' },
		],
		end: { path: '/reveal', status: 200, heading: 'reveal' },
	};
	const { result, page } = await replay(t, recipe, { prepare });

	assert.deepEqual(result, {
		ok: false,
		reason: 'That is a password or one-time-code field. The app never types into those.',
		loginPage: false,
	});
	assert.equal(await page.getByRole('textbox', { name: 'Password' }).inputValue(), '');
});

test('with form submit allowed a submit goes through', { skip }, async (t) => {
	const recipe: Recipe = {
		...offerRecipe,
		steps: [
			{ do: 'open', value: '/offers/new' },
			{ do: 'click', target: { role: 'button', name: 'Create offer' } },
		],
		// The form posts to the test site's API, which answers with an empty JSON page.
		end: { path: '/api/offers', status: 200, heading: '' },
	};
	const { result } = await replay(t, recipe, { allowFormSubmit: true });

	assert.deepEqual(result, { ok: true });
	assert.deepEqual(site.writes, ['POST /api/offers']);
});
