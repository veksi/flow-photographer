import type { Browser, BrowserContext, Page, Request } from 'playwright-core';
import type { Variant } from '../../shared/types.ts';
import { installGuards } from './guards.ts';
import type { Guard, GuardOptions } from './guards.ts';

/** The page's load gets this long. */
const loadTimeoutMs = 10_000;
/** A page counts as settled after this long with no request in flight, or after `settleMaxMs`. */
const quietMs = 500;
const settleMaxMs = 5000;

const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));

export interface FlowContext {
	context: BrowserContext;
	page: Page;
	guard: Guard;
	/**
	 * Waits until the page has loaded and no request has been in flight for a moment (at most a few
	 * seconds), so data a step fetches is on the page. Unlike a load state, it also waits after a
	 * client-side route change, which loads no new document.
	 */
	settle: () => Promise<void>;
}

/**
 * A browser context for one pass over a flow: the variant's size, theme and language, a saved
 * session if there is one, and the guards. Everything that could write, open or save something
 * on its own is off: service workers, downloads, animations.
 */
export async function openFlowContext(
	browser: Browser,
	options: { variant: Variant; storageStatePath: string | null; guard: GuardOptions }
): Promise<FlowContext> {
	const { variant, storageStatePath } = options;
	const language = variant.language;
	const context = await browser.newContext({
		viewport: { width: variant.width, height: 900 },
		colorScheme: variant.theme,
		...(language ? { locale: language, extraHTTPHeaders: { 'Accept-Language': language } } : {}),
		reducedMotion: 'reduce',
		serviceWorkers: 'block',
		acceptDownloads: false,
		storageState: storageStatePath ?? undefined,
	});

	try {
		const guard = await installGuards(context, options.guard);
		const page = await context.newPage();
		const inFlight = new Set<Request>();

		guard.attach(page);
		page.on('request', (request) => inFlight.add(request));
		page.on('requestfinished', (request) => inFlight.delete(request));
		page.on('requestfailed', (request) => inFlight.delete(request));

		async function settle(): Promise<void> {
			await page.waitForLoadState('load', { timeout: loadTimeoutMs }).catch(() => undefined);

			const deadline = Date.now() + settleMaxMs;
			let quietSince = Date.now();

			while (Date.now() < deadline && !page.isClosed()) {
				if (inFlight.size > 0) quietSince = Date.now();
				else if (Date.now() - quietSince >= quietMs) break;

				await delay(50);
			}

			await page.waitForLoadState('load', { timeout: loadTimeoutMs }).catch(() => undefined);
		}

		return { context, page, guard, settle };
	} catch (error) {
		await context.close().catch(() => undefined);

		throw error;
	}
}
