import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Browser } from 'playwright-core';
import { isBrowserInstalled, launchChromium } from './browser.ts';
import { createProber, probeAddress } from './probe.ts';
import { loggedInState, startLoginSite } from './testing/login-site.ts';

const skip = (await isBrowserInstalled()) ? false : 'Chromium for Playwright is not installed';
let site: Awaited<ReturnType<typeof startLoginSite>>;

before(async () => {
	site = await startLoginSite();
});
after(() => site?.close());

test('probeAddress without a session lands on the login page', { skip }, async () => {
	const result = await probeAddress({ url: site.url, testAddress: site.url, storageStatePath: null });

	assert.ok(result.ok);
	assert.equal(result.loginPage, true);
	assert.equal(result.url, `${site.url}login`);
});

test('probeAddress with a session lands on the app', { skip }, async () => {
	const file = path.join(await mkdtemp(path.join(tmpdir(), 'flow-probe-')), 'state.json');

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

test('probeAddress treats an error page as unreachable, not as the app', { skip }, async () => {
	const result = await probeAddress({ url: `${site.url}down`, testAddress: site.url, storageStatePath: null });

	assert.equal(result.ok, false);
	assert.match(String(!result.ok && result.message), /503/);
});

test('probeAddress closes its browser', { skip }, async () => {
	const browsers: Browser[] = [];

	await probeAddress({ url: site.url, testAddress: site.url, storageStatePath: null }, async (headless) => {
		browsers.push(await launchChromium(headless));

		return browsers[0] as Browser;
	});

	assert.equal(browsers[0]?.isConnected(), false);
});

test('a prober looks at several addresses in one browser, each without the cookies of the last', { skip }, async () => {
	const browsers: Browser[] = [];
	const prober = createProber(async (headless) => {
		const browser = await launchChromium(headless);

		browsers.push(browser);

		return browser;
	});
	const file = path.join(await mkdtemp(path.join(tmpdir(), 'flow-probe-')), 'state.json');

	await writeFile(file, JSON.stringify(loggedInState()));

	const withSession = await prober.probe({ url: `${site.url}app`, testAddress: site.url, storageStatePath: file });
	const without = await prober.probe({ url: `${site.url}app`, testAddress: site.url, storageStatePath: null });

	assert.equal(browsers.length, 1);
	assert.ok(withSession.ok && !withSession.loginPage);
	assert.ok(without.ok && without.loginPage, "the second look must not reuse the first one's session");
	assert.equal(browsers[0]?.contexts().length, 0, 'each look closes its own context');

	await prober.close();
	assert.equal(browsers[0]?.isConnected(), false);
});

test('a prober whose browser could not start reports it, and starts one for the next look', { skip }, async () => {
	let attempts = 0;
	const prober = createProber(async (headless) => {
		attempts += 1;
		if (attempts === 1) throw new Error('no display');

		return launchChromium(headless);
	});
	const first = await prober.probe({ url: site.url, testAddress: site.url, storageStatePath: null });
	const second = await prober.probe({ url: site.url, testAddress: site.url, storageStatePath: null });

	await prober.close();
	assert.match(String(!first.ok && first.message), /no display/);
	assert.ok(second.ok);
});
