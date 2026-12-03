import type { AppSettings } from './types.ts';

/** The app's settings before the designer changes any: cheap models where they do the job. Shared, so the settings page can mark and restore them. */
export const defaultSettings: AppSettings = {
	version: 1,
	models: { scan: 'sonnet', capture: 'sonnet', explain: 'haiku', review: 'sonnet', figma: 'haiku' },
	opusRetry: true,
	warnRunPercent: 10,
	warnPlanPercent: 80,
	stopRunPercent: 40,
	stopEnabled: true,
};
