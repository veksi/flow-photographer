import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Browser } from 'playwright-core';
import type { LoginEvent } from '../shared/types.ts';
import { isBrowserInstalled, launchChromium } from './browser.ts';
import { probeLoginFields } from './login-page.ts';
import { createLoginManager } from './login.ts';
import { probeAddress } from './probe.ts';
import { createProjectStore } from './projects.ts';
import { loggedInState, startLoginSite } from './testing/login-site.ts';

const skip = (await isBrowserInstalled()) ? false : 'Chromium for Playwright is not installed';
let site: Awaited<ReturnType<typeof startLoginSite>>;

before(async () => {
	site = await startLoginSite();
});
after(() => site?.close());

async function tempDir() {
	return mkdtemp(path.join(tmpdir(), 'flow-login-'));
}

/** @param tamper Changes each launched browser, to simulate failures. */
async function setup(t: TestContext, tamper?: (browser: Browser) => Promise<void>) {
	const root = await tempDir();
	const dataDir = path.join(root, 'data');

	await mkdir(dataDir);

	const store = createProjectStore({ dataDir, picturesDir: root });
	const result = await store.save({ name: 'Local site', testAddress: site.url });

	assert.ok(result.ok);

	const events: LoginEvent[] = [];
	const browsers: Browser[] = [];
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

async function waitFor(events: LoginEvent[], state: LoginEvent['state'], timeoutMs = 4000) {
	const start = Date.now();

	while (Date.now() - start < timeoutMs) {
		const event = events.find((e) => e.state === state);

		if (event) return event;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	assert.fail(`No ${state} event; got ${JSON.stringify(events)}`);
}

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
		// Autocomplete tokens are read from the attribute, whatever their case, also when they are not a valid list.
		await page.setContent('<form><input type="text" autocomplete="One-Time-Code Off"><input type="text"></form>');
		assert.equal((await page.evaluate(probeLoginFields)).hasOneTimeCodeField, true);
	} finally {
		await browser.close();
	}
});

test(
	'a code field without type=password is a login page, in the document or an open shadow root',
	{ skip },
	async () => {
		const browser = await launchChromium(true);

		try {
			const page = await browser.newPage();
			const hasCode = async () => (await page.evaluate(probeLoginFields)).hasOneTimeCodeField;

			await page.setContent('<input type="text" maxlength="6" name="otp">');
			assert.equal(await hasCode(), true);
			await page.setContent('<form><input type="tel" maxlength="6" placeholder="Code"></form>');
			assert.equal(await hasCode(), true);
			// A postcode among the other fields of an address form is not a code.
			await page.setContent(
				'<form>' +
					['first', 'last', 'street', 'city', 'state'].map((name) => `<input type="text" name="${name}">`).join('') +
					'<input type="text" maxlength="5" name="postcode"></form>'
			);
			assert.equal(await hasCode(), false);
			await page.setContent('<input type="text" maxlength="6" name="nickname">');
			assert.equal(await hasCode(), false);
			await page.setContent('<div id="host"></div>');
			await page.evaluate(() => {
				const root = document.querySelector('#host')?.attachShadow({ mode: 'open' });

				if (root) root.innerHTML = '<form><input type="text" name="user"><input type="password" name="pass"></form>';
			});
			assert.deepEqual(await page.evaluate(probeLoginFields), { hasPasswordField: true, hasOneTimeCodeField: false });
			await page.evaluate(() => {
				const root = document.querySelector('#host')?.shadowRoot;

				if (root) root.innerHTML = '<input type="tel" maxlength="6" name="otp">';
			});
			assert.deepEqual(await page.evaluate(probeLoginFields), { hasPasswordField: false, hasOneTimeCodeField: true });
		} finally {
			await browser.close();
		}
	}
);

test('the field count decides whether a code-like field is a code field', { skip }, async () => {
	const browser = await launchChromium(true);

	try {
		const page = await browser.newPage();
		const hasCode = async () => (await page.evaluate(probeLoginFields)).hasOneTimeCodeField;
		const code = '<input type="text" maxlength="6" name="zip-code">';
		const text = (name: string) => `<input type="text" name="${name}">`;
		const names = ['first', 'last', 'street', 'city'];

		await page.setContent(`<form>${text('first')}${code}</form>`);
		assert.equal(await hasCode(), true);
		await page.setContent(`<form>${[...names, 'state'].map(text).join('')}${code}</form>`);
		assert.equal(await hasCode(), false);
		// Without a form, the fields of the whole page are counted.
		await page.setContent(`${text('first')}${code}`);
		assert.equal(await hasCode(), true);
		await page.setContent(`${names.map(text).join('')}${code}`);
		assert.equal(await hasCode(), false);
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

test('a check on an environment that is down never reports logged-in', { skip }, async (t) => {
	const { store, manager } = await setup(t);
	const down = await store.save({ name: 'Down site', testAddress: `${site.url}down` });

	assert.ok(down.ok);
	await store.writeSession(down.project.id, loggedInState(), new URL(site.url).origin);

	const status = await manager.check(down.project.id);

	assert.equal(status.state, 'unreachable');
	assert.match(String(status.message), /503/);
});

test('a login that cannot start frees the way for the next one', { skip }, async (t) => {
	const { store, project, events, manager } = await setup(t);
	const get = t.mock.method(store, 'get', async () => {
		throw new Error("Couldn't read the project list.");
	});

	await manager.start(project.id);
	assert.match(
		String((await waitFor(events, 'error')).message),
		/Couldn't start the login: Couldn't read the project list/
	);
	assert.equal(manager.activeProjectId(), null);

	get.mock.restore();
	await manager.start(project.id);
	await waitFor(events, 'waiting');
	assert.equal(manager.activeProjectId(), project.id);
});

test('cancelling while the browser is still starting opens no login window', { skip }, async (t) => {
	let launched: () => void = () => undefined;
	let release: () => void = () => undefined;
	const launching = new Promise<void>((resolve) => {
		launched = resolve;
	});
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const { project, events, browsers, manager } = await setup(t, async () => {
		launched();
		await gate;
	});
	const starting = manager.start(project.id);

	await launching;
	await manager.cancel();
	release();
	await starting;

	assert.deepEqual(
		events.map((event) => event.state),
		['not-logged-in']
	);
	assert.equal(browsers[0]?.isConnected(), false);
	assert.equal(manager.activeProjectId(), null);
});

test('a login finished after the project moved to another address is not saved', { skip }, async (t) => {
	const { store, project, events, manager } = await setup(t);

	await manager.start(project.id);
	await waitFor(events, 'waiting');
	assert.ok((await store.save({ id: project.id, name: project.name, testAddress: 'http://localhost:9/' })).ok);
	await manager.confirm();

	assert.match(String((await waitFor(events, 'error')).message), /address changed/);
	assert.equal((await store.get(project.id))?.session, null);
	assert.equal(manager.activeProjectId(), null);
});

test('a check whose project moved to a new address during the probe answers for the new one', { skip }, async (t) => {
	let arrived: () => void = () => undefined;
	let release: () => void = () => undefined;
	const requested = new Promise<void>((resolve) => {
		arrived = resolve;
	});
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	// `/old` is a login page that answers once the test lets it; `/new` is a plain page.
	const server = createServer((request, response) => {
		response.setHeader('Content-Type', 'text/html');

		if (request.url === '/old') {
			arrived();
			void gate.then(() => response.end('<!doctype html><title>Old</title><input type="password">'));
		} else if (request.url === '/new') {
			response.end('<!doctype html><title>New</title><h1>New</h1>');
		} else {
			response.statusCode = 404;
			response.end('missing');
		}
	});

	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	t.after(() => {
		release();
		server.closeAllConnections();
		server.close();
	});

	const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
	const { store, project, manager } = await setup(t);

	assert.ok((await store.save({ id: project.id, name: project.name, testAddress: `${base}/old` })).ok);
	await store.writeSession(project.id, { cookies: [], origins: [] }, base);

	const checking = manager.check(project.id);

	await requested;
	// The same host keeps the login; only the address changes while the old page is still loading.
	assert.ok((await store.save({ id: project.id, name: project.name, testAddress: `${base}/new` })).ok);
	release();

	assert.equal((await checking).state, 'logged-in');
});
