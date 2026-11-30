import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Browser, BrowserServer } from 'playwright-core';
import type { Recipe, RecipeStep, Variant } from '../../shared/types.ts';
import { connectBrowser, isBrowserInstalled, launchBrowserServer } from '../browser.ts';
import { loggedInState, startLoginSite } from '../testing/login-site.ts';
import { offerRecipe } from '../testing/recipes.ts';
import { openFlowContext } from './context.ts';
import { replayRecipe } from './replay.ts';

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
	options: { loggedIn?: boolean; allowFormSubmit?: boolean; language?: string | null } = {}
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
