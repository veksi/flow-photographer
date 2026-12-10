import { access } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import type { Browser, BrowserServer } from 'playwright-core';
import { run } from './run.ts';
import { appRoot } from './updater.ts';

/**
 * Playwright's own Chromium, used for the login window and session checks. It is downloaded once
 * per Mac (about 150 MB) into Playwright's cache, by the setup check's Install button.
 */

/** Starts a browser; tests pass their own. */
export type Launch = (headless: boolean) => Promise<Browser>;

/** The window size of the login window and of every headless look at a page. */
export const viewport = { width: 1440, height: 900 };

export async function isBrowserInstalled(): Promise<boolean> {
	try {
		await access(chromium.executablePath());

		return true;
	} catch {
		return false;
	}
}

/**
 * Downloads Chromium with Playwright's own command. `--no-shell` skips the separate headless build:
 * the `chromium` channel runs the full browser headless too.
 */
export function installBrowser() {
	const cli = path.join(appRoot, 'node_modules', 'playwright-core', 'cli.js');

	return run('node', [cli, 'install', '--no-shell', 'chromium'], { timeoutMs: 15 * 60_000 });
}

export function launchChromium(headless: boolean): Promise<Browser> {
	return chromium.launch({ headless, channel: 'chromium' });
}

/**
 * The browser a designer does a step by hand in: the same build as the hidden one, with a window.
 * Scrollbars are hidden, and the page scale is 1 whatever the screen is (on a Retina one, text sits on other
 * pixels otherwise), so a screenshot taken in it is the same as one taken headless.
 */
export function launchVisibleChromium(): Promise<Browser> {
	return chromium.launch({
		headless: false,
		channel: 'chromium',
		args: ['--hide-scrollbars', '--force-device-scale-factor=1'],
	});
}

/**
 * A browser other processes can connect to, for a run that takes screenshots. It listens on
 * 127.0.0.1 only, on a free port, under an unguessable path. Whoever has the endpoint controls the
 * browser, so it goes only through env and is never logged.
 */
export function launchBrowserServer(): Promise<BrowserServer> {
	return chromium.launchServer({ headless: true, channel: 'chromium', host: '127.0.0.1', port: 0 });
}

export function connectBrowser(endpoint: string): Promise<Browser> {
	return chromium.connect(endpoint);
}
