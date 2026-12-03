import type { AppSettings, UsageLine, UsageLive, UsageWarning } from '../../shared/types.ts';
import { defaultSettings } from '../settings.ts';
import { createUsageHub } from '../usage.ts';

/** The real usage hub over a log kept in memory, with everything it sends kept in lists. */
export function memoryHub(settings: Partial<AppSettings> = {}) {
	const lines: UsageLine[] = [];
	const live: UsageLive[] = [];
	const warnings: UsageWarning[] = [];
	const hub = createUsageHub({
		settings: async () => ({ ...defaultSettings, ...settings }),
		store: {
			append: async (line) => void lines.push(line),
			report: async () => {
				throw new Error('The memory hub has no report.');
			},
			latestPlan: async () => null,
		},
		emitLive: (event) => live.push(event),
		emitWarning: (warning) => warnings.push(warning),
		notify: () => {},
		now: () => new Date().toISOString(),
	});

	return { hub, lines, live, warnings };
}
