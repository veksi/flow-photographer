import type { Browser } from 'playwright-core';
import type { RecipeStep } from '../../shared/types.ts';
import { openFlowContext } from './context.ts';
import type { FlowContext } from './context.ts';
import { playSteps } from './replay.ts';
import type { PlayOptions } from './replay.ts';

/**
 * A visible browser's flow context on the page the steps lead to. `inexact`: playing them did not go
 * through, so the window may not be exactly where the run stopped. A browser that opens no context is closed.
 */
export async function openVisible(options: {
	launch: () => Promise<Browser>;
	context: Parameters<typeof openFlowContext>[1];
	steps: RecipeStep[];
	play: Omit<PlayOptions, 'guard' | 'settle'>;
}): Promise<{ browser: Browser; flow: FlowContext; inexact: boolean }> {
	const browser = await options.launch();

	try {
		const flow = await openFlowContext(browser, options.context);
		const played =
			options.steps.length === 0
				? { ok: true }
				: await playSteps(flow.page, options.steps, { ...options.play, guard: flow.guard, settle: flow.settle }).catch(
						() => ({ ok: false })
					);

		return { browser, flow, inexact: !played.ok };
	} catch (error) {
		await browser.close().catch(() => undefined);

		throw error;
	}
}
