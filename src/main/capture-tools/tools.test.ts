import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Browser, BrowserServer, Page } from 'playwright-core';
import { detectors } from '../../shared/types.ts';
import type { Detector, Variant } from '../../shared/types.ts';
import { connectBrowser, isBrowserInstalled, launchBrowserServer } from '../browser.ts';
import { guardSentences } from '../../shared/guard-sentences.ts';
import { loggedInState, startLoginSite } from '../testing/login-site.ts';
import type { LoginSite } from '../testing/login-site.ts';
import { startSsoSite } from '../testing/sso-site.ts';
import type { SsoSite } from '../testing/sso-site.ts';
import { maxSteps } from './recipe.ts';
import { capturedPng, readRunOutput, readRunSettings, writeRunSettings } from './run-dir.ts';
import type { RunSettings } from './run-dir.ts';
import { createToolSession, toolDefinitions, toolNames } from './tools.ts';
import type { ToolSession } from './tools.ts';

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
		...overrides,
	};
}

/** A tool session on a temp run folder, closed (and the folder removed) when the test ends. */
async function session(
	t: TestContext,
	overrides: Partial<RunSettings> = {},
	/** `base`: a test address other than a login site's, such as the app of `startSsoSite`. */
	options: { checkSession?: () => Promise<boolean>; site?: LoginSite; base?: string } = {}
): Promise<{ tools: ToolSession; runDir: string; settings: RunSettings; site: LoginSite }> {
	assert.ok(browser && server);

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
		...(options.checkSession ? { checkSession: options.checkSession } : {}),
	});

	target.writes.length = 0;
	t.after(async () => {
		await tools.close();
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

test('toolDefinitions name the nine tools, each with an object input schema', () => {
	assert.deepEqual(
		toolDefinitions.map((tool) => tool.name),
		[...toolNames]
	);
	assert.equal(toolDefinitions.length, 9);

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
