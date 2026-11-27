import type { Browser, BrowserContext } from 'playwright-core';
import { launchChromium, viewport } from './browser.ts';
import type { Launch } from './browser.ts';
import { isLoginPage, probeLoginFields } from './login-page.ts';
import type { StorageState } from './projects.ts';

/**
 * Looking at an address without touching it: open it headless, with a saved session or a clean
 * browser, and say whether it landed on a login page. Never types or clicks. Used by the session
 * check and by the scan.
 */

export type ProbeResult =
	| { ok: true; loginPage: boolean; url: string; origin: string; state: StorageState }
	| { ok: false; message: string };

export type Prober = ReturnType<typeof createProber>;

interface ProbeTarget {
	url: string;
	/** The project's address: a page on another host counts as a login page. */
	testAddress: string;
	/** A saved session to open the page with, or null for a clean browser. */
	storageStatePath: string | null;
}

const loadTimeoutMs = 10_000;
const settleTimeoutMs = 5000;

export const firstLine = (error: unknown) =>
	(error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';

/**
 * Looks at several addresses with one browser, which starts with the first look. Each look gets its
 * own cookies. Close it when done.
 */
export function createProber(launch: Launch = launchChromium) {
	let browser: Promise<Browser> | undefined;

	/** A browser that failed to start is forgotten, so the next look starts a new one. */
	function open(): Promise<Browser> {
		browser ??= launch(true).catch((error) => {
			browser = undefined;
			throw error;
		});

		return browser;
	}

	return {
		async probe({ url, testAddress, storageStatePath }: ProbeTarget): Promise<ProbeResult> {
			let context: BrowserContext | undefined;

			try {
				context = await (await open()).newContext({ viewport, storageState: storageStatePath ?? undefined });

				const page = await context.newPage();
				const response = await page.goto(url, { waitUntil: 'load', timeout: loadTimeoutMs });

				await page.waitForLoadState('networkidle', { timeout: settleTimeoutMs }).catch(() => undefined);

				// A late redirect can destroy the page mid-look; look once more after it loads.
				const fields = await page.evaluate(probeLoginFields).catch(async () => {
					await page.waitForLoadState('load', { timeout: loadTimeoutMs });

					return page.evaluate(probeLoginFields);
				});
				const finalUrl = page.url();
				const status = response?.status() ?? 0;

				// An error page has no login form either: without this, a site that is down would pass for the app.
				if (status >= 400 && !fields.hasPasswordField && !fields.hasOneTimeCodeField) {
					return {
						ok: false,
						message: `The address answered with an error (${status}). Check the address, and whether it needs VPN.`,
					};
				}

				return {
					ok: true,
					loginPage: isLoginPage({ url: finalUrl, ...fields }, testAddress),
					url: finalUrl,
					origin: new URL(finalUrl).origin,
					state: await context.storageState({ indexedDB: true }),
				};
			} catch (error) {
				return { ok: false, message: `${firstLine(error)} Check the address, and whether it needs VPN.` };
			} finally {
				await context?.close().catch(() => undefined);
			}
		},

		/** Closes the browser, also one that is still starting. A look in progress ends as unreachable. */
		async close(): Promise<void> {
			const started = await browser?.catch(() => undefined);

			await started?.close().catch(() => undefined);
		},
	};
}

/** One look, in a browser of its own. */
export async function probeAddress(target: ProbeTarget, launch: Launch = launchChromium): Promise<ProbeResult> {
	const prober = createProber(launch);

	try {
		return await prober.probe(target);
	} finally {
		await prober.close();
	}
}
