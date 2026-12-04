import { defaultSettings } from '../../shared/settings-defaults.ts';
import type { AppSettings, RunUsage, UsageLine, UsageLive, UsageWarning } from '../../shared/types.ts';
import { createUsageHub } from '../usage.ts';
import type { UsageHub } from '../usage.ts';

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

/** A hub that follows nothing: for the managers' tests that are not about usage. */
export const noUsage: UsageHub = {
	async start() {
		const usage = (): RunUsage => ({ models: {}, turns: 0, tokens: 0, costUsd: 0, share: null, stopped: null });

		return {
			line: () => {},
			wrap: (run) => run,
			usage,
			stopped: () => null,
			plan: () => ({ start: null, end: null }),
			limitResetsAt: () => null,
			discard: () => {},
			finish: async () => usage(),
		};
	},

	latestPlan: async () => null,
};
