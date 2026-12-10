import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Browser, BrowserServer, Page } from 'playwright-core';
import { guardSentences } from '../../shared/guard-sentences.ts';
import type { Variant } from '../../shared/types.ts';
import { connectBrowser, isBrowserInstalled, launchBrowserServer } from '../browser.ts';
import { startLoginSite } from '../testing/login-site.ts';
import { startSsoSite } from '../testing/sso-site.ts';
import { openFlowContext } from './context.ts';
import type { GuardOptions, WriteRules } from './guards.ts';
import { writeDecision } from './guards.ts';

const skip = (await isBrowserInstalled()) ? false : 'Chromium for Playwright is not installed';
const defaultVariant: Variant = { name: 'default', width: 1440, theme: 'light', language: null };
const off: WriteRules = { allowFormSubmit: false, allowedWritePaths: [] };

let site: Awaited<ReturnType<typeof startLoginSite>>;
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

const request = (method: string, path: string, postData: string | null = null) => ({
	method,
	url: `http://127.0.0.1:3000${path}`,
	postData,
});
const graphql = (query: string) => JSON.stringify({ query });

test('writeDecision: reads pass and writes are blocked', () => {
	assert.equal(writeDecision(request('GET', '/api/offers'), off), 'allow');

	for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
		assert.equal(writeDecision(request(method, '/api/drafts/12'), off), 'block', method);
	}
});

test('writeDecision: allowed write paths are plain prefixes of the path', () => {
	const allow = (...allowedWritePaths: string[]) => ({ allowFormSubmit: false, allowedWritePaths });

	assert.equal(writeDecision(request('POST', '/api/search?q=1'), allow('/api/search')), 'allow');
	assert.equal(writeDecision(request('POST', '/api/searches'), allow('/api/search/')), 'block');
	// Strings that only look like a host, a pattern or a query widen nothing.
	assert.equal(
		writeDecision(request('POST', '/api/offers'), allow('//host/x', '/api/*', '/api/offers?a=1', '')),
		'block'
	);
	assert.equal(writeDecision(request('POST', '/other/../api/offers'), allow('/other')), 'block');
});

test('writeDecision: GraphQL queries pass, mutations and unreadable bodies do not', () => {
	for (const query of ['query { a }', '{ a }', '# note\nquery A { a }', 'fragment F on T { a }\nquery { ...F }']) {
		assert.equal(writeDecision(request('POST', '/graphql', graphql(query)), off), 'allow', query);
	}

	const blocked = [
		graphql('  mutation { a }'),
		graphql('query { a } mutation { b }'),
		graphql('# query\nmutation { a }'),
		JSON.stringify([{ query: 'query { a }' }, { query: 'mutation { a }' }]),
		JSON.stringify({ id: 'abc123' }),
		graphql('query { a'),
		'not json',
		'',
	];

	for (const body of blocked) {
		assert.equal(writeDecision(request('POST', '/graphql', body), off), 'block', body);
	}

	assert.equal(writeDecision(request('POST', '/graphql', null), off), 'block');
	assert.equal(
		writeDecision(request('POST', '/graphql', JSON.stringify([{ query: 'query { a }' }, { query: '{ b }' }])), off),
		'allow'
	);
});

test('writeDecision: with forms allowed nothing is blocked', () => {
	assert.equal(
		writeDecision(request('POST', '/api/offers'), { allowFormSubmit: true, allowedWritePaths: [] }),
		'allow'
	);
});

async function open(t: TestContext, rules: WriteRules = off, variant: Variant = defaultVariant) {
	assert.ok(browser);

	// The site is shared, so each test starts with an empty record of its writes.
	site.writes.length = 0;

	const guard: GuardOptions = { ...rules, base: site.url };
	const opened = await openFlowContext(browser, { variant, storageStatePath: null, guard });

	t.after(() => opened.context.close());

	return opened;
}

/** Waits for something that happens a moment after a click. */
async function eventually(check: () => boolean | Promise<boolean>) {
	for (let attempt = 0; attempt < 60; attempt++) {
		if (await check()) return;

		await new Promise((resolve) => setTimeout(resolve, 50));
	}

	assert.fail('Did not happen in time');
}

const settle = (page: Page) => page.waitForTimeout(400);

test('write requests are blocked, counted and never reach the site', { skip }, async (t) => {
	const { page, guard } = await open(t);

	await page.goto(`${site.url}offers`);
	await page.getByRole('button', { name: 'Save draft' }).click();
	await page.getByRole('button', { name: 'Save draft' }).click();
	await page.getByRole('button', { name: 'Archive' }).click();
	await settle(page);

	assert.deepEqual(site.writes, []);
	assert.deepEqual(guard.blockedWrites(), [
		{ method: 'POST', path: '/api/offers', count: 2 },
		{ method: 'POST', path: '/graphql', count: 1 },
	]);
});

test('reads through POST and GraphQL queries pass', { skip }, async (t) => {
	const { page, guard } = await open(t, { allowFormSubmit: false, allowedWritePaths: ['/api/search'] });

	await page.goto(`${site.url}offers`);
	await page.getByRole('button', { name: 'Search' }).click();
	await page.getByRole('button', { name: 'Load' }).click();
	await eventually(() => site.writes.length === 2);

	assert.deepEqual(site.writes.toSorted(), ['POST /api/search', 'POST /graphql']);
	assert.deepEqual(guard.blockedWrites(), []);
});

test("a form post, a beacon and a service worker can't write", { skip }, async (t) => {
	const { page, guard } = await open(t);

	await page.goto(`${site.url}offers/new`);
	await page.evaluate(() => document.querySelector('form')?.requestSubmit());
	await settle(page);
	await page.goto(`${site.url}offers`);
	await page.getByRole('button', { name: 'Beacon' }).click();
	await settle(page);

	assert.deepEqual(site.writes, []);
	assert.deepEqual(guard.blockedWrites(), [
		{ method: 'POST', path: '/api/offers', count: 1 },
		{ method: 'POST', path: '/api/track', count: 1 },
	]);

	// /sw.js writes to the site as soon as it installs, so the site would see it if the worker ran.
	const state = await page.evaluate(async () => {
		if (!navigator.serviceWorker) return 'unavailable';

		try {
			const registration = await navigator.serviceWorker.register('/sw.js');

			await new Promise((resolve) => setTimeout(resolve, 1000));

			return registration.active?.state ?? 'not active';
		} catch {
			return 'rejected';
		}
	});

	assert.notEqual(state, 'activated');
	assert.deepEqual(site.writes, []);
});

test('with forms allowed nothing is blocked', { skip }, async (t) => {
	const { page, guard } = await open(t, { allowFormSubmit: true, allowedWritePaths: [] });

	await page.goto(`${site.url}offers/new`);
	await page.evaluate(() => document.querySelector('form')?.requestSubmit());
	await page.waitForURL(/\/api\/offers$/);
	await page.goto(`${site.url}offers`);
	await page.getByRole('button', { name: 'Save draft' }).click();
	await page.getByRole('button', { name: 'Archive' }).click();
	await page.getByRole('button', { name: 'Beacon' }).click();
	await eventually(() => site.writes.length === 4);

	assert.deepEqual(site.writes.toSorted(), [
		'POST /api/offers',
		'POST /api/offers',
		'POST /api/track',
		'POST /graphql',
	]);
	assert.deepEqual(guard.blockedWrites(), []);
});

test('leaving the host is stopped, also through a redirect', { skip }, async (t) => {
	const { page, guard } = await open(t);
	const home = new URL(site.url);

	await page.goto(`${site.url}offers`);
	await page.getByRole('link', { name: 'Away', exact: true }).click();
	await eventually(() => new URL(page.url()).host === home.host);

	assert.match(guard.takeRefusal() ?? '', /another host/);
	assert.equal(guard.takeRefusal(), null);

	await page.getByRole('link', { name: 'Redirect away' }).click();
	await eventually(() => page.url() === `${site.url}offers`);
	await eventually(() => /another host/.test(guard.takeRefusal() ?? ''));

	assert.equal(page.url(), `${site.url}offers`);
});

test('pop-ups close, dialogs are dismissed with their text kept, downloads fail', { skip }, async (t) => {
	const { context, page, guard } = await open(t);

	await page.goto(`${site.url}offers`);
	await page.getByRole('button', { name: 'Popup' }).click();
	await eventually(() => context.pages().length === 1);

	await page.getByRole('button', { name: 'Alert' }).click();

	assert.deepEqual(guard.takeDialogs(), ['Saved']);
	assert.deepEqual(guard.takeDialogs(), []);

	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('link', { name: 'Download' }).click(),
	]);

	assert.notEqual(await download.failure(), null);
});

/** A flow context on the app of `startSsoSite`, whose test address is `address` on it. */
async function openSso(t: TestContext, address = '') {
	assert.ok(browser);

	const sso = await startSsoSite();

	t.after(() => sso.close());

	const opened = await openFlowContext(browser, {
		variant: defaultVariant,
		storageStatePath: null,
		guard: { ...off, base: `${sso.url}${address}` },
	});

	t.after(() => opened.context.close());

	return { ...opened, sso };
}

const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));

test('a page that keeps redirecting off host is recovered once, then left on about:blank', { skip }, async (t) => {
	// The test address itself sends the page to the identity provider, as an app does once its session
	// is gone, and the provider's page sends it straight back.
	const { page, guard, sso } = await openSso(t, 'loop');

	await page.goto(`${sso.url}loop`).catch(() => undefined);
	// The guard's own way back also goes through about:blank, so wait for the second landing first.
	await eventually(() => sso.idpRequests.length === 2);
	await eventually(() => page.url() === 'about:blank');
	await delay(1000);

	assert.deepEqual(sso.idpRequests, ['GET /bounce', 'GET /bounce']);
	assert.equal(page.url(), 'about:blank');
	assert.equal(guard.takeRefusal(), guardSentences.offHost);
});

test('a refusal taken while the guard brings a page back starts no second round', { skip }, async (t) => {
	// The test address sends the page to the identity provider after 1 s, so the guard's way back
	// (back to about:blank, then the test address) is still running when the refusal is taken.
	const { page, guard, sso } = await openSso(t, 'slow-dash');

	await page.goto(`${sso.url}dash`).catch(() => undefined);
	await eventually(() => sso.idpRequests.length === 1);
	await delay(300);
	assert.equal(guard.takeRefusal(), guardSentences.offHost);

	// The way back lands on the provider again: that is the same round, so the page is held.
	await eventually(() => sso.idpRequests.length === 2);
	await eventually(() => page.url() === 'about:blank');
	await delay(1500);

	assert.deepEqual(sso.idpRequests, ['GET /login', 'GET /login']);
	assert.equal(page.url(), 'about:blank');
	assert.equal(guard.takeRefusal(), guardSentences.offHost);
});

test('a second landing on another host before the refusal is taken is not brought back', { skip }, async (t) => {
	const { page, guard, sso } = await openSso(t);

	await page.goto(`${sso.url}start`);
	await page.getByRole('link', { name: 'Dashboard' }).click();
	await eventually(() => page.url() === `${sso.url}start`);
	await page.getByRole('link', { name: 'Dashboard' }).click();
	await eventually(() => page.url() === 'about:blank');
	await delay(500);

	assert.equal(page.url(), 'about:blank');
	assert.deepEqual(sso.idpRequests, ['GET /login', 'GET /login']);
	assert.equal(guard.takeRefusal(), guardSentences.offHost);

	// Once taken, the next landing is brought back again.
	await page.goto(`${sso.url}start`);
	await page.getByRole('link', { name: 'Dashboard' }).click();
	await eventually(() => page.url() === `${sso.url}start`);
	assert.equal(guard.takeRefusal(), guardSentences.offHost);
});

test('a pop-up is closed and the click that opened it is refused', { skip }, async (t) => {
	const { context, page, guard } = await open(t);

	await page.goto(`${site.url}offers`);
	assert.equal(guard.takeRefusal(), null);
	await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Popup' }).click()]);
	await eventually(() => context.pages().length === 1);

	assert.equal(guard.takeRefusal(), guardSentences.popup);
	assert.equal(context.pages()[0], page);
});

test("a pop-up's first request to another host never leaves the browser", { skip }, async (t) => {
	const { context, page, guard, sso } = await openSso(t);

	await page.goto(`${sso.url}window`);
	await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'New window' }).click()]);
	await eventually(() => context.pages().length === 1);
	await delay(500);

	assert.deepEqual(sso.idpRequests, []);
	assert.equal(guard.takeRefusal(), guardSentences.popup);
});

test('the variant sets size, theme and language', { skip }, async (t) => {
	const { page } = await open(t, off, { name: 'x', width: 390, theme: 'dark', language: 'hr' });

	await page.goto(`${site.url}prefs`);

	assert.equal(await page.evaluate(() => innerWidth), 390);

	const text = await page.locator('body').innerText();

	assert.match(text, /Theme: dark/);
	assert.match(text, /Language: hr/);
});

test('status follows the main document', { skip }, async (t) => {
	const { page, guard } = await open(t);

	assert.equal(guard.status(), 0);
	await page.goto(`${site.url}offers/42`);
	assert.equal(guard.status(), 200);
	await page.goto(`${site.url}down`);
	assert.equal(guard.status(), 503);
});

test('an open guard lets a write and another host pass, and a closed one refuses them again', { skip }, async (t) => {
	const { page, guard } = await open(t);
	const home = new URL(site.url);

	await page.goto(`${site.url}offers`);
	guard.setOpen(true);

	await page.getByRole('button', { name: 'Save draft' }).click();
	await eventually(() => site.writes.includes('POST /api/offers'));

	assert.deepEqual(guard.blockedWrites(), []);

	await page.getByRole('link', { name: 'Away', exact: true }).click();
	await eventually(() => new URL(page.url()).host !== home.host);
	await delay(500);

	assert.notEqual(new URL(page.url()).host, home.host);

	await page.goto(`${site.url}offers`);
	guard.setOpen(false);
	site.writes.length = 0;

	await page.getByRole('button', { name: 'Save draft' }).click();
	await settle(page);

	assert.deepEqual(site.writes, []);
	assert.deepEqual(guard.blockedWrites(), [{ method: 'POST', path: '/api/offers', count: 1 }]);

	await page.getByRole('link', { name: 'Away', exact: true }).click();
	await eventually(() => new URL(page.url()).host === home.host);
	await eventually(() => guard.takeRefusal() === guardSentences.offHost);
});

test('closing the guard forgets what happened while it was open', { skip }, async (t) => {
	const { page, guard } = await open(t);

	// A refusal and a landing on another host from before the turn are forgotten too.
	await page.goto(`${site.url}offers`);
	await page.getByRole('link', { name: 'Away', exact: true }).click();
	await eventually(() => new URL(page.url()).host === new URL(site.url).host);

	guard.setOpen(true);
	await page.getByRole('link', { name: 'Away', exact: true }).click();
	await eventually(() => new URL(page.url()).host !== new URL(site.url).host);
	await delay(500);

	guard.setOpen(false);

	assert.equal(guard.takeRefusal(), null);
	assert.deepEqual(guard.blockedWrites(), []);
});

test('a new tab opened while the guard is open stays open', { skip }, async (t) => {
	const { context, page, guard } = await open(t);

	await page.goto(`${site.url}offers`);
	guard.setOpen(true);
	await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Popup' }).click()]);
	await delay(500);

	assert.equal(context.pages().length, 2);
	assert.equal(guard.takeRefusal(), null);
});

test('a dialog the designer left open is dismissed when the guard is closed again', { skip }, async (t) => {
	const { page, guard } = await open(t);

	await page.goto(`${site.url}offers`);
	guard.setOpen(true);
	// An alert that nobody answers holds the page's script.
	await page.evaluate(() => void setTimeout(() => alert('Saved'), 0));
	await delay(300);
	guard.setOpen(false);

	const answered = await Promise.race([page.evaluate(() => 1), delay(3000).then(() => 'held')]);

	assert.equal(answered, 1);
});
