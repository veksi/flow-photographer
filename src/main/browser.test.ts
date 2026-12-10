import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Browser, LaunchOptions } from 'playwright-core';
import { chromium } from 'playwright-core';
import { isBrowserInstalled, launchBrowserServer, launchChromium, launchVisibleChromium } from './browser.ts';
import { maskedScreenshot } from './capture-tools/mask.ts';
import { compareImages } from './compare-images.ts';
import { startLoginSite } from './testing/login-site.ts';

/** The options each launch gives Playwright, with nothing started. */
async function launchOptions() {
	const calls: { how: 'launch' | 'launchServer'; options: LaunchOptions }[] = [];
	const original = { launch: chromium.launch, launchServer: chromium.launchServer };

	chromium.launch = (async (options: LaunchOptions) => {
		calls.push({ how: 'launch', options });

		return { close: async () => undefined };
	}) as unknown as typeof chromium.launch;
	chromium.launchServer = (async (options: LaunchOptions) => {
		calls.push({ how: 'launchServer', options });

		return { close: async () => undefined };
	}) as unknown as typeof chromium.launchServer;

	try {
		await launchChromium(true);
		await launchVisibleChromium();
		await launchBrowserServer();
	} finally {
		chromium.launch = original.launch;
		chromium.launchServer = original.launchServer;
	}

	const [hidden, visible, server] = calls.map((call) => call.options);

	assert.ok(hidden && visible && server);

	return { hidden, visible, server };
}

test('the visible browser launches with the hidden one’s arguments, apart from the window', async () => {
	const { hidden, visible, server } = await launchOptions();
	const { headless: visibleHeadless, args, ...visibleRest } = visible;
	const { headless: hiddenHeadless, ...hiddenRest } = hidden;
	const {
		headless: serverHeadless,
		host,
		port,
		...serverRest
	} = server as LaunchOptions & { host?: string; port?: number };

	assert.equal(visibleHeadless, false);
	assert.equal(hiddenHeadless, true);
	assert.equal(serverHeadless, true);
	assert.equal(host, '127.0.0.1');
	assert.equal(port, 0);
	// The same build, the same everything else.
	assert.deepEqual(visibleRest, hiddenRest);
	assert.deepEqual(serverRest, hiddenRest);
	// Headless hides scrollbars and has a page scale of 1 by itself; the window is told to.
	assert.deepEqual(args, ['--hide-scrollbars', '--force-device-scale-factor=1']);
	assert.equal(hidden.args, undefined);
	assert.equal(server.args, undefined);
});

const pictureSkip =
	process.env['FLOW_VISIBLE_TEST'] !== '1'
		? 'Set FLOW_VISIBLE_TEST=1 to run this test: it opens a window'
		: (await isBrowserInstalled())
			? false
			: 'Chromium for Playwright is not installed';

/** A PNG's width and height. */
const sizeOf = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

test('the visible browser takes the same picture of a page as the hidden one', { skip: pictureSkip }, async (t) => {
	const site = await startLoginSite();
	const browsers: Browser[] = [];

	t.after(async () => {
		await Promise.all(browsers.map((open) => open.close().catch(() => undefined)));
		await site.close();
	});

	const nothing = { detectors: { card: false, iban: false, email: false, phone: false }, selectors: [] };
	const pictureIn = async (browser: Browser, path: string) => {
		browsers.push(browser);

		// The same context a flow's page is made in (`openFlowContext`).
		const context = await browser.newContext({
			viewport: { width: 1440, height: 900 },
			colorScheme: 'light',
			reducedMotion: 'reduce',
			serviceWorkers: 'block',
		});
		const page = await context.newPage();

		await page.goto(`${site.url}${path}`, { waitUntil: 'load' });

		return (await maskedScreenshot(page, nothing)).png;
	};
	const hidden = await launchChromium(true);
	const visible = await launchVisibleChromium();

	for (const path of ['offers', 'people', 'entry/tokAbCdEfGh']) {
		const first = await pictureIn(hidden, path);
		const second = await pictureIn(visible, path);

		assert.deepEqual(sizeOf(second), sizeOf(first), `${path}: the same size`);

		// Pixel for pixel: the bytes of a PNG may differ by how it was packed.
		const comparison = compareImages(first, second);

		assert.equal(comparison.changedShare, 0, `${path}: ${JSON.stringify({ ...comparison, diff: null })}`);
	}
});
