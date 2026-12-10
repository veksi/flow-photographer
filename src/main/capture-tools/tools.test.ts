import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Browser, BrowserServer, Page } from 'playwright-core';
import { handSentences } from '../../shared/by-hand.ts';
import { detectors } from '../../shared/types.ts';
import type { Detector, EndCheck, RecipeStep, Variant } from '../../shared/types.ts';
import { connectBrowser, isBrowserInstalled, launchBrowserServer } from '../browser.ts';
import { guardSentences } from '../../shared/guard-sentences.ts';
import { loggedInState, startLoginSite } from '../testing/login-site.ts';
import type { LoginSite } from '../testing/login-site.ts';
import { startSsoSite } from '../testing/sso-site.ts';
import type { SsoSite } from '../testing/sso-site.ts';
import { maxSteps } from './recipe.ts';
import { capturedOtherPng, capturedPng, readRunOutput, readRunSettings, writeRunSettings } from './run-dir.ts';
import type { RunSettings } from './run-dir.ts';
import { createToolSession, guardRefusals, toolDefinitions, toolNames } from './tools.ts';
import type { ToolSession } from './tools.ts';
import { readWait, requestPause, writeAnswer } from './wait-files.ts';
import type { WaitFile } from './wait-files.ts';

const skip = (await isBrowserInstalled()) ? false : 'Chromium for Playwright is not installed';
const defaultVariant: Variant = { name: 'default', width: 1440, theme: 'light', language: null };
const allDetectors = Object.fromEntries(detectors.map((detector) => [detector, true])) as Record<Detector, boolean>;

const openSentence = 'Use a path on the test address, starting with /.';
const secretSentence = 'That is a password or one-time-code field. The app never types into those.';
const loginSentence = 'This is a login page. The app never logs in: the designer does that themselves.';
const submitSentence =
	'Submitting forms is off for this project. The designer can turn on "Claude may submit forms" per project.';
const budgetSentence =
	'Took too many steps. Return this screen as couldn\'t reach with the reason "Took too many steps", then open() the next one.';
const expirySentence = 'Your login expired. Log in again, then take the rest.';

let site: LoginSite;
let server: BrowserServer | undefined;
let browser: Browser | undefined;
/** The visible browser of the newest session: a second connection to the same server, the designer's. */
let visible: Browser | undefined;
/** How many times the newest session started its visible browser. */
let launches = 0;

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

function runSettings(overrides: Partial<RunSettings> = {}): RunSettings {
	return {
		flow: { id: 'offers', name: 'Offers', start: '/offers', usesSession: false },
		screens: [
			{ id: 'new-offer', name: 'New offer', kind: 'page' },
			{ id: 'offer-42', name: 'Offer 42', kind: 'page' },
		],
		variant: defaultVariant,
		masking: { detectors: { ...allDetectors }, selectors: [] },
		allowFormSubmit: false,
		allowedWritePaths: [],
		stepBudget: 40,
		visible: false,
		handWaitMs: 600_000,
		variants: [defaultVariant],
		recipes: {},
		...overrides,
	};
}

/** A tool session on a temp run folder, closed (and the folder removed) when the test ends. */
async function session(
	t: TestContext,
	overrides: Partial<RunSettings> = {},
	/** `base`: a test address other than a login site's, such as the app of `startSsoSite`. */
	options: {
		checkSession?: () => Promise<boolean>;
		site?: LoginSite;
		base?: string;
		waitChunkMs?: number;
		actionReserveMs?: number;
		/** How long starting the visible browser takes. */
		launchDelay?: number;
	} = {}
): Promise<{ tools: ToolSession; runDir: string; settings: RunSettings; site: LoginSite }> {
	assert.ok(browser && server);

	const designer = await connectBrowser(server.wsEndpoint());

	visible = designer;
	launches = 0;

	const runDir = await mkdtemp(path.join(tmpdir(), 'tools-test-'));
	const settings = runSettings(overrides);
	const target = options.site ?? site;
	let sessionPath: string | null = null;

	await writeRunSettings(runDir, settings);

	if (settings.flow.usesSession) {
		sessionPath = path.join(runDir, 'state.json');
		await writeFile(sessionPath, JSON.stringify(loggedInState()));
	}

	const tools = createToolSession({
		browser,
		endpoint: server.wsEndpoint(),
		base: options.base ?? target.url,
		runDir,
		sessionPath,
		settings,
		launchVisible: async () => {
			launches++;

			if (options.launchDelay) await new Promise((done) => setTimeout(done, options.launchDelay));

			return designer;
		},
		...(options.checkSession ? { checkSession: options.checkSession } : {}),
		...(options.waitChunkMs === undefined ? {} : { waitChunkMs: options.waitChunkMs }),
		...(options.actionReserveMs === undefined ? {} : { actionReserveMs: options.actionReserveMs }),
	});

	target.writes.length = 0;
	t.after(async () => {
		await tools.close();
		await designer.close().catch(() => undefined);
		await rm(runDir, { recursive: true, force: true });
	});

	return { tools, runDir, settings, site: target };
}

/** The ref `look()` gives the first element with this role and name. */
async function refOf(tools: ToolSession, role: string, name: string): Promise<string> {
	const { text } = await tools.call('look', {});
	const line = text.split('\n').find((candidate) => candidate.includes(`] ${role} "${name}"`));

	assert.ok(line, `${role} "${name}" is in:\n${text}`);

	return /^\[(e\d+)\]/.exec(line)?.[1] ?? '';
}

/** The page the newest tool session drives, for tests that change it behind the tools' back. */
function sessionPage(): Page {
	const page = browser?.contexts().at(-1)?.pages()[0];

	assert.ok(page);

	return page;
}

async function ok(tools: ToolSession, name: string, args: Record<string, unknown> = {}) {
	const result = await tools.call(name, args);

	assert.equal(result.isError, false, `${name} ${JSON.stringify(args)}: ${result.text}`);

	return result.text;
}

async function refused(tools: ToolSession, name: string, args: Record<string, unknown> = {}) {
	const result = await tools.call(name, args);

	assert.equal(result.isError, true, `${name} ${JSON.stringify(args)} should be refused: ${result.text}`);

	return result.text;
}

const shownPath = async (tools: ToolSession) => (await ok(tools, 'look')).split('\n')[0];

test('toolDefinitions name the eleven tools, each with an object input schema', () => {
	assert.deepEqual(
		toolDefinitions.map((tool) => tool.name),
		[...toolNames]
	);
	assert.equal(toolDefinitions.length, 11);
	assert.ok(toolNames.includes('hand_over'));
	assert.ok(toolNames.includes('replay'));

	for (const tool of toolDefinitions) {
		assert.ok(tool.description.length > 0);
		assert.equal((tool.inputSchema as { type?: string }).type, 'object');
	}
});

test('an unknown tool is refused', { skip }, async (t) => {
	const { tools } = await session(t);

	assert.equal(await refused(tools, 'shell', {}), 'Unknown tool: shell.');
});

test('open and look', { skip }, async (t) => {
	const { tools } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	const text = await ok(tools, 'look');

	assert.match(text, /link "New offer"/);
	assert.match(text, /^Page: \/offers \(200\)/);
});

test("open refuses anything that isn't a path on the test address", { skip }, async (t) => {
	const { tools } = await session(t);
	const port = new URL(site.url).port;

	await ok(tools, 'open', { path: '/offers' });

	for (const value of [
		`//localhost:${port}/x`,
		`http://localhost:${port}/`,
		'javascript:alert(1)',
		'offers',
		'/\t/x',
	]) {
		assert.equal(await refused(tools, 'open', { path: value }), openSentence, value);
	}

	assert.equal(await refused(tools, 'open', {}), openSentence);
	assert.equal(await shownPath(tools), 'Page: /offers (200)');
});

test('click to another host is refused', { skip }, async (t) => {
	const { tools } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	const text = await refused(tools, 'click', { ref: await refOf(tools, 'link', 'Away') });

	assert.match(text, /another host/);
	assert.ok(sessionPage().url().startsWith(site.url));
	assert.equal(await shownPath(tools), 'Page: /offers (200)');
});

test('a redirect to another host is refused, and the page is back before the next call', { skip }, async (t) => {
	const { tools } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	const text = await refused(tools, 'click', { ref: await refOf(tools, 'link', 'Redirect away') });

	assert.match(text, /another host/);
	// Straight away, with no wait of the test's own: the tool waited for the guard to come back.
	assert.ok(sessionPage().url().startsWith(site.url), sessionPage().url());
	assert.equal(await shownPath(tools), 'Page: /offers (200)');
});

test('a slow way back from another host is waited for, longer than a page gets to settle', { skip }, async (t) => {
	const { tools } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	const ref = await refOf(tools, 'link', 'Redirect away');
	let loads = 0;

	// The guard's way back: its goBack() gives up after 5 s, then it opens the page again, slowly too.
	await sessionPage().route(`${site.url}offers`, async (route) => {
		loads++;
		await new Promise((done) => setTimeout(done, loads === 1 ? 6000 : 2500));
		await route.fallback().catch(() => undefined);
	});

	assert.match(await refused(tools, 'click', { ref }), /another host/);
	assert.ok(sessionPage().url().startsWith(site.url), sessionPage().url());
});

test('no typing into secrets, no clicks on a login page', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/login' });

	const password = await refOf(tools, 'textbox', 'Password');

	assert.equal(await refused(tools, 'fill', { ref: password, text: 'made-up-secret' }), secretSentence);
	assert.equal(await refused(tools, 'click', { ref: await refOf(tools, 'button', 'Log in') }), loginSentence);
	await ok(tools, 'fill', { ref: await refOf(tools, 'textbox', 'User'), text: 'someone' });
	assert.equal(await refused(tools, 'press', { key: 'Enter' }), loginSentence);
	await tools.close();

	const output = await readRunOutput(runDir);

	assert.ok(!JSON.stringify(output.log).includes('made-up-secret'), "a secret field's text is never logged");
	assert.ok(output.log.some((line) => line.tool === 'fill' && line.detail.includes('someone')));
});

test('fill into the tel code field is refused, and the value is never logged', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/offers' });
	await sessionPage().evaluate(() => {
		document.body.innerHTML =
			'<form><input type="tel" maxlength="6" name="otp" aria-label="Sign-in code"><input type="text" aria-label="Nickname"></form>';
	});
	assert.equal(
		await refused(tools, 'fill', { ref: await refOf(tools, 'textbox', 'Sign-in code'), text: '482913' }),
		secretSentence
	);
	await tools.close();
	assert.ok(!JSON.stringify(await readRunOutput(runDir)).includes('482913'), "a code field's text is never logged");
});

test('submits are refused and writes blocked while forms are off', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/offers/new' });
	assert.equal(await refused(tools, 'click', { ref: await refOf(tools, 'button', 'Create offer') }), submitSentence);
	await ok(tools, 'fill', { ref: await refOf(tools, 'textbox', 'Company name'), text: 'Test Company' });
	assert.equal(await refused(tools, 'press', { key: 'Enter' }), submitSentence);

	await ok(tools, 'open', { path: '/offers' });
	await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Save draft') });
	await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Search') });
	await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Beacon') });
	await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Archive') });
	// A GraphQL query only reads, so it goes through.
	await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Load') });
	await tools.close();

	assert.deepEqual(site.writes, ['POST /graphql']);
	assert.deepEqual((await readRunOutput(runDir)).blocked, [
		{ method: 'POST', path: '/api/offers', count: 1 },
		{ method: 'POST', path: '/api/search', count: 1 },
		{ method: 'POST', path: '/api/track', count: 1 },
		{ method: 'POST', path: '/graphql', count: 1 },
	]);
});

test('a download is never saved', { skip }, async (t) => {
	const { tools } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	const downloads: Promise<string | null>[] = [];

	sessionPage().on('download', (download) => downloads.push(download.failure()));
	await ok(tools, 'click', { ref: await refOf(tools, 'link', 'Download') });

	assert.equal(downloads.length, 1, 'the browser saw the download');
	assert.ok(await downloads[0], 'and cancelled it');

	assert.equal(await shownPath(tools), 'Page: /offers (200)');
});

test('allowed write paths let those writes through', { skip }, async (t) => {
	const { tools, runDir } = await session(t, { allowedWritePaths: ['/api/search'] });

	await ok(tools, 'open', { path: '/offers' });
	await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Search') });
	await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Save draft') });
	await tools.close();

	assert.deepEqual(site.writes, ['POST /api/search']);
	assert.deepEqual((await readRunOutput(runDir)).blocked, [{ method: 'POST', path: '/api/offers', count: 1 }]);
});

test('with forms allowed, a submit goes through and nothing is blocked', { skip }, async (t) => {
	const { tools, runDir } = await session(t, { allowFormSubmit: true });

	await ok(tools, 'open', { path: '/offers/new' });
	await ok(tools, 'fill', { ref: await refOf(tools, 'textbox', 'Company name'), text: 'Test Company' });
	await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Create offer') });
	await tools.close();

	assert.deepEqual(site.writes, ['POST /api/offers']);
	assert.deepEqual((await readRunOutput(runDir)).blocked, []);
});

test('dialogs come back to Claude', { skip }, async (t) => {
	const { tools } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	const text = await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Alert') });

	assert.ok(text.includes('A dialog said: "Saved". It was dismissed.'), text);
});

test('a click that opens a pop-up is refused and not recorded, and the pop-up is closed', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/offers' });
	assert.equal(await refused(tools, 'click', { ref: await refOf(tools, 'button', 'Popup') }), guardSentences.popup);

	const context = sessionPage().context();

	// The guard closes the pop-up; the tool's own page stays.
	for (let tries = 0; context.pages().length > 1 && tries < 50; tries++)
		await new Promise((done) => setTimeout(done, 100));

	assert.equal(context.pages().length, 1);
	assert.equal(await shownPath(tools), 'Page: /offers (200)');
	await ok(tools, 'capture', { screenId: 'new-offer' });

	const [captured] = (await readRunOutput(runDir)).captured;

	assert.deepEqual(captured?.recipe.steps, [{ do: 'open', value: '/offers' }]);
});

test('a file picker is refused from the outline, before the element is looked for', { skip }, async (t) => {
	const { tools } = await session(t);
	const fileSentence = 'File pickers are never opened.';

	await ok(tools, 'open', { path: '/offers' });

	const ref = await refOf(tools, 'file', 'Attachment');

	assert.equal(await refused(tools, 'click', { ref }), fileSentence);

	// Gone from the page: still refused for being a file picker, not "no element".
	await sessionPage().evaluate(() => document.querySelector('input[type=file]')?.remove());
	assert.equal(await refused(tools, 'click', { ref }), fileSentence);
});

test('an unknown or stale ref is refused', { skip }, async (t) => {
	const { tools } = await session(t);
	const sentence = 'No element e99 on this page. Call look() again.';

	await ok(tools, 'open', { path: '/offers/new' });
	await tools.call('look', {});
	assert.equal(await refused(tools, 'click', { ref: 'e99' }), sentence);
	assert.equal(await refused(tools, 'fill', { ref: 'e99', text: 'x' }), sentence);
	assert.equal(await refused(tools, 'choose', { ref: 'e99', option: 'x' }), sentence);

	const company = await refOf(tools, 'textbox', 'Company name');

	await ok(tools, 'open', { path: '/offers/42' });
	assert.equal(
		await refused(tools, 'fill', { ref: company, text: 'x' }),
		`No element ${company} on this page. Call look() again.`
	);
	assert.match(await refused(tools, 'click', { ref: 'button' }), /ref from look\(\)/);
});

test('press takes only Enter, Escape, Tab and the arrows', { skip }, async (t) => {
	const { tools } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	for (const key of ['a', 'Control+a', 'Meta+v', 'Delete', '']) {
		assert.equal(await refused(tools, 'press', { key }), 'Press only Enter, Escape, Tab or an arrow key.', key);
	}

	await ok(tools, 'press', { key: 'Escape' });
	await ok(tools, 'press', { key: 'ArrowDown' });
});

test('wait for text, and a pause of at most 5 seconds', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/slow' });
	await ok(tools, 'wait', { text: 'Ready' });

	const start = Date.now();

	await ok(tools, 'wait', { ms: 9000 });

	const waited = Date.now() - start;

	assert.ok(waited >= 4900 && waited < 8000, `waited ${waited} ms`);
	assert.match(await refused(tools, 'wait', {}), /text|ms/);
	await ok(tools, 'open', { path: '/offers/42' });
	await ok(tools, 'capture', { screenId: 'offer-42' });

	const [captured] = (await readRunOutput(runDir)).captured;

	assert.deepEqual(captured?.recipe.steps, [
		{ do: 'open', value: '/slow' },
		{ do: 'wait', value: 'Ready' },
		{ do: 'wait', ms: 5000 },
		{ do: 'open', value: '/offers/42' },
	]);
});

test('choose picks an option and is recorded by its label', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/offers/new' });

	const country = await refOf(tools, 'combobox', 'Country');

	assert.match(await refused(tools, 'choose', { ref: country, option: 'Atlantis' }), /no option "Atlantis"/);
	await ok(tools, 'choose', { ref: country, option: 'Slovenia' });
	assert.match(await ok(tools, 'look'), /combobox "Country" value="Slovenia"/);
	await ok(tools, 'capture', { screenId: 'new-offer' });

	const [captured] = (await readRunOutput(runDir)).captured;

	assert.deepEqual(captured?.recipe.steps, [
		{ do: 'open', value: '/offers/new' },
		{ do: 'choose', target: { role: 'combobox', name: 'Country' }, value: 'Slovenia' },
	]);
});

test("capture writes a PNG and a recipe from the flow's start", { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/offers' });
	await ok(tools, 'click', { ref: await refOf(tools, 'link', 'New offer') });
	await ok(tools, 'fill', { ref: await refOf(tools, 'textbox', 'Company name'), text: 'Test Company' });
	assert.equal(await refused(tools, 'click', { ref: await refOf(tools, 'button', 'Create offer') }), submitSentence);
	assert.equal(await ok(tools, 'capture', { screenId: 'new-offer' }), 'Took the screenshot of "new-offer".');

	const output = await readRunOutput(runDir);

	assert.equal(output.captured.length, 1);

	const [captured] = output.captured;

	assert.ok(captured);
	assert.equal(captured.screenId, 'new-offer');
	assert.equal(captured.index, 0);
	assert.deepEqual(captured.recipe.steps, [
		{ do: 'open', value: '/offers' },
		{ do: 'click', target: { testId: 'new-offer' } },
		{ do: 'fill', target: { role: 'textbox', name: 'Company name' }, value: 'Test Company' },
	]);
	assert.deepEqual(captured.recipe.end, { path: '/offers/new', status: 200, heading: 'new offer', loginPage: false });
	assert.equal(captured.recipe.language, null);
	assert.equal(captured.recipe.broken, null);

	const png = await readFile(capturedPng(runDir, 0));

	assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	assert.ok(output.log.some((line) => line.tool === 'click' && line.refused === submitSentence));
	assert.equal(output.expired, false);
});

test("a second capture's recipe starts at the flow's start too", { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/offers' });
	await ok(tools, 'click', { ref: await refOf(tools, 'link', 'New offer') });
	await ok(tools, 'fill', { ref: await refOf(tools, 'textbox', 'Company name'), text: 'Test Company' });
	await ok(tools, 'capture', { screenId: 'new-offer' });
	await ok(tools, 'back');
	await ok(tools, 'click', { ref: await refOf(tools, 'link', 'Offer 42') });
	await ok(tools, 'capture', { screenId: 'offer-42' });

	const output = await readRunOutput(runDir);
	const second = output.captured.find((captured) => captured.screenId === 'offer-42');

	assert.ok(second);
	assert.equal(second.index, 1);
	assert.deepEqual(second.recipe.steps, [
		{ do: 'open', value: '/offers' },
		{ do: 'click', target: { testId: 'new-offer' } },
		{ do: 'fill', target: { role: 'textbox', name: 'Company name' }, value: 'Test Company' },
		{ do: 'open', value: '/offers' },
		{ do: 'click', target: { role: 'link', name: 'Offer 42' } },
	]);
	assert.deepEqual(second.recipe.end, { path: '/offers/*', status: 200, heading: 'offer #', loginPage: false });

	// Each log line says which capture came before it, so a run can tell which screen it was for.
	const afterCaptures = output.log.map((line) => `${line.tool}:${line.afterCapture}`);

	assert.deepEqual(afterCaptures.slice(-4), [
		'back:new-offer',
		'look:new-offer',
		'click:new-offer',
		'capture:new-offer',
	]);
	assert.ok(afterCaptures.includes('capture:null'));
});

test('back keeps only what Claude typed, never the query or hash the app put in the address', { skip }, async (t) => {
	const { tools, runDir } = await session(t);
	const goToOffer42 = async () => ok(tools, 'click', { ref: await refOf(tools, 'link', 'Offer 42') });
	/** The app rewrites its own address, as a login callback or a search would. */
	const rewrite = (address: string) => sessionPage().evaluate((url) => history.replaceState(null, '', url), address);

	// Claude typed this address itself, so going back to it keeps it whole.
	await ok(tools, 'open', { path: '/offers?who=x' });
	await goToOffer42();
	await ok(tools, 'back');

	await rewrite('/offers?token=abc123#access_token=secret456');
	await goToOffer42();
	await ok(tools, 'back');

	await rewrite('/offers?token=abc123#/list?code=789');
	await goToOffer42();
	await ok(tools, 'back');
	assert.match(sessionPage().url(), /token=abc123#\/list\?code=789$/);
	await ok(tools, 'capture', { screenId: 'offer-42' });

	const [captured] = (await readRunOutput(runDir)).captured;

	assert.deepEqual(
		captured?.recipe.steps.filter((step) => step.do === 'open'),
		[
			{ do: 'open', value: '/offers?who=x' },
			{ do: 'open', value: '/offers?who=x' },
			{ do: 'open', value: '/offers' },
			{ do: 'open', value: '/offers#/list' },
		]
	);

	const saved = JSON.stringify(captured);

	for (const secret of ['token', 'abc123', 'access_token', 'secret456', 'code', '789']) {
		assert.ok(!saved.includes(secret), `${secret} is not in the recipe`);
	}
});

test('capture refuses unknown screens and error pages', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	assert.match(await refused(tools, 'capture', { screenId: 'new-offer' }), /open\(\)/);
	await ok(tools, 'open', { path: '/offers' });
	assert.equal(await refused(tools, 'capture', { screenId: 'x' }), '"x" is not one of the screens to take.');
	await ok(tools, 'open', { path: '/down' });
	assert.equal(
		await refused(tools, 'capture', { screenId: 'new-offer' }),
		"This page answered with an error (503), so it isn't the screen."
	);
	assert.deepEqual((await readRunOutput(runDir)).captured, []);
});

test("in a flow without the session, the flow's own login page is a screen", { skip }, async (t) => {
	let checks = 0;
	const { tools, runDir } = await session(t, {}, { checkSession: async () => (checks++, false) });

	await ok(tools, 'open', { path: '/login' });
	await ok(tools, 'capture', { screenId: 'new-offer' });

	const [captured] = (await readRunOutput(runDir)).captured;

	assert.deepEqual(captured?.recipe.end, { path: '/login', status: 200, heading: 'log in', loginPage: true });
	assert.equal(checks, 0);
	// Still never typed into or submitted.
	assert.equal(
		await refused(tools, 'fill', { ref: await refOf(tools, 'textbox', 'Password'), text: 'made-up-secret' }),
		secretSentence
	);
	assert.equal(await refused(tools, 'click', { ref: await refOf(tools, 'button', 'Log in') }), loginSentence);
});

test(
	'capture reports what each masking rule covered, including rules that matched nothing or are not valid',
	{ skip },
	async (t) => {
		const { tools, runDir } = await session(t, {
			masking: { detectors: { ...allDetectors }, selectors: ['.client-name', '.missing', '.a['] },
		});

		await ok(tools, 'open', { path: '/people' });
		await ok(tools, 'capture', { screenId: 'new-offer' });

		const [captured] = (await readRunOutput(runDir)).captured;

		assert.ok(captured);
		assert.equal(captured.report.selectors['.client-name'], 1);
		assert.equal(captured.report.selectors['.missing'], 0);
		assert.deepEqual(captured.report.invalid, ['.a[']);
		assert.ok(captured.report.counts.email > 0);
		// The page is put back for the next step.
		assert.match(await ok(tools, 'look'), /textbox "Contact" value="•+"/);
		assert.equal(await sessionPage().getByRole('textbox', { name: 'Contact' }).inputValue(), 'jane.doe@example.com');
	}
);

test('capture waits for the page to settle before the screenshot', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	const page = sessionPage();

	// Data that arrives late: without settling, the email is not on the page when it is masked.
	await page.route('**/late-data', async (route) => {
		await new Promise((done) => setTimeout(done, 1500));
		await route.fulfill({ body: 'late jane.doe@example.com', contentType: 'text/plain' });
	});
	await page.evaluate(() => {
		void fetch('/late-data')
			.then((response) => response.text())
			.then((text) => {
				const line = document.createElement('p');

				line.textContent = text;
				document.body.append(line);
			});
	});
	await ok(tools, 'capture', { screenId: 'new-offer' });

	const [captured] = (await readRunOutput(runDir)).captured;

	assert.equal(captured?.report.counts.email, 1);
});

test('capture refuses a recipe longer than a recipe may be', { skip, timeout: 300_000 }, async (t) => {
	const { tools, runDir } = await session(t, { stepBudget: maxSteps + 10 });

	await ok(tools, 'open', { path: '/offers/42' });

	for (let step = 0; step < maxSteps; step++) await ok(tools, 'wait', { ms: 0 });

	assert.match(await refused(tools, 'capture', { screenId: 'offer-42' }), /Took too many steps/);
	assert.deepEqual((await readRunOutput(runDir)).captured, []);
});

test('the step budget', { skip }, async (t) => {
	const { tools } = await session(t, { stepBudget: 3 });

	await ok(tools, 'open', { path: '/offers' });
	await ok(tools, 'look');
	await ok(tools, 'click', { ref: await refOf(tools, 'link', 'Offer 42') });
	await ok(tools, 'back');
	await ok(tools, 'look');
	assert.equal(await refused(tools, 'press', { key: 'Escape' }), budgetSentence);
	assert.equal(await refused(tools, 'wait', { ms: 0 }), budgetSentence);
	await ok(tools, 'look');

	// An open starts a new count, of which it is the first.
	await ok(tools, 'open', { path: '/offers' });
	await ok(tools, 'look');
	await ok(tools, 'press', { key: 'Escape' });
	await ok(tools, 'wait', { ms: 0 });
	assert.equal(await refused(tools, 'press', { key: 'Escape' }), budgetSentence);

	// A capture also starts a new count.
	await ok(tools, 'open', { path: '/offers' });
	await ok(tools, 'capture', { screenId: 'offer-42' });
	await ok(tools, 'wait', { ms: 0 });
	await ok(tools, 'wait', { ms: 0 });
	await ok(tools, 'wait', { ms: 0 });
	assert.equal(await refused(tools, 'wait', { ms: 0 }), budgetSentence);
});

/** A site of its own: "Log out now" ends the session there for good. */
async function ownSite(t: TestContext): Promise<LoginSite> {
	const own = await startLoginSite();

	t.after(() => own.close());

	return own;
}

const sessionFlow = { flow: { id: 'app', name: 'App', start: '/app', usesSession: true } };

test('a real expiry stops the flow', { skip }, async (t) => {
	const { tools, runDir } = await session(t, sessionFlow, {
		checkSession: async () => false,
		site: await ownSite(t),
	});

	await ok(tools, 'open', { path: '/app' });
	assert.equal(await refused(tools, 'click', { ref: await refOf(tools, 'link', 'Log out now') }), expirySentence);
	assert.equal((await readRunOutput(runDir)).expired, true);
	assert.equal(await refused(tools, 'look'), expirySentence);
	assert.equal(await refused(tools, 'open', { path: '/offers' }), expirySentence);
});

test('the default session check opens its own connection to the browser', { skip }, async (t) => {
	const { tools, runDir } = await session(t, sessionFlow, { site: await ownSite(t) });

	await ok(tools, 'open', { path: '/app' });

	const page = sessionPage();

	assert.equal(await refused(tools, 'click', { ref: await refOf(tools, 'link', 'Log out now') }), expirySentence);
	assert.equal((await readRunOutput(runDir)).expired, true);
	// The check's own connection closed without touching the tools' browser.
	assert.ok(browser?.isConnected());
	assert.equal(page.isClosed(), false);
});

test(
	'an open redirected to the login page is a possible expiry, and the session check decides',
	{ skip },
	async (t) => {
		const own = await ownSite(t);

		// The session ended on the server before the run: the flow's first open is sent to the login page.
		await fetch(`${own.url}logout-now`, { headers: { cookie: 'sid=test' }, redirect: 'manual' });

		let checks = 0;
		const { tools, runDir } = await session(t, sessionFlow, {
			checkSession: async () => {
				checks++;

				return false;
			},
			site: own,
		});

		assert.equal(await refused(tools, 'open', { path: '/app' }), expirySentence);
		assert.equal(checks, 1);
		assert.equal((await readRunOutput(runDir)).expired, true);
		assert.equal(await refused(tools, 'look'), expirySentence);
	}
);

test('an open of the login page itself is not an expiry', { skip }, async (t) => {
	let checks = 0;
	const { tools, runDir } = await session(t, sessionFlow, {
		checkSession: async () => (checks++, false),
		site: await ownSite(t),
	});

	await ok(tools, 'open', { path: '/app' });
	await ok(tools, 'open', { path: '/login' });
	assert.equal(checks, 0);
	assert.equal((await readRunOutput(runDir)).expired, false);
});

test(
	'a login page with a good session is an in-app page: the step counts and it can be captured',
	{ skip },
	async (t) => {
		let checks = 0;
		const { tools, runDir } = await session(t, sessionFlow, {
			checkSession: async () => {
				checks++;

				return true;
			},
			site: await ownSite(t),
		});

		await ok(tools, 'open', { path: '/app' });
		await ok(tools, 'click', { ref: await refOf(tools, 'link', 'Log out now') });
		assert.equal(checks, 1);
		assert.equal((await readRunOutput(runDir)).expired, false);
		await ok(tools, 'capture', { screenId: 'offer-42' });
		assert.equal(checks, 2);

		const [captured] = (await readRunOutput(runDir)).captured;

		assert.deepEqual(captured?.recipe.steps, [
			{ do: 'open', value: '/app' },
			{ do: 'click', target: { role: 'link', name: 'Log out now' } },
		]);
		assert.equal(captured?.recipe.end.loginPage, true);
	}
);

test(
	'a page with a password field is captured with a good session, and ends as expired once it is gone',
	{ skip },
	async (t) => {
		const own = await ownSite(t);
		// The real check: a probe of the test address with the saved session.
		const { tools, runDir } = await session(t, sessionFlow, { site: own });

		await ok(tools, 'open', { path: '/account/password' });
		await ok(tools, 'capture', { screenId: 'new-offer' });
		assert.equal((await readRunOutput(runDir)).captured[0]?.recipe.end.loginPage, true);

		await fetch(`${own.url}logout-now`, { headers: { cookie: 'sid=test' }, redirect: 'manual' });
		await ok(tools, 'open', { path: '/offers' });
		assert.equal(await refused(tools, 'open', { path: '/account/password' }), expirySentence);
		assert.equal((await readRunOutput(runDir)).expired, true);
	}
);

test('capture of a login page in a session flow whose session is gone ends as expired', { skip }, async (t) => {
	const { tools, runDir } = await session(t, sessionFlow, { checkSession: async () => false, site: await ownSite(t) });

	await ok(tools, 'open', { path: '/login' });
	assert.equal(await refused(tools, 'capture', { screenId: 'new-offer' }), expirySentence);
	assert.equal((await readRunOutput(runDir)).expired, true);
	assert.deepEqual((await readRunOutput(runDir)).captured, []);
});

test('opening a page that has a password field is not an expiry', { skip }, async (t) => {
	let checks = 0;
	const { tools, runDir } = await session(t, sessionFlow, {
		checkSession: async () => {
			checks++;

			return false;
		},
		site: await ownSite(t),
	});

	await ok(tools, 'open', { path: '/app' });
	await ok(tools, 'open', { path: '/account/password' });
	assert.equal(checks, 0);
	assert.equal((await readRunOutput(runDir)).expired, false);
});

/** An app whose login is on another host, closed when the test ends. */
async function ssoSite(t: TestContext): Promise<SsoSite> {
	const sso = await startSsoSite();

	t.after(() => sso.close());

	return sso;
}

const ssoFlow = { flow: { id: 'dash', name: 'Dashboard', start: '/start', usesSession: true } };

test('a click that lands on a login on another host ends a session flow as expired', { skip }, async (t) => {
	const sso = await ssoSite(t);
	let checks = 0;
	const { tools, runDir } = await session(t, ssoFlow, {
		checkSession: async () => (checks++, false),
		base: sso.url,
	});

	await ok(tools, 'open', { path: '/start' });

	// The app's session is gone: /dash sends the page to the identity provider's login.
	const result = await tools.call('click', { ref: await refOf(tools, 'link', 'Dashboard') });

	assert.deepEqual(result, { text: guardSentences.expired, isError: true });
	assert.equal(checks, 1);
	assert.equal((await readRunOutput(runDir)).expired, true);
	assert.equal(await refused(tools, 'look'), guardSentences.expired);
	assert.equal(checks, 1);
	// The login page was only loaded, never posted to.
	assert.ok(sso.idpRequests.length > 0);
	assert.deepEqual(
		sso.idpRequests.filter((request) => !request.startsWith('GET ')),
		[]
	);
});

test('the same landing with a good session is only an off-host refusal', { skip }, async (t) => {
	const sso = await ssoSite(t);
	let checks = 0;
	const { tools, runDir } = await session(t, ssoFlow, {
		checkSession: async () => (checks++, true),
		base: sso.url,
	});

	await ok(tools, 'open', { path: '/start' });

	const result = await tools.call('click', { ref: await refOf(tools, 'link', 'Dashboard') });

	assert.equal(result.isError, true);
	assert.match(result.text, /another host/);
	assert.equal(checks, 1);
	assert.equal((await readRunOutput(runDir)).expired, false);
	assert.equal(await shownPath(tools), 'Page: /start (200)');
	assert.deepEqual(
		sso.idpRequests.filter((request) => !request.startsWith('GET ')),
		[]
	);
});

test('an off-host landing in a flow without the session never asks the session', { skip }, async (t) => {
	const sso = await ssoSite(t);
	let checks = 0;
	const { tools } = await session(
		t,
		{ flow: { ...ssoFlow.flow, usesSession: false } },
		{ checkSession: async () => (checks++, false), base: sso.url }
	);

	await ok(tools, 'open', { path: '/start' });
	assert.match(await refused(tools, 'click', { ref: await refOf(tools, 'link', 'Dashboard') }), /another host/);
	assert.equal(checks, 0);
});

/** Sends the page to the identity provider in 300 ms, while a request of 2 s keeps the page's settle going. */
const awaySoon = () =>
	sessionPage().evaluate(() => {
		void fetch('/hold');
		setTimeout(() => location.assign('/dash'), 300);
	});

test('a capture whose page goes to another host while it settles is refused', { skip }, async (t) => {
	const sso = await ssoSite(t);
	let checks = 0;
	const { tools, runDir } = await session(t, ssoFlow, { checkSession: async () => (checks++, true), base: sso.url });

	await ok(tools, 'open', { path: '/start' });
	await awaySoon();
	assert.match(await refused(tools, 'capture', { screenId: 'new-offer' }), /another host/);
	assert.ok(sso.idpRequests.includes('GET /login'), 'the page did go to the other host');
	assert.equal(checks, 1);
	assert.deepEqual((await readRunOutput(runDir)).captured, []);
	assert.equal((await readRunOutput(runDir)).expired, false);
});

test('in a session flow, that capture ends as expired once the session is gone', { skip }, async (t) => {
	const sso = await ssoSite(t);
	let checks = 0;
	const { tools, runDir } = await session(t, ssoFlow, { checkSession: async () => (checks++, false), base: sso.url });

	await ok(tools, 'open', { path: '/start' });
	await awaySoon();
	assert.equal(await refused(tools, 'capture', { screenId: 'new-offer' }), guardSentences.expired);
	assert.equal(checks, 1);
	assert.deepEqual((await readRunOutput(runDir)).captured, []);
	assert.equal((await readRunOutput(runDir)).expired, true);
	assert.deepEqual(
		sso.idpRequests.filter((request) => !request.startsWith('GET ')),
		[]
	);
});

/**
 * Sends the page to /always in 300 ms, while a request of 2 s keeps the page's settle going. /always
 * goes to the identity provider on every load, so the guard's way back lands there again, and the
 * guard leaves the page on about:blank.
 */
const awayEveryLoad = () =>
	sessionPage().evaluate(() => {
		void fetch('/hold');
		setTimeout(() => location.assign('/always'), 300);
	});

test('a capture after the guard gave up on the page asks the session in a session flow', { skip }, async (t) => {
	const sso = await ssoSite(t);
	let checks = 0;
	const { tools, runDir } = await session(t, ssoFlow, { checkSession: async () => (checks++, false), base: sso.url });

	await ok(tools, 'open', { path: '/start' });
	await awayEveryLoad();
	assert.equal(await refused(tools, 'capture', { screenId: 'new-offer' }), guardSentences.expired);
	assert.equal(sessionPage().url(), 'about:blank', 'the guard gave up on the page');
	assert.equal(checks, 1);
	assert.deepEqual((await readRunOutput(runDir)).captured, []);
	assert.equal((await readRunOutput(runDir)).expired, true);
	assert.deepEqual(
		sso.idpRequests.filter((request) => !request.startsWith('GET ')),
		[]
	);
});

test('with a good session, that capture is an off-host refusal', { skip }, async (t) => {
	const sso = await ssoSite(t);
	let checks = 0;
	const { tools, runDir } = await session(t, ssoFlow, { checkSession: async () => (checks++, true), base: sso.url });

	await ok(tools, 'open', { path: '/start' });
	await awayEveryLoad();
	assert.equal(await refused(tools, 'capture', { screenId: 'new-offer' }), guardSentences.offHost);

	// The guard sends the page to about:blank without anyone waiting for it.
	for (let tries = 0; sessionPage().url() !== 'about:blank' && tries < 60; tries++)
		await new Promise((done) => setTimeout(done, 50));

	assert.equal(sessionPage().url(), 'about:blank', 'the guard gave up on the page');
	assert.equal(checks, 1);
	assert.deepEqual((await readRunOutput(runDir)).captured, []);
	assert.equal((await readRunOutput(runDir)).expired, false);
});

test('a look after the guard gave up on the page says why', { skip }, async (t) => {
	const sso = await ssoSite(t);
	let checks = 0;
	const { tools } = await session(t, ssoFlow, { checkSession: async () => (checks++, false), base: sso.url });

	await ok(tools, 'open', { path: '/start' });
	await sessionPage().evaluate(() => location.assign('/always'));

	// Two landings on the provider: the guard brings the page back once, then leaves it on about:blank.
	for (let tries = 0; sso.idpRequests.length < 2 && tries < 60; tries++)
		await new Promise((done) => setTimeout(done, 50));
	for (let tries = 0; sessionPage().url() !== 'about:blank' && tries < 60; tries++)
		await new Promise((done) => setTimeout(done, 50));

	assert.equal(await refused(tools, 'look'), guardSentences.offHost);
	assert.equal(checks, 0);
});

test('a capture whose page opens a pop-up while it settles is refused, with no session check', { skip }, async (t) => {
	const sso = await ssoSite(t);
	let checks = 0;
	const { tools, runDir } = await session(t, ssoFlow, { checkSession: async () => (checks++, false), base: sso.url });

	await ok(tools, 'open', { path: '/start' });
	// A request of 2 s keeps the settle going while the pop-up opens.
	await sessionPage().evaluate(() => {
		void fetch('/hold');
		setTimeout(() => window.open('/start'), 300);
	});
	assert.equal(await refused(tools, 'capture', { screenId: 'new-offer' }), guardSentences.popup);
	assert.equal(checks, 0);
	assert.deepEqual((await readRunOutput(runDir)).captured, []);
	assert.equal((await readRunOutput(runDir)).expired, false);
});

test('a login page in a flow without the session is not an expiry', { skip }, async (t) => {
	let checks = 0;
	const { tools } = await session(t, {}, { checkSession: async () => (checks++, false) });

	await ok(tools, 'open', { path: '/app' });
	assert.match(await shownPath(tools), /^Page: \/login/);
	assert.equal(checks, 0);
});

test('look covers personal data', { skip }, async (t) => {
	const { tools } = await session(t);

	await ok(tools, 'open', { path: '/people' });

	const text = await ok(tools, 'look');

	assert.ok(!text.includes('example.com'), text);
	assert.ok(!text.includes('test-secret-1'), text);
	assert.ok(!text.includes('4111 1111 1111 1111'), text);
	assert.match(text, /\(password or code field\)/);
});

test("look uses the project's detectors and never shows the query", { skip }, async (t) => {
	const { tools } = await session(t, {
		masking: { detectors: { ...allDetectors, email: false }, selectors: [] },
	});

	await ok(tools, 'open', { path: '/people?who=jane.doe@example.com&card=4111111111111111' });

	const text = await ok(tools, 'look');

	assert.equal(text.split('\n')[0], 'Page: /people (200)');
	// Emails are off for this project, so they show; passwords never do.
	assert.match(text, /jane\.doe@example\.com/);
	assert.ok(!text.includes('test-secret-1'));
});

test('what the tools say is covered too', { skip }, async (t) => {
	const { tools } = await session(t);

	await ok(tools, 'open', { path: '/offers' });
	await sessionPage().evaluate(() => {
		const button = document.createElement('button');

		button.textContent = 'Mail jane.doe@example.com';
		button.onclick = () => alert('Sent to jane.doe@example.com');
		document.body.append(button);
	});

	const look = await ok(tools, 'look');
	const ref = /\[(e\d+)\] button "Mail [^"]*"/.exec(look)?.[1];

	assert.ok(ref, look);

	const text = await ok(tools, 'click', { ref });

	assert.match(text, /A dialog said/);
	assert.ok(!text.includes('example.com'), text);
});

test('run settings are checked when read', { skip }, async (t) => {
	const runDir = await mkdtemp(path.join(tmpdir(), 'tools-test-'));

	t.after(() => rm(runDir, { recursive: true, force: true }));

	const settings = runSettings();

	await writeRunSettings(runDir, settings);
	assert.deepEqual(await readRunSettings(runDir), settings);

	for (const broken of [
		{ ...settings, allowFormSubmit: 'false' },
		{ ...settings, allowedWritePaths: '/api' },
		{ ...settings, stepBudget: 0 },
		{ ...settings, screens: [{ id: 'a', name: 'A', kind: 'modal' }] },
		{ ...settings, masking: { detectors: { email: 'yes' }, selectors: [] } },
		{ ...settings, flow: { ...settings.flow, usesSession: 1 } },
	]) {
		await writeFile(path.join(runDir, 'settings.json'), JSON.stringify(broken));
		await assert.rejects(readRunSettings(runDir), /not valid/);
	}
});

test('a run folder with nothing in it reads as an empty run', async (t) => {
	const runDir = await mkdtemp(path.join(tmpdir(), 'tools-test-'));

	t.after(() => rm(runDir, { recursive: true, force: true }));
	await writeRunSettings(runDir, runSettings());
	await writeFile(
		path.join(runDir, 'log.jsonl'),
		'{"tool":"look","detail":"","refused":null,"afterCapture":null}\nnot json\n'
	);

	assert.deepEqual(await readRunOutput(runDir), {
		captured: [],
		log: [{ tool: 'look', detail: '', refused: null, afterCapture: null }],
		blocked: [],
		expired: false,
	});
});

const stillWaiting = 'Still waiting for the designer. Call hand_over again to keep waiting, and nothing else.';
const reasonSentence = 'hand_over() needs one line saying what is needed, at most 200 characters.';
const fourthSentence =
	"The designer was already asked 3 times in this flow. Return the screens left as couldn't reach.";
const skippedSentence =
	'The designer skipped this step. Return the screens that need it as couldn\'t reach, with the reason "Needs a step by hand, which was skipped."';
const closedSentence =
	'The browser window was closed. Return the screens left as couldn\'t reach, with the reason "The browser window was closed."';
const doneSentence = 'The designer did the step. Now on /entry/{by-hand} (200). Call look().';
const asking = 'Needs a link from the dashboard.';
const typed = 'Made an entry, typed the code.';
const token = 'tokAbCdEfGh';

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The value of `read` once it is not null; fails after a while. */
async function until<T>(read: () => Promise<T | null>): Promise<T> {
	for (let tries = 0; tries < 400; tries++) {
		const value = await read();

		if (value !== null) return value;

		await pause(50);
	}

	throw new Error('Gave up waiting.');
}

/** The page of the newest visible browser: where the designer works. */
function designerPage(): Page {
	const page = visible?.contexts().at(-1)?.pages()[0];

	assert.ok(page, 'The visible browser has a page.');

	return page;
}

/**
 * The designer: waits until the run asks, does `act` in the visible page, and answers. Returns the wait
 * as the window would have shown it.
 */
async function asDesigner(
	runDir: string,
	act: (page: Page, wait: WaitFile) => Promise<void> = async () => undefined,
	answer: { how?: 'done' | 'skip' | 'continue'; note?: string } = {}
): Promise<WaitFile> {
	const wait = await until(() => readWait(runDir));

	await act(designerPage(), wait);
	await writeAnswer(runDir, { id: wait.id, how: answer.how ?? 'done', note: answer.note ?? '' });

	return wait;
}

/** What a designer does with an emailed link: opens it, types the code and verifies. */
async function makeEntry(page: Page, link = token) {
	await page.goto(`${site.url}entry/${link}`);
	await page.getByLabel('One-time code').fill('123456');
	await page.getByRole('button', { name: 'Verify' }).click();
	await page.getByRole('heading', { name: 'Your documents' }).waitFor();
}

/** `hand_over` with a designer who makes an entry; the answer of the call. */
async function stepByHand(tools: ToolSession, runDir: string, reason = asking) {
	const answered = tools.call('hand_over', { reason });

	await asDesigner(runDir, (page) => makeEntry(page), { note: typed });

	return answered;
}

/** `hand_over` called again, as Claude does at a still-waiting answer, until it is answered for good. */
async function answered(tools: ToolSession, args: Record<string, unknown>) {
	let result = await tools.call('hand_over', args);

	for (let tries = 0; result.text === stillWaiting && tries < 400; tries++) result = await tools.call('hand_over', {});

	return result;
}

test('the sentences of a skip, a time limit and a closed window each start a refusal that is not retried', () => {
	for (const text of [
		skippedSentence,
		'Nobody answered in 10 minutes. Return the screens that need this step as couldn\'t reach, with the reason "Waited 10 minutes for you at: x".',
		closedSentence,
	]) {
		assert.ok(
			guardRefusals.some((sentence) => text.startsWith(sentence)),
			text
		);
	}

	// A flow that used up its hand-overs is not retried: Opus would ask the designer again.
	assert.ok(guardRefusals.some((sentence) => fourthSentence.startsWith(sentence)));
	assert.ok(!guardRefusals.some((sentence) => stillWaiting.startsWith(sentence)));
});

test('hand_over waits, and Done answers with where the page is, the new parts as markers', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	assert.match(await ok(tools, 'open', { path: '/entry/example' }), /^Opened \/entry\/example \(404\)\.$/);

	const result = await stepByHand(tools, runDir);

	assert.deepEqual(result, { text: doneSentence, isError: false });
	assert.equal(await readWait(runDir), null);
	assert.equal(launches, 1);
});

test(
	'the visible page is where the run stopped, also for a page that keeps its place in memory',
	{ skip },
	async (t) => {
		const { tools, runDir } = await session(t);

		await ok(tools, 'open', { path: '/wizard' });
		await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Next') });
		await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Next') });

		const answer = tools.call('hand_over', { reason: asking });
		let heading = '';
		const wait = await asDesigner(runDir, async (page) => {
			heading = (await page.getByRole('heading').textContent()) ?? '';
		});

		assert.equal(heading, 'Step 3');
		assert.equal(wait.inexact, false);
		assert.equal((await answer).isError, false);
	}
);

test('a step that can not be played again opens the window anyway and says so', { skip }, async (t) => {
	const { tools, runDir } = await session(t);
	const address = `/once?run=${Date.now()}`;

	await ok(tools, 'open', { path: address });
	await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Go once') });

	const answer = tools.call('hand_over', { reason: asking });
	const wait = await asDesigner(runDir);

	assert.equal(wait.inexact, true);
	assert.equal((await answer).isError, false);
});

test('while the designer has the page a write passes, and after Done it is blocked again', { skip }, async (t) => {
	const { tools, runDir, site: target } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	const answer = tools.call('hand_over', { reason: asking });

	await asDesigner(runDir, async (page) => {
		await Promise.all([
			page.waitForResponse((response) => response.url().endsWith('/api/offers')),
			page.getByRole('button', { name: 'Save draft' }).click(),
		]);
	});
	await answer;

	assert.deepEqual(target.writes, ['POST /api/offers']);

	await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Save draft') });
	await pause(300);

	assert.deepEqual(target.writes, ['POST /api/offers']);
	assert.deepEqual((await readRunOutput(runDir)).blocked, [{ method: 'POST', path: '/api/offers', count: 1 }]);
});

test('Skip, the time limit and a closed window each answer with their sentence', { skip }, async (t) => {
	const skipped = await session(t);

	await ok(skipped.tools, 'open', { path: '/offers' });

	const answerSkip = skipped.tools.call('hand_over', { reason: asking });

	await asDesigner(skipped.runDir, undefined, { how: 'skip' });
	assert.deepEqual(await answerSkip, { text: skippedSentence, isError: true });

	const late = await session(t, { handWaitMs: 60 });

	await ok(late.tools, 'open', { path: '/offers' });
	assert.deepEqual(await late.tools.call('hand_over', { reason: asking }), {
		text: `Nobody answered in 10 minutes. Return the screens that need this step as couldn't reach, with the reason "Waited 10 minutes for you at: ${asking}".`,
		isError: true,
	});
	assert.equal(await readWait(late.runDir), null);

	const closed = await session(t);

	await ok(closed.tools, 'open', { path: '/offers' });

	const answerClosed = closed.tools.call('hand_over', { reason: asking });

	await asDesigner(closed.runDir, (page) => page.context().close());
	assert.deepEqual(await answerClosed, { text: closedSentence, isError: true });

	const log = (await readRunOutput(closed.runDir)).log.at(-1);

	assert.equal(log?.refused, closedSentence);
});

test('after a closed window every call is answered the same and none hangs', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	const answer = tools.call('hand_over', { reason: asking });

	await asDesigner(runDir, (page) => page.context().close());
	assert.deepEqual(await answer, { text: closedSentence, isError: true });
	assert.deepEqual(visible?.contexts(), []);

	for (const [name, args] of [
		['look', {}],
		['open', { path: '/offers' }],
		['click', { ref: 'e1' }],
		['capture', { screenId: 'new-offer' }],
		['hand_over', { reason: asking }],
	] as const) {
		const result = await Promise.race([tools.call(name, args), pause(5000).then(() => 'hung' as const)]);

		assert.deepEqual(result, { text: closedSentence, isError: true }, name);
	}

	assert.equal(launches, 1);
});

test('the fourth hand_over in a session is refused', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	for (let time = 0; time < 3; time++) {
		const answer = tools.call('hand_over', { reason: `Again ${time}.` });

		await asDesigner(runDir);
		assert.equal((await answer).isError, false);
	}

	assert.deepEqual(await tools.call('hand_over', { reason: 'One more.' }), { text: fourthSentence, isError: true });
	assert.equal(await readWait(runDir), null);
});

test('a reason that is empty or over 200 characters is refused before any window opens', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	for (const args of [{}, { reason: '' }, { reason: '   ' }, { reason: 'x'.repeat(201) }, { reason: 7 }]) {
		assert.equal(await refused(tools, 'hand_over', args), reasonSentence, JSON.stringify(args));
	}

	assert.equal(await readWait(runDir), null);
	assert.equal(launches, 0);
	assert.deepEqual(visible?.contexts(), []);

	// 200 characters, trimmed, are enough.
	const answer = tools.call('hand_over', { reason: `  ${'x'.repeat(200)}  ` });

	assert.equal((await asDesigner(runDir)).reason, 'x'.repeat(200));
	assert.equal((await answer).isError, false);
});

test(
	'a pause takes hold at the next call: Continue runs the call, a step answers instead of it',
	{ skip },
	async (t) => {
		const first = await session(t);

		await ok(first.tools, 'open', { path: '/offers' });
		await requestPause(first.runDir);

		const looked = first.tools.call('look', {});
		const wait = await asDesigner(first.runDir, undefined, { how: 'continue' });

		assert.equal(wait.kind, 'paused');
		assert.equal(wait.deadline, null);

		const page = await looked;

		assert.equal(page.isError, false);
		assert.match(page.text, /^Page: \/offers \(200\)/);

		const second = await session(t);

		await ok(second.tools, 'open', { path: '/entry/example' });
		await requestPause(second.runDir);

		const opened = second.tools.call('open', { path: '/offers/42' });

		await asDesigner(second.runDir, (designer) => makeEntry(designer), { note: typed });
		assert.deepEqual(await opened, {
			text: 'The designer paused the run and did a step by hand. Now on /entry/{by-hand} (200). Call look() again.',
			isError: false,
		});
		assert.match(await ok(second.tools, 'look'), /^Page: \/entry\/\{by-hand\} \(200\)/);

		await ok(second.tools, 'capture', { screenId: 'new-offer' });

		assert.deepEqual((await readRunOutput(second.runDir)).captured[0]?.recipe.steps, [
			{ do: 'open', value: '/entry/example' },
			{
				do: 'hand',
				hand: { reason: 'Paused by you', note: typed, end: { path: '/entry/{by-hand}', heading: 'your documents' } },
			},
		]);
	}
);

test(
	'a wait longer than one call answers still waiting, and the next hand_over goes on with the same wait',
	{
		skip,
	},
	async (t) => {
		const { tools, runDir } = await session(t, {}, { waitChunkMs: 40 });

		await ok(tools, 'open', { path: '/entry/example' });

		const first = await tools.call('hand_over', { reason: asking });
		// The turn starts in the background: the browser may still be starting at the first answer.
		const wait = await until(() => readWait(runDir));

		assert.deepEqual(first, { text: stillWaiting, isError: false });
		assert.ok(wait);

		// The designer answers while the next calls wait; none of them starts another wait.
		const designer = asDesigner(runDir, (page) => makeEntry(page), { note: typed });
		let second = await tools.call('hand_over', { reason: 'Something else, which is not looked at.' });

		for (let tries = 0; second.text === stillWaiting && tries < 400; tries++) {
			assert.equal((await readWait(runDir))?.id ?? wait.id, wait.id);
			second = await tools.call('hand_over', {});
		}

		await designer;
		assert.deepEqual(second, { text: doneSentence, isError: false });

		// One hand-over was counted: two more are asked, the fourth is refused.
		for (const time of [1, 2]) {
			const again = answered(tools, { reason: `Again ${time}.` });

			await asDesigner(runDir, undefined, { how: 'skip' });
			assert.equal((await again).text, skippedSentence);
		}

		assert.equal(await refused(tools, 'hand_over', { reason: 'One more.' }), fourthSentence);
	}
);

test('while a wait is open every other tool answers still waiting and does nothing', { skip }, async (t) => {
	const { tools, runDir, site: target } = await session(t, {}, { waitChunkMs: 40 });

	await ok(tools, 'open', { path: '/offers' });
	assert.deepEqual(await tools.call('hand_over', { reason: asking }), { text: stillWaiting, isError: false });

	for (const [name, args] of [
		['look', {}],
		['click', { ref: 'e1' }],
		['open', { path: '/offers/42' }],
		['back', {}],
		['capture', { screenId: 'new-offer' }],
	] as const) {
		assert.deepEqual(await tools.call(name, args), { text: stillWaiting, isError: false }, name);
	}

	assert.deepEqual(target.writes, []);

	const designer = asDesigner(runDir);

	assert.equal((await answered(tools, {})).text, 'The designer did the step. Now on /offers (200). Call look().');
	await designer;
	await ok(tools, 'capture', { screenId: 'new-offer' });

	assert.deepEqual((await readRunOutput(runDir)).captured[0]?.recipe.steps, [
		{ do: 'open', value: '/offers' },
		{ do: 'hand', hand: { reason: asking, note: '', end: { path: '/offers', heading: 'offers' } } },
	]);
});

test('a turn that ended between two calls is answered by the next call', { skip }, async (t) => {
	const { tools, runDir } = await session(t, {}, { waitChunkMs: 40 });

	await ok(tools, 'open', { path: '/entry/example' });
	assert.deepEqual(await tools.call('hand_over', { reason: asking }), { text: stillWaiting, isError: false });
	await asDesigner(runDir, (page) => makeEntry(page), { note: typed });
	await until(async () => ((await readWait(runDir)) === null ? true : null));

	// The next call, whatever it is, is the one the end is answered by; it does nothing else.
	assert.deepEqual(await tools.call('look', {}), { text: doneSentence, isError: false });
	assert.match(await ok(tools, 'look'), /^Page: \/entry\/\{by-hand\} \(200\)/);
});

test('a pause that outlives its call: Continue is answered by the next hand_over', { skip }, async (t) => {
	const { tools, runDir } = await session(t, {}, { waitChunkMs: 40 });

	await ok(tools, 'open', { path: '/offers' });
	await requestPause(runDir);
	assert.deepEqual(await tools.call('look', {}), { text: stillWaiting, isError: false });
	assert.equal((await until(() => readWait(runDir))).kind, 'paused');

	await asDesigner(runDir, undefined, { how: 'continue' });
	await until(async () => ((await readWait(runDir)) === null ? true : null));

	assert.deepEqual(await tools.call('hand_over', { reason: 'Not a new one.' }), {
		text: 'The designer let the run go on. Now on /offers (200). Call look() again.',
		isError: false,
	});
	assert.equal(await readWait(runDir), null);
	assert.match(await ok(tools, 'look'), /^Page: \/offers \(200\)/);
});

test('a capture after a step by hand records the hand step and a covered end path', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/entry/example' });
	await stepByHand(tools, runDir);
	await ok(tools, 'capture', { screenId: 'new-offer' });

	const recipe = (await readRunOutput(runDir)).captured[0]?.recipe;

	assert.deepEqual(recipe?.steps, [
		{ do: 'open', value: '/entry/example' },
		{
			do: 'hand',
			hand: { reason: asking, note: typed, end: { path: '/entry/{by-hand}', heading: 'your documents' } },
		},
	]);
	assert.equal(recipe?.end.path, '/entry/{by-hand}');
});

test('an open with a marker goes to the real page, and the log shows the marker', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	// A marker nobody learned is not a path.
	assert.equal(await refused(tools, 'open', { path: '/entry/{by-hand}/sign' }), openSentence);

	await ok(tools, 'open', { path: '/entry/example' });
	await stepByHand(tools, runDir);

	assert.equal(await ok(tools, 'open', { path: '/entry/{by-hand}/sign' }), 'Opened /entry/{by-hand}/sign (200).');
	assert.equal(designerPage().url(), `${site.url}entry/${token}/sign`);
	assert.equal(await refused(tools, 'open', { path: '/entry/{by-hand-2}/sign' }), openSentence);

	const output = await readRunOutput(runDir);

	assert.ok(output.log.some((line) => line.tool === 'open' && line.detail === '/entry/{by-hand}/sign'));
	assert.ok(!JSON.stringify(output.log).includes(token));
});

test(
	'a short token of letters is in no answer, no log line and no file after the step by hand',
	{ skip },
	async (t) => {
		const { tools, runDir } = await session(t);
		const said: string[] = [];
		const say = async (name: string, args: Record<string, unknown> = {}) => {
			const result = await tools.call(name, args);

			said.push(result.text);

			return result;
		};

		await say('open', { path: '/entry/example' });
		said.push((await stepByHand(tools, runDir)).text);

		const outline = (await say('look')).text;
		const link = /\[(e\d+)\] link "Sign a document"/.exec(outline)?.[1];

		assert.ok(link, outline);
		assert.ok(designerPage().url().includes(token), 'The designer really is on the page with the token.');

		await say('click', { ref: link });
		await say('look');
		await say('back');
		await say('look');
		await say('open', { path: '/entry/{by-hand}/verify' });
		await say('open', { path: `/entry/${token}/sign` });
		await say('look');
		await say('capture', { screenId: 'new-offer' });
		await say('capture', { screenId: 'offer-42' });

		// A write blocked on the page of the token is kept by its covered path.
		await designerPage().evaluate(
			(link) => fetch(`/entry/${link}/verify`, { method: 'POST' }).catch(() => null),
			token
		);
		await say('look');

		assert.deepEqual((await readRunOutput(runDir)).blocked, [
			{ method: 'POST', path: '/entry/{by-hand}/verify', count: 1 },
		]);

		const text = said.join('\n');

		assert.match(text, /\{by-hand\}/);
		assert.ok(!text.includes(token), text);

		for (const file of await readdir(runDir, { recursive: true })) {
			if (!/\.(json|jsonl)$/.test(file)) continue;

			assert.ok(!(await readFile(path.join(runDir, file), 'utf8')).includes(token), file);
		}
	}
);

test('closing the session during a wait ends it and closes the visible browser', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	const answer = tools.call('hand_over', { reason: asking });

	await until(() => readWait(runDir));
	await tools.close();

	assert.deepEqual(await answer, { text: closedSentence, isError: true });
	assert.deepEqual(visible?.contexts(), []);
	assert.equal(await readWait(runDir), null);
});

test('a session whose settings say visible starts in the visible browser', { skip }, async (t) => {
	const hiddenContexts = browser?.contexts().length;
	const { tools, runDir } = await session(t, { visible: true });

	await ok(tools, 'open', { path: '/offers' });

	assert.equal(launches, 1);
	assert.equal(visible?.contexts().length, 1);
	assert.equal(browser?.contexts().length, hiddenContexts);

	const answer = tools.call('hand_over', { reason: asking });

	await asDesigner(runDir);
	assert.equal((await answer).isError, false);
	assert.equal(launches, 1);
});

/** Fails when a file of the run folder holds one of the texts. */
async function assertNotInRunFolder(runDir: string, ...texts: string[]) {
	for (const file of await readdir(runDir, { recursive: true })) {
		if (!/\.(json|jsonl)$/.test(file)) continue;

		const content = await readFile(path.join(runDir, file), 'utf8');

		for (const text of texts) assert.ok(!content.includes(text), `${file} holds ${text}`);
	}
}

test(
	'closing during the start of the visible browser for a pause ends at once and leaves nothing open',
	{
		skip,
		timeout: 30_000,
	},
	async (t) => {
		const { tools, runDir } = await session(t, {}, { launchDelay: 1500 });

		await ok(tools, 'open', { path: '/offers' });
		await requestPause(runDir);

		const call = tools.call('look', {});

		await pause(300);

		const started = Date.now();

		await tools.close();

		assert.ok(Date.now() - started < 8000, 'close does not wait out a chunk');
		assert.deepEqual(await call, { text: closedSentence, isError: true });
		assert.equal(await readWait(runDir), null);
		assert.deepEqual(visible?.contexts(), []);
	}
);

test(
	'Continue with less than the reserve left: still waiting, and the next hand_over says the run goes on',
	{
		skip,
		timeout: 30_000,
	},
	async (t) => {
		const { tools, runDir } = await session(t, {}, { waitChunkMs: 5000, actionReserveMs: 10_000 });

		await ok(tools, 'open', { path: '/offers' });
		await requestPause(runDir);

		const started = Date.now();
		const call = tools.call('look', {});

		await asDesigner(runDir, undefined, { how: 'continue' });

		// Answered when Continue came, not when the chunk ran out; the look did not run.
		assert.deepEqual(await call, { text: stillWaiting, isError: false });
		assert.ok(Date.now() - started < 4000);

		assert.deepEqual(await tools.call('hand_over', {}), {
			text: 'The designer let the run go on. Now on /offers (200). Call look() again.',
			isError: false,
		});
		assert.match(await ok(tools, 'look'), /^Page: \/offers \(200\)/);
	}
);

test(
	'two calls sent at once during a wait are both answered within one chunk',
	{ skip, timeout: 30_000 },
	async (t) => {
		const { tools, runDir } = await session(t, {}, { waitChunkMs: 1000 });

		await ok(tools, 'open', { path: '/offers' });

		const started = Date.now();
		const both = await Promise.all([
			tools.call('hand_over', { reason: asking }),
			tools.call('hand_over', { reason: asking }),
		]);

		assert.deepEqual(both, [
			{ text: stillWaiting, isError: false },
			{ text: stillWaiting, isError: false },
		]);
		assert.ok(Date.now() - started < 1700, `took ${Date.now() - started} ms`);

		const designer = asDesigner(runDir);

		assert.equal((await answered(tools, {})).isError, false);
		await designer;
	}
);

test(
	'a slow start of the visible browser is waited for like the turn: still waiting, then the same turn',
	{
		skip,
		timeout: 60_000,
	},
	async (t) => {
		const { tools, runDir } = await session(t, {}, { waitChunkMs: 200, launchDelay: 700 });

		await ok(tools, 'open', { path: '/entry/example' });

		const started = Date.now();

		assert.deepEqual(await tools.call('hand_over', { reason: asking }), { text: stillWaiting, isError: false });
		assert.ok(Date.now() - started < 600, `took ${Date.now() - started} ms`);

		const designer = asDesigner(runDir, (page) => makeEntry(page), { note: typed });

		assert.deepEqual(await answered(tools, { reason: 'Another line, not looked at.' }), {
			text: doneSentence,
			isError: false,
		});
		await designer;
		assert.equal(launches, 1);

		// One hand-over was counted: two more are asked, the fourth is refused.
		for (const time of [1, 2]) {
			const again = answered(tools, { reason: `Again ${time}.` });

			await asDesigner(runDir, undefined, { how: 'skip' });
			assert.equal((await again).text, skippedSentence);
		}

		assert.equal(await refused(tools, 'hand_over', { reason: 'One more.' }), fourthSentence);
	}
);

test(
	'a window closed between two calls ends the session before the next call',
	{ skip, timeout: 60_000 },
	async (t) => {
		const { tools, runDir } = await session(t, {}, { waitChunkMs: 40 });

		await ok(tools, 'open', { path: '/offers' });
		assert.deepEqual(await tools.call('hand_over', { reason: asking }), { text: stillWaiting, isError: false });
		await until(() => readWait(runDir));

		// The window goes; the context and the browser stay until the session closes them.
		await designerPage().close();
		await until(async () => (visible?.contexts().length === 0 ? true : null));

		assert.deepEqual(await tools.call('look', {}), { text: closedSentence, isError: true });
	}
);

test('a redirect still going when Done is clicked is learned too', { skip, timeout: 60_000 }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/entry/example' });

	const answer = tools.call('hand_over', { reason: asking });

	await asDesigner(
		runDir,
		async (page) => {
			await page.goto(`${site.url}hop/tokFromAbcd/tokToEfghi`);
		},
		{ note: typed }
	);
	assert.deepEqual(await answer, { text: doneSentence, isError: false });

	await ok(tools, 'capture', { screenId: 'new-offer' });

	assert.deepEqual((await readRunOutput(runDir)).captured[0]?.recipe.steps[1], {
		do: 'hand',
		hand: { reason: asking, note: typed, end: { path: '/entry/{by-hand}', heading: 'enter the code' } },
	});
	await assertNotInRunFolder(runDir, 'tokFromAbcd', 'tokToEfghi');
});

test(
	'every address the designer passed through is covered, not only the last',
	{ skip, timeout: 60_000 },
	async (t) => {
		const { tools, runDir } = await session(t);

		await ok(tools, 'open', { path: '/entry/example' });

		const answer = tools.call('hand_over', { reason: asking });

		await asDesigner(
			runDir,
			async (page) => {
				await page.goto(`${site.url}entry/tokOneAbcd`);
				await page.goto(`${site.url}entry/tokTwoEfgh`);
			},
			{ note: typed }
		);

		// The last address keeps the first marker.
		assert.deepEqual(await answer, { text: doneSentence, isError: false });
		assert.equal(await ok(tools, 'open', { path: '/entry/tokOneAbcd/sign' }), 'Opened /entry/{by-hand-2}/sign (200).');

		const { log } = await readRunOutput(runDir);

		assert.ok(log.some((line) => line.tool === 'open' && line.detail === '/entry/{by-hand-2}/sign'));
		await assertNotInRunFolder(runDir, 'tokOneAbcd', 'tokTwoEfgh');
	}
);

test(
	'a Done that could not be answered is answered once by the next hand_over',
	{ skip, timeout: 60_000 },
	async (t) => {
		const { tools, runDir } = await session(t, {}, { waitChunkMs: 40 });

		await ok(tools, 'open', { path: '/entry/example' });
		assert.deepEqual(await tools.call('hand_over', { reason: asking }), { text: stillWaiting, isError: false });

		// The first look at the page after the turn fails once.
		await until(() => readWait(runDir));

		const page = designerPage();
		const url = page.url.bind(page);
		let failNext = false;

		page.url = () => {
			if (failNext) {
				failNext = false;

				throw new Error('The page did not answer.');
			}

			return url();
		};

		await asDesigner(runDir, (designer) => makeEntry(designer), { note: typed });
		await until(async () => ((await readWait(runDir)) === null ? true : null));
		failNext = true;

		assert.equal(
			await refused(tools, 'hand_over', {}),
			"Couldn't hand_over: the browser did not answer. Call look() to see where the page is."
		);
		assert.deepEqual(await tools.call('hand_over', {}), { text: doneSentence, isError: false });
		assert.equal(await readWait(runDir), null);

		await ok(tools, 'capture', { screenId: 'new-offer' });

		const steps = (await readRunOutput(runDir)).captured[0]?.recipe.steps ?? [];

		assert.deepEqual(
			steps.map((step) => step.do),
			['open', 'hand']
		);
	}
);

test(
	'a turn that fails is logged without an address and ends as a closed window',
	{ skip, timeout: 60_000 },
	async (t) => {
		const { tools, runDir } = await session(t);

		await ok(tools, 'open', { path: '/offers' });
		// A folder where the wait file goes: writing the wait fails.
		await mkdir(path.join(runDir, 'wait.json'));

		assert.deepEqual(await tools.call('hand_over', { reason: asking }), { text: closedSentence, isError: true });

		const { log } = await readRunOutput(runDir);

		assert.ok(log.some((line) => line.tool === 'hand_over' && line.detail === 'turn failed' && line.refused === null));
		assert.deepEqual(visible?.contexts(), []);
	}
);

const toNewOffer: RecipeStep[] = [
	{ do: 'open', value: '/offers' },
	{ do: 'click', target: { testId: 'new-offer' } },
];
const newOfferEnd: EndCheck = { path: '/offers/new', status: 200, heading: 'new offer' };
const storedHand: RecipeStep = {
	do: 'hand',
	hand: { reason: asking, note: 'Typed the code.', end: { path: '/entry/{by-hand}', heading: 'your documents' } },
};
const byHandRecipe = {
	steps: [{ do: 'open', value: '/entry/example' }, storedHand] satisfies RecipeStep[],
	end: { path: '/entry/{by-hand}', status: 200, heading: 'your documents' } satisfies EndCheck,
};
const replayed = 'Played the stored steps. Now on /entry/{by-hand} (200). Call capture("new-offer").';

test('replay plays the stored steps from the start and says to capture', { skip }, async (t) => {
	const { tools, runDir } = await session(t, { recipes: { 'new-offer': { steps: toNewOffer, end: newOfferEnd } } });

	assert.equal(
		await ok(tools, 'replay', { screenId: 'new-offer' }),
		'Played the stored steps. Now on /offers/new (200). Call capture("new-offer").'
	);

	await ok(tools, 'capture', { screenId: 'new-offer' });
	assert.deepEqual((await readRunOutput(runDir)).captured[0]?.recipe.steps, toNewOffer);
});

test('replay plays only what is left when the page is already part of the way', { skip }, async (t) => {
	const { tools, runDir } = await session(t, { recipes: { 'new-offer': { steps: toNewOffer, end: newOfferEnd } } });

	await ok(tools, 'open', { path: '/offers' });
	assert.match(await ok(tools, 'replay', { screenId: 'new-offer' }), /^Played the stored steps\. Now on \/offers\/new/);

	await ok(tools, 'capture', { screenId: 'new-offer' });
	assert.deepEqual((await readRunOutput(runDir)).captured[0]?.recipe.steps, toNewOffer);
});

test('replay refuses a screen with no stored steps, and steps that do not continue from here', { skip }, async (t) => {
	const { tools } = await session(t, {
		recipes: { 'new-offer': { steps: toNewOffer, end: newOfferEnd } },
	});

	assert.equal(
		await refused(tools, 'replay', { screenId: 'offer-42' }),
		'There are no stored steps for "offer-42". Reach it with the other tools.'
	);
	assert.equal(
		await refused(tools, 'replay', { screenId: 'nowhere' }),
		'There are no stored steps for "nowhere". Reach it with the other tools.'
	);
	assert.equal(await refused(tools, 'replay', {}), 'There are no stored steps for "". Reach it with the other tools.');

	await ok(tools, 'open', { path: '/offers/42' });
	assert.equal(
		await refused(tools, 'replay', { screenId: 'new-offer' }),
		'The stored steps for "new-offer" don\'t continue from here. Reach it with the other tools.'
	);
});

test('replay waits at a step by hand, shows the last note, and goes on after Done', { skip }, async (t) => {
	const { tools, runDir } = await session(t, { recipes: { 'new-offer': byHandRecipe } });
	const answer = tools.call('replay', { screenId: 'new-offer' });
	const wait = await asDesigner(runDir, (page) => makeEntry(page), { note: 'Typed the new code.' });

	assert.equal(wait.lastNote, 'Typed the code.');
	assert.equal(wait.screenId, 'new-offer');
	assert.equal(wait.reason, asking);
	assert.deepEqual(await answer, { text: replayed, isError: false });

	await ok(tools, 'capture', { screenId: 'new-offer' });

	const [captured] = (await readRunOutput(runDir)).captured;

	assert.deepEqual(captured?.recipe.steps, [
		{ do: 'open', value: '/entry/example' },
		{
			do: 'hand',
			hand: {
				reason: asking,
				note: 'Typed the new code.',
				end: { path: '/entry/{by-hand}', heading: 'your documents' },
			},
		},
	]);

	// With no words from the designer, the note of last time is kept.
	const again = await session(t, { recipes: { 'new-offer': byHandRecipe } });
	const second = again.tools.call('replay', { screenId: 'new-offer' });

	await asDesigner(again.runDir, (page) => makeEntry(page));
	assert.equal((await second).isError, false);
	await ok(again.tools, 'capture', { screenId: 'new-offer' });
	assert.equal((await readRunOutput(again.runDir)).captured[0]?.recipe.steps[1]?.hand?.note, 'Typed the code.');
});

test('replay stops when the page after the step by hand is different from last time', { skip }, async (t) => {
	const { tools, runDir } = await session(t, { recipes: { 'new-offer': byHandRecipe } });
	const answer = tools.call('replay', { screenId: 'new-offer' });

	await asDesigner(runDir, (page) => page.goto(`${site.url}offers`).then(() => undefined));

	const result = await answer;

	assert.equal(result.isError, true);
	assert.ok(result.text.startsWith(handSentences.differs), result.text);
});

test('a step that fails in a replay leaves the page where it is, and the other tools go on', { skip }, async (t) => {
	const { tools } = await session(t, {
		recipes: {
			'new-offer': {
				steps: [
					{ do: 'open', value: '/offers' },
					{ do: 'click', target: { testId: 'no-such-link' } },
				],
				end: newOfferEnd,
			},
		},
	});
	const text = await refused(tools, 'replay', { screenId: 'new-offer' });

	assert.equal(text, 'Couldn\'t find "no-such-link". Go on with the other tools.');
	assert.match(await shownPath(tools), /^Page: \/offers \(200\)/);
	await ok(tools, 'click', { ref: await refOf(tools, 'link', 'New offer') });
});

test('a replay that ends on another page says why', { skip }, async (t) => {
	const { tools } = await session(t, {
		recipes: { 'new-offer': { steps: [{ do: 'open', value: '/offers' }], end: newOfferEnd } },
	});

	assert.equal(
		await refused(tools, 'replay', { screenId: 'new-offer' }),
		'The stored steps ended on another page: Ended on /offers instead of /offers/new. Go on with the other tools.'
	);
});

test(
	"a replay whose step by hand outlives the call answers still waiting, and hand_over then answers with the replay's result",
	{ skip, timeout: 60_000 },
	async (t) => {
		const { tools, runDir } = await session(t, { recipes: { 'new-offer': byHandRecipe } }, { waitChunkMs: 40 });

		assert.deepEqual(await tools.call('replay', { screenId: 'new-offer' }), { text: stillWaiting, isError: false });

		// The turn starts in the background: the browser may still be starting at the first answer.
		const wait = await until(() => readWait(runDir));

		assert.equal(wait.lastNote, 'Typed the code.');
		// While the designer has the page, a call that is not about the wait does nothing.
		assert.deepEqual(await tools.call('look', {}), { text: stillWaiting, isError: false });
		assert.deepEqual(await tools.call('replay', { screenId: 'new-offer' }), { text: stillWaiting, isError: false });

		const designer = asDesigner(runDir, (page) => makeEntry(page), { note: typed });

		assert.deepEqual(await answered(tools, {}), { text: replayed, isError: false });
		await designer;
		assert.equal(await readWait(runDir), null);
	}
);

const widths: Variant[] = [
	defaultVariant,
	{ name: 'narrow', width: 390, theme: 'light', language: null },
	{ name: 'dark', width: 1440, theme: 'dark', language: null },
];
const pngWidth = async (file: string) => (await readFile(file)).readUInt32BE(16);

test('after a step by hand a capture takes every variant of the pass, each at its width', { skip }, async (t) => {
	const { tools, runDir } = await session(t, { variants: widths });

	await ok(tools, 'open', { path: '/entry/example' });
	await stepByHand(tools, runDir);
	await ok(tools, 'capture', { screenId: 'new-offer' });

	const [captured] = (await readRunOutput(runDir)).captured;

	assert.deepEqual(
		captured?.others.map((other) => other.variant),
		['narrow', 'dark']
	);
	assert.equal(await pngWidth(capturedPng(runDir, 0)), 1440);
	assert.equal(await pngWidth(capturedOtherPng(runDir, 0, 1)), 390);
	assert.equal(await pngWidth(capturedOtherPng(runDir, 0, 2)), 1440);
});

test("before a step by hand a capture takes only the pass's own variant", { skip }, async (t) => {
	const { tools, runDir } = await session(t, { variants: widths });

	await ok(tools, 'open', { path: '/offers' });
	await ok(tools, 'capture', { screenId: 'new-offer' });

	assert.deepEqual((await readRunOutput(runDir)).captured[0]?.others, []);
});

test("the page is back at the pass's own width after a capture", { skip }, async (t) => {
	const { tools, runDir } = await session(t, { variants: widths });

	await ok(tools, 'open', { path: '/entry/example' });
	await stepByHand(tools, runDir);
	await ok(tools, 'capture', { screenId: 'new-offer' });

	assert.equal(designerPage().viewportSize()?.width, 1440);
	assert.equal(await designerPage().evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches), false);
});

test(
	'a heading with a part from the designer is covered in what is stored and in the replay answer',
	{ skip, timeout: 60_000 },
	async (t) => {
		const longToken = 'tokAbCdEfGhIjKlMnOp';
		const headed = 'hello {by-hand}';
		const recipe = {
			steps: [
				{ do: 'open', value: '/entry/example' },
				{ ...storedHand, hand: { ...storedHand.hand, end: { path: '/entry/{by-hand}', heading: headed } } },
			] as RecipeStep[],
			end: { path: '/entry/{by-hand}', status: 200, heading: 'another heading' },
		};
		const { tools, runDir } = await session(t, { recipes: { 'new-offer': recipe } });
		const answer = tools.call('replay', { screenId: 'new-offer' });

		await asDesigner(runDir, async (page) => {
			await makeEntry(page, longToken);
			await page.evaluate((word) => {
				const heading = document.querySelector('h1');

				if (heading) heading.textContent = `Hello ${word}`;
			}, longToken);
		});

		const result = await answer;

		assert.equal(result.isError, true);
		assert.equal(
			result.text,
			'The stored steps ended on another page: The heading was "hello {by-hand}", not "another heading". Go on with the other tools.'
		);

		await ok(tools, 'capture', { screenId: 'new-offer' });

		const [captured] = (await readRunOutput(runDir)).captured;

		assert.equal(captured?.recipe.end.heading, headed);
		assert.equal(captured?.recipe.steps[1]?.hand?.end.heading, headed);
		await assertNotInRunFolder(runDir, longToken, longToken.toLowerCase());
	}
);

test(
	'a replay with no step by hand that outlives the call answers still playing, and the same call again answers its end',
	{ skip, timeout: 60_000 },
	async (t) => {
		const recipe = {
			steps: [
				{ do: 'open', value: '/offers' },
				{ do: 'wait', ms: 2000 },
			] as RecipeStep[],
			end: { path: '/offers', status: 200, heading: 'offers' },
		};
		const { tools } = await session(t, { recipes: { 'new-offer': recipe } }, { waitChunkMs: 300 });
		const playing =
			'The stored steps are still playing. Call replay("new-offer") again to wait for them, and nothing else.';

		assert.deepEqual(await tools.call('replay', { screenId: 'new-offer' }), { text: playing, isError: false });
		assert.deepEqual(await tools.call('look', {}), { text: playing, isError: false });

		let result = await tools.call('replay', { screenId: 'new-offer' });

		for (let tries = 0; result.text === playing && tries < 100; tries++) {
			result = await tools.call('replay', { screenId: 'new-offer' });
		}

		assert.deepEqual(result, {
			text: 'Played the stored steps. Now on /offers (200). Call capture("new-offer").',
			isError: false,
		});
	}
);

test('closing after the run folder is gone still closes the visible browser', { skip }, async (t) => {
	const { tools, runDir } = await session(t, { visible: true });

	await ok(tools, 'open', { path: '/offers' });
	assert.equal(visible?.contexts().length, 1);

	// The app removes the run folder as soon as `claude` has exited.
	await rm(runDir, { recursive: true, force: true });
	await tools.close();

	assert.deepEqual(visible?.contexts(), []);
});

test('a step by hand done in another tab learns the addresses of that tab too', { skip }, async (t) => {
	const { tools, runDir } = await session(t);
	const other = 'tokOtherTab99';

	await ok(tools, 'open', { path: '/entry/example' });

	const answer = tools.call('hand_over', { reason: asking });
	const wait = await until(() => readWait(runDir));
	const tab = await designerPage().context().newPage();

	// The designer looks at an address in a second tab, closes it, and does the step in the first.
	await tab.goto(`${site.url}entry/${other}`);
	await tab.close();
	await makeEntry(designerPage());
	await writeAnswer(runDir, { id: wait.id, how: 'done', note: typed });
	assert.equal((await answer).isError, false);

	assert.equal(await ok(tools, 'open', { path: `/entry/${other}` }), 'Opened /entry/{by-hand-2} (200).');
	assert.ok(!JSON.stringify((await readRunOutput(runDir)).log).includes(other));
});

test('Done is refused while a step ended in another tab, and goes through once it is closed', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/offers' });

	const answer = tools.call('hand_over', { reason: asking });
	const wait = await until(() => readWait(runDir));
	const tab = await designerPage().context().newPage();

	await tab.goto(`${site.url}offers/42`);
	await writeAnswer(runDir, { id: wait.id, how: 'done', note: '' });
	await until(async () => ((await readWait(runDir))?.error === handSentences.otherTab ? true : null));
	assert.equal(tab.isClosed(), false, 'no tab is closed before Done is accepted');

	await tab.close();
	await writeAnswer(runDir, { id: wait.id, how: 'done', note: '' });
	assert.equal((await answer).isError, false);
	assert.equal(await readWait(runDir), null);
});

test('a note and a reason that grow once covered are cut, and a marker cut in half is dropped', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/entry/example' });

	// `7` is covered as `{by-hand}`, nine characters for one: both texts grow far past their limits.
	const reason = `ab ${'7 '.repeat(90)}`;
	const answer = tools.call('hand_over', { reason });

	await asDesigner(runDir, (page) => makeEntry(page, '7'), { note: `ab ${'7 '.repeat(200)}` });
	assert.equal((await answer).isError, false);
	await ok(tools, 'capture', { screenId: 'new-offer' });

	const hand = (await readRunOutput(runDir)).captured[0]?.recipe.steps[1]?.hand;

	assert.ok(hand);
	assert.ok(hand.reason.length <= 200 && hand.reason.endsWith('{by-hand}'), hand.reason);
	assert.ok(hand.note.length <= 500 && hand.note.endsWith('{by-hand}'), hand.note);
});

test('a reason with an address in it is not kept as it is', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/entry/example' });

	const answer = tools.call('hand_over', { reason: 'Follow the link at https://mail.example.org/inbox' });

	await asDesigner(runDir, (page) => makeEntry(page));
	assert.equal((await answer).isError, false);
	await ok(tools, 'capture', { screenId: 'new-offer' });
	assert.equal((await readRunOutput(runDir)).captured[0]?.recipe.steps[1]?.hand?.reason, 'A step by hand');
});

test('a replay sees the addresses it passes before the step by hand, as the first run did', { skip }, async (t) => {
	const { tools, runDir } = await session(t, {
		recipes: {
			'new-offer': {
				steps: [
					{ do: 'open', value: '/entry/777' },
					{ ...storedHand, hand: { ...storedHand.hand!, end: { path: '/entry/*', heading: 'your documents' } } },
				],
				end: { path: '/entry/*', status: 200, heading: 'your documents' },
			},
		},
	});
	const answer = tools.call('replay', { screenId: 'new-offer' });

	await asDesigner(runDir, (page) => makeEntry(page, '777'));
	// The address was on a page before the step: nothing in it is the designer's.
	assert.deepEqual(await answer, {
		text: 'Played the stored steps. Now on /entry/777 (200). Call capture("new-offer").',
		isError: false,
	});
});

test(
	'a click stored with a marker finds the link named with the new part, and the capture stores the marker',
	{ skip },
	async (t) => {
		const named = { do: 'click', target: { role: 'link', name: 'Sign offer {by-hand}' } } satisfies RecipeStep;
		const { tools, runDir } = await session(t, {
			recipes: {
				'new-offer': {
					steps: [...byHandRecipe.steps, named],
					end: { path: '/entry/{by-hand}/sign', status: 200, heading: 'sign' },
				},
			},
		});
		const answer = tools.call('replay', { screenId: 'new-offer' });

		await asDesigner(runDir, (page) => makeEntry(page));
		assert.equal((await answer).isError, false);
		assert.equal(designerPage().url(), `${site.url}entry/${token}/sign`);
		await ok(tools, 'capture', { screenId: 'new-offer' });
		assert.deepEqual((await readRunOutput(runDir)).captured[0]?.recipe.steps[2], named);
		await assertNotInRunFolder(runDir, token);
	}
);

test('a click on a link named with the part is stored covered, and told covered', { skip }, async (t) => {
	const { tools, runDir } = await session(t);

	await ok(tools, 'open', { path: '/entry/example' });
	await stepByHand(tools, runDir);

	const outline = await ok(tools, 'look');
	const link = /\[(e\d+)\] link "Sign offer \{by-hand\}"/.exec(outline)?.[1];

	assert.ok(link, outline);
	assert.equal(
		await ok(tools, 'click', { ref: link }),
		'Clicked link "Sign offer {by-hand}". Now on /entry/{by-hand}/sign (200).'
	);
	await ok(tools, 'capture', { screenId: 'new-offer' });
	assert.deepEqual((await readRunOutput(runDir)).captured[0]?.recipe.steps[2], {
		do: 'click',
		target: { role: 'link', name: 'Sign offer {by-hand}' },
	});
	await assertNotInRunFolder(runDir, token);
});

test('the picture of the page after a step by hand hides the part the page prints', { skip }, async (t) => {
	const { tools, runDir } = await session(t, { masking: { detectors: { ...allDetectors }, selectors: [] } });

	await ok(tools, 'open', { path: '/entry/example' });
	await stepByHand(tools, runDir);

	// The page's text at each change: the screenshot is taken in the one the mask made.
	await designerPage().evaluate(() => {
		const states: string[] = [];

		(window as unknown as { states: string[] }).states = states;

		new MutationObserver(() => states.push(document.body.innerText)).observe(document.body, {
			subtree: true,
			characterData: true,
			attributes: true,
			childList: true,
		});
	});
	await ok(tools, 'capture', { screenId: 'new-offer' });

	const states = await designerPage().evaluate(() => (window as unknown as { states: string[] }).states);

	// The mask came first (the screenshot is taken in its state), the page was put back after.
	assert.equal(
		states.find((text) => text.includes('Reference'))?.includes('Reference •••••••••••'),
		true,
		states.join('\n---\n')
	);
	assert.ok(states.at(-1)?.includes(`Reference ${token}`), 'the page is put back');
});
