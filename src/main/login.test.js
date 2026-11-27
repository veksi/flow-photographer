import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { isBrowserInstalled, launchChromium } from './browser.ts';
import { probeLoginFields } from './login-page.ts';
import { createLoginManager, probeAddress } from './login.js';
import { createProjectStore } from './projects.js';
import { startLoginSite } from './testing/login-site.js';

/** @typedef {import('../shared/types.ts').LoginEvent} LoginEvent */
/** @typedef {import('playwright-core').Browser} Browser */

const skip = (await isBrowserInstalled()) ? false : 'Chromium for Playwright is not installed';
/** @type {Awaited<ReturnType<typeof startLoginSite>>} */
let site;

before(async () => {
	site = await startLoginSite();
});
after(() => site?.close());

const loggedInState = () => ({
	cookies: [
		{
			name: 'sid',
			value: 'test',
			domain: '127.0.0.1',
			path: '/',
			expires: -1,
			httpOnly: true,
			secure: false,
			sameSite: /** @type {const} */ ('Lax'),
		},
	],
	origins: [],
});

async function tempDir() {
	return mkdtemp(path.join(tmpdir(), 'flow-login-'));
}

/**
 * @param {import('node:test').TestContext} t
 * @param {(browser: Browser) => Promise<void>} [tamper] Changes each launched browser, to simulate failures.
 */
async function setup(t, tamper) {
	const root = await tempDir();
	const dataDir = path.join(root, 'data');

	await mkdir(dataDir);

	const store = createProjectStore({ dataDir, picturesDir: root });
	const result = await store.save({ name: 'Local site', testAddress: site.url });

	assert.ok(result.ok);

	/** @type {LoginEvent[]} */
	const events = [];
	/** @type {Browser[]} */
	const browsers = [];
	const manager = createLoginManager({
		store,
		emit: (event) => events.push(event),
		launch: async () => {
			const browser = await launchChromium(true);

			browsers.push(browser);
			await tamper?.(browser);

			return browser;
		},
	});

	// A failed test must not leave a browser open, or the test run never ends.
	t.after(() => manager.cancel());

	return { store, project: result.project, events, browsers, manager };
}

/**
 * @param {LoginEvent[]} events
 * @param {LoginEvent['state']} state
 * @param {number} [timeoutMs]
 */
async function waitFor(events, state, timeoutMs = 4000) {
	const start = Date.now();

	while (Date.now() - start < timeoutMs) {
		const event = events.find((e) => e.state === state);

		if (event) return event;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	assert.fail(`No ${state} event; got ${JSON.stringify(events)}`);
}

test('probeAddress without a session lands on the login page', { skip }, async () => {
	const result = await probeAddress({ url: site.url, testAddress: site.url, storageStatePath: null });

	assert.ok(result.ok);
	assert.equal(result.loginPage, true);
	assert.equal(result.url, `${site.url}login`);
});

test('probeAddress with a session lands on the app', { skip }, async () => {
	const file = path.join(await tempDir(), 'state.json');

	await writeFile(file, JSON.stringify(loggedInState()));

	const result = await probeAddress({ url: site.url, testAddress: site.url, storageStatePath: file });

	assert.ok(result.ok);
	assert.equal(result.loginPage, false);
	assert.equal(result.origin, new URL(site.url).origin);
});

test('probeAddress on a closed port is unreachable', { skip }, async () => {
	const closed = await startLoginSite();

	await closed.close();

	const result = await probeAddress({ url: closed.url, testAddress: closed.url, storageStatePath: null });

	assert.equal(result.ok, false);
	assert.match(!result.ok ? result.message : '', /VPN/);
});

test('check reports none, expired and logged-in', { skip }, async (t) => {
	const { store, project, manager } = await setup(t);

	assert.equal((await manager.check(project.id)).state, 'none');

	const expired = await store.writeSession(project.id, { cookies: [], origins: [] }, new URL(site.url).origin);

	assert.equal((await manager.check(project.id)).state, 'expired');

	const before = await store.writeSession(project.id, loggedInState(), new URL(site.url).origin);
	const status = await manager.check(project.id);

	assert.equal(status.state, 'logged-in');
	assert.ok(String(status.savedAt) > String(before.session?.savedAt));
	assert.ok(expired.session);
});

test('closing the window before logging in saves nothing', { skip }, async (t) => {
	const { store, project, events, browsers, manager } = await setup(t);

	await manager.start(project.id);
	await waitFor(events, 'waiting');
	// Give the watcher a look at the login form first.
	await new Promise((resolve) => setTimeout(resolve, 700));
	await browsers[0]?.close();

	await waitFor(events, 'not-logged-in');
	assert.equal((await store.get(project.id))?.session, null);
	assert.equal(manager.activeProjectId(), null);
});

test('logging in through the form is detected', { skip }, async (t) => {
	const { store, project, events, browsers, manager } = await setup(t);

	await manager.start(project.id);
	await waitFor(events, 'waiting');

	const browser = browsers[0];

	assert.ok(browser);

	const page = browser.contexts()[0]?.pages()[0];

	assert.ok(page);
	await page.waitForSelector('input[type=password]');
	// A person takes a moment on the form; the app looks every 500 ms.
	await new Promise((resolve) => setTimeout(resolve, 700));
	await page.fill('input[name=user]', 'someone');
	await page.fill('input[type=password]', 'anything');
	await page.click('button[type=submit]');

	await waitFor(events, 'logged-in', 6000);

	const saved = await store.get(project.id);

	assert.equal(saved?.session?.origin, new URL(site.url).origin);

	const probe = await probeAddress({
		url: site.url,
		testAddress: site.url,
		storageStatePath: store.sessionPath(project.id),
	});

	assert.ok(probe.ok && !probe.loginPage);
});

test('a second login window is refused while one is open', { skip }, async (t) => {
	const { project, events, manager } = await setup(t);

	await manager.start(project.id);
	await waitFor(events, 'waiting');
	await manager.start(project.id);

	const error = await waitFor(events, 'error');

	assert.match(String(error.message), /already open/);
	assert.equal((await manager.check(project.id)).state, 'busy');
	await manager.cancel();
	await waitFor(events, 'not-logged-in');
});

test('starting twice at once opens one window', { skip }, async (t) => {
	const { project, events, browsers, manager } = await setup(t);

	await Promise.all([manager.start(project.id), manager.start(project.id)]);
	await waitFor(events, 'waiting');
	await waitFor(events, 'error');
	assert.equal(browsers.length, 1);
	await manager.cancel();
	assert.equal(browsers[0]?.isConnected(), false);
});

test('split one-digit boxes count as a one-time-code field', { skip }, async () => {
	const browser = await launchChromium(true);

	try {
		const page = await browser.newPage();
		const box = '<input type="text" maxlength="1">';

		await page.setContent(`<form>${box.repeat(6)}<button>Verify</button></form>`);
		assert.equal((await page.evaluate(probeLoginFields)).hasOneTimeCodeField, true);
		await page.setContent('<form><input type="text" maxlength="1"><input type="text"></form>');
		assert.equal((await page.evaluate(probeLoginFields)).hasOneTimeCodeField, false);
	} finally {
		await browser.close();
	}
});

test('a damaged session file is reported without its contents', { skip }, async (t) => {
	const { store, project, manager } = await setup(t);

	await store.writeSession(project.id, loggedInState(), new URL(site.url).origin);
	await writeFile(store.sessionPath(project.id), '{"cookies": [ SECRET-COOKIE-VALUE');

	const status = await manager.check(project.id);

	assert.equal(status.state, 'none');
	assert.match(String(status.message), /couldn't be read/);
	assert.doesNotMatch(String(status.message), /SECRET/);
	assert.equal((await store.get(project.id))?.session, null);
});

test('a check that fails reports an error instead of rejecting', { skip }, async (t) => {
	const { store, project, manager } = await setup(t);

	await store.writeSession(project.id, loggedInState(), new URL(site.url).origin);
	t.mock.method(store, 'get', async () => {
		throw new Error("Couldn't read the project list.");
	});

	const status = await manager.check(project.id);

	assert.equal(status.state, 'error');
	assert.match(String(status.message), /project list/);
});

test('a browser that fails right after starting is closed', { skip }, async (t) => {
	const { project, events, browsers, manager } = await setup(t, async (browser) => {
		browser.newContext = async () => {
			throw new Error('boom');
		};
	});

	await manager.start(project.id);

	const error = await waitFor(events, 'error');

	assert.match(String(error.message), /boom/);
	assert.equal(browsers[0]?.isConnected(), false);
	assert.equal(manager.activeProjectId(), null);
});
