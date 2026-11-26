import { access } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { run } from './run.js';
import { appRoot } from './updater.js';

/**
 * Playwright's own Chromium, used for the login window and session checks. It is downloaded once
 * per Mac (about 150 MB) into Playwright's cache, by the setup check's Install button.
 */

/** @returns {Promise<boolean>} */
export async function isBrowserInstalled() {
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

/** @param {boolean} headless */
export function launchChromium(headless) {
	return chromium.launch({ headless, channel: 'chromium' });
}
