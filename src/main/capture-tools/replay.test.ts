import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Browser, BrowserServer, Page } from 'playwright-core';
import type { Recipe, RecipeStep, Variant } from '../../shared/types.ts';
import { guardSentences } from '../../shared/guard-sentences.ts';
import { connectBrowser, isBrowserInstalled, launchBrowserServer } from '../browser.ts';
import { loggedInState, startLoginSite } from '../testing/login-site.ts';
import { offerRecipe } from '../testing/recipes.ts';
import { startSsoSite } from '../testing/sso-site.ts';
import { openFlowContext } from './context.ts';
import { createCovered } from './covered.ts';
import { handComesFirst, handNeedsYou, playSteps, replayRecipe } from './replay.ts';
import type { PlayOptions, ReplayOptions } from './replay.ts';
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

interface PageOptions {
	loggedIn?: boolean;
	allowFormSubmit?: boolean;
	language?: string | null;
	/** Runs on the page before the replay: to serve a page the test site does not have. */
	prepare?: (page: Page) => Promise<unknown>;
	sessionGone?: () => Promise<boolean>;
	/** A test address other than the login site's, such as the app of `startSsoSite`. */
	testAddress?: string;
}

/** A fresh page (logged in unless told otherwise) with the guards of a flow, and the options a replay of it takes. */
async function openPage(t: TestContext, options: PageOptions) {
	assert.ok(browser);

	site.writes.length = 0;

	const { loggedIn = true, allowFormSubmit = false, language = null, testAddress = site.url } = options;
	const path = loggedIn ? await storageState(t) : null;
	const { context, page, guard, settle } = await openFlowContext(browser, {
		variant: defaultVariant,
		storageStatePath: path,
		guard: { base: testAddress, allowFormSubmit, allowedWritePaths: [] },
	});

	t.after(() => context.close());
	await options.prepare?.(page);

	const replayOptions: ReplayOptions = {
		testAddress,
		language,
		guard,
		allowFormSubmit,
		settle,
		...(options.sessionGone ? { sessionGone: options.sessionGone } : {}),
	};

	return { page, replayOptions };
}

/** A fresh page (logged in unless told otherwise) with the guards of a flow, and a replay of `recipe` on it. */
async function replay(t: TestContext, recipe: Recipe, options: PageOptions = {}) {
	const { page, replayOptions } = await openPage(t, options);
	const result = await replayRecipe(page, recipe, replayOptions);

	return { result, page };
}

/** The same page, and the steps of a recipe played on it with `play` as the extra options. */
async function playOn(t: TestContext, steps: RecipeStep[], play: Omit<PlayOptions, keyof ReplayOptions> = {}) {
	const { page, replayOptions } = await openPage(t, {});
	const result = await playSteps(page, steps, { ...replayOptions, ...play });

	return { result, page, replayOptions };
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
		expired: false,
	});
});

test('a missing element breaks it with its name', { skip }, async (t) => {
	const { result } = await replay(
		t,
		withSteps({ do: 'open', value: '/offers' }, { do: 'click', target: { role: 'button', name: 'Archive all' } })
	);

	assert.deepEqual(result, { ok: false, reason: `Couldn't find "Archive all".`, expired: false });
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
		expired: false,
	});
});

test('a replay that lands on the login page says so', { skip }, async (t) => {
	const { result } = await replay(t, withSteps({ do: 'open', value: '/app' }), { loggedIn: false });

	assert.deepEqual(result, { ok: false, reason: 'Ended on a login page.', expired: false });
});

test("a flow's own login page is a screen a recipe can end on", { skip }, async (t) => {
	const loginRecipe = withSteps({ do: 'open', value: '/login' });
	const { result } = await replay(
		t,
		{ ...loginRecipe, end: { path: '/login', status: 200, heading: 'log in', loginPage: true } },
		{ loggedIn: false }
	);

	assert.deepEqual(result, { ok: true });

	// A recipe that recorded a login page is not reached by one that is not.
	const { result: other } = await replay(t, {
		...withSteps({ do: 'open', value: '/offers' }),
		end: { path: '/offers', status: 200, heading: 'offers', loginPage: true },
	});

	assert.deepEqual(other, { ok: false, reason: 'Ended on a page that is not a login page.', expired: false });
});

test('in a session flow a login page asks the session check once, and it decides', { skip }, async (t) => {
	const passwordRecipe = {
		...withSteps({ do: 'open', value: '/account/password' }),
		end: { path: '/account/password', status: 200, heading: 'change password', loginPage: true },
	};
	let checks = 0;
	const good = await replay(t, passwordRecipe, { sessionGone: async () => (checks++, false) });

	// With a good session, a page with a password field is an in-app page.
	assert.deepEqual(good.result, { ok: true });
	assert.equal(checks, 1);

	const gone = await replay(t, withSteps({ do: 'open', value: '/app' }, { do: 'open', value: '/offers' }), {
		loggedIn: false,
		sessionGone: async () => (checks++, true),
	});

	assert.deepEqual(gone.result, { ok: false, reason: 'The saved login no longer works.', expired: true });
	assert.equal(checks, 2);
	// It stopped at the login page: the next step never ran.
	assert.match(gone.page.url(), /\/login$/);
});

/** A recipe for the app of `startSsoSite`: open /start, click a link, end on `end`. */
const ssoRecipe = (link: string, end: Recipe['end']): Recipe => ({
	...offerRecipe,
	steps: [
		{ do: 'open', value: '/start' },
		{ do: 'click', target: { role: 'link', name: link } },
	],
	end,
});

test('a replay step that lands on another host in a session flow asks the session', { skip }, async (t) => {
	const sso = await startSsoSite();

	t.after(() => sso.close());

	const recipe = ssoRecipe('Dashboard', { path: '/dash', status: 200, heading: 'dashboard' });
	let checks = 0;
	const gone = await replay(t, recipe, { testAddress: sso.url, sessionGone: async () => (checks++, true) });

	assert.deepEqual(gone.result, { ok: false, reason: 'The saved login no longer works.', expired: true });
	assert.equal(checks, 1);

	const good = await replay(t, recipe, { testAddress: sso.url, sessionGone: async () => (checks++, false) });

	assert.deepEqual(good.result, {
		ok: false,
		reason: 'That page is on another host, so it was not opened.',
		expired: false,
	});
	assert.equal(checks, 2);
	// The login page was only loaded, never posted to.
	assert.deepEqual(
		sso.idpRequests.filter((request) => !request.startsWith('GET ')),
		[]
	);
});

test('a redirect off host after the last step fails the replay', { skip }, async (t) => {
	const sso = await startSsoSite();

	t.after(() => sso.close());

	// /late is sent on to the login page 300 ms after it loaded, during the last step's settle (a
	// request of 2 s keeps it going). The guard's way back lands on /late again, which matches the
	// end: only its refusal tells them apart.
	const recipe = ssoRecipe('Late', { path: '/late', status: 200, heading: 'late' });
	const { result, page } = await replay(t, recipe, { testAddress: sso.url });

	assert.deepEqual(result, {
		ok: false,
		reason: 'That page is on another host, so it was not opened.',
		expired: false,
	});
	assert.ok(sso.idpRequests.includes('GET /login'), 'the page did go to the login page');
	assert.match(page.url(), /\/late$/);
});

test('a replay step that opens a pop-up fails with that, and never asks the session', { skip }, async (t) => {
	const sso = await startSsoSite();

	t.after(() => sso.close());

	const recipe: Recipe = {
		...offerRecipe,
		steps: [
			{ do: 'open', value: '/window' },
			{ do: 'click', target: { role: 'button', name: 'New window' } },
		],
		end: { path: '/window', status: 200, heading: 'window' },
	};
	let checks = 0;
	const { result } = await replay(t, recipe, { testAddress: sso.url, sessionGone: async () => (checks++, true) });

	assert.deepEqual(result, { ok: false, reason: guardSentences.popup, expired: false });
	assert.equal(checks, 0);
	assert.deepEqual(sso.idpRequests, []);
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

	assert.deepEqual(result, { ok: false, reason: 'The saved recipe is not valid.', expired: false });
});

test('an end on an error page is never reached', { skip }, async (t) => {
	// The test site answers 404, with a page, for /missing.
	const { result } = await replay(t, {
		...offerRecipe,
		steps: [{ do: 'open', value: '/missing' }],
		end: { path: '/missing', status: 200, heading: 'not found' },
	});

	assert.deepEqual(result, { ok: false, reason: 'The page answered 404.', expired: false });

	// A shared recipe that records the error page as its end is not valid, so it is not even run.
	const shared = await replay(t, {
		...offerRecipe,
		steps: [{ do: 'open', value: '/missing' }],
		end: { path: '/missing', status: 404, heading: '' },
	});

	assert.deepEqual(shared.result, { ok: false, reason: 'The saved recipe is not valid.', expired: false });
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
		settle: async () => undefined,
	});

	assert.equal(readings, 1);
	assert.deepEqual(result, { ok: false, reason: `Couldn't read the page it ended on.`, expired: false });
});

test('replay never types into a secret field that is not on a login page', { skip }, async (t) => {
	// A revealed password: a text box that the browser still fills in as a password. Its tokens are cased, and not a
	// valid list, so the element's own `autocomplete` reads as empty: only the attribute says what it is.
	const html = `<!doctype html><title>Reveal</title><h1>Reveal</h1>
		<input type="text" autocomplete="Username Current-Password" aria-label="Password">`;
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
		expired: false,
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

const handStep: RecipeStep = {
	do: 'hand',
	hand: { reason: 'The page asks for a code.', note: 'Typed the code.', end: { path: '/offers', heading: 'offers' } },
};
const openOffers: RecipeStep = { do: 'open', value: '/offers' };
const newOffer: RecipeStep = { do: 'click', target: { testId: 'new-offer' } };

test('playSteps plays steps and stops at the first that fails, saying which', { skip }, async (t) => {
	const { result, page } = await playOn(t, [
		openOffers,
		{ do: 'click', target: { role: 'button', name: 'Nope' } },
		newOffer,
	]);

	assert.deepEqual(result, { ok: false, at: 1, reason: `Couldn't find "Nope".`, expired: false });
	assert.equal(new URL(page.url()).pathname, '/offers');
});

test('playSteps has no end check: it ends where the steps end', { skip }, async (t) => {
	const { result, page } = await playOn(t, [openOffers, newOffer]);

	assert.deepEqual(result, { ok: true });
	assert.equal(new URL(page.url()).pathname, '/offers/new');
});

test('a hand step without onHand stops the replay', { skip }, async (t) => {
	const { result } = await playOn(t, [openOffers, handStep, newOffer]);

	assert.deepEqual(result, { ok: false, at: 1, reason: handNeedsYou, expired: false });

	const replayed = await replay(t, { ...offerRecipe, steps: [openOffers, handStep, newOffer] });

	assert.deepEqual(replayed.result, { ok: false, reason: handNeedsYou, expired: false });
});

test('onHand is asked at a hand step and the steps after it go on', { skip }, async (t) => {
	const asked: [RecipeStep, number][] = [];
	const { result, page } = await playOn(t, [openOffers, handStep, newOffer], {
		onHand: async (step, index) => {
			asked.push([step, index]);

			return null;
		},
	});

	assert.deepEqual(result, { ok: true });
	assert.deepEqual(asked, [[handStep, 1]]);
	assert.equal(new URL(page.url()).pathname, '/offers/new');
});

test("onHand's sentence ends the replay", { skip }, async (t) => {
	const { result, page } = await playOn(t, [openOffers, handStep, newOffer], {
		onHand: async () => 'Waited 10 minutes for you at: The page asks for a code.',
	});

	assert.deepEqual(result, {
		ok: false,
		at: 1,
		reason: 'Waited 10 minutes for you at: The page asks for a code.',
		expired: false,
	});
	assert.equal(new URL(page.url()).pathname, '/offers');
});

test('an open with a marker is filled from covered, and fails before the step by hand', { skip }, async (t) => {
	const markedOpen: RecipeStep = { do: 'open', value: '/offers/{by-hand}' };
	const before = await playOn(t, [markedOpen], { covered: createCovered() });

	assert.deepEqual(before.result, { ok: false, at: 0, reason: handComesFirst, expired: false });

	// With no covered at all, a marker is not filled either.
	const without = await playOn(t, [markedOpen]);

	assert.deepEqual(without.result, { ok: false, at: 0, reason: handComesFirst, expired: false });

	const covered = createCovered();

	covered.see(`${site.url}offers`);
	covered.learn(`${site.url}offers/42`);

	const { result, page } = await playOn(t, [markedOpen], { covered });

	assert.deepEqual(result, { ok: true });
	assert.equal(new URL(page.url()).pathname, '/offers/42');
});

test('replayRecipe still ends on the end check', { skip }, async (t) => {
	const { result } = await replay(t, { ...offerRecipe, end: { ...offerRecipe.end, heading: 'old heading' } });

	assert.deepEqual(result, { ok: false, reason: 'The heading was "new offer", not "old heading".', expired: false });
});

test('an open that fills to another host is refused and never navigated', { skip }, async (t) => {
	const covered = createCovered();

	covered.see(`${site.url}offers`);
	// The part is `/other.host/x`: `/` and the part make `//other.host/x`.
	covered.learn(`${site.url}offers?next=/other.host/x`);

	const { result, page } = await playOn(t, [{ do: 'open', value: '/{by-hand}' }], { covered });

	assert.deepEqual(result, { ok: false, at: 0, reason: handComesFirst, expired: false });
	assert.equal(page.url(), 'about:blank');
});
