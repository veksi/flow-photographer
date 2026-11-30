import type { Browser, BrowserContext, Page } from 'playwright-core';
import type { Variant } from '../../shared/types.ts';
import { installGuards } from './guards.ts';
import type { Guard, GuardOptions } from './guards.ts';

/**
 * A browser context for one pass over a flow: the variant's size, theme and language, a saved
 * session if there is one, and the guards. Everything that could write, open or save something
 * on its own is off: service workers, downloads, animations.
 */
export async function openFlowContext(
	browser: Browser,
	options: { variant: Variant; storageStatePath: string | null; guard: GuardOptions }
): Promise<{ context: BrowserContext; page: Page; guard: Guard }> {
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

		guard.attach(page);

		return { context, page, guard };
	} catch (error) {
		await context.close().catch(() => undefined);

		throw error;
	}
}
