import type { ModelTokens, RunJob, RunOutcome } from '../../../shared/types.ts';

/** A run's job as the usage page and the warnings name it. */
export const jobLabels: Record<RunJob, string> = { scan: 'Scan', capture: 'Screenshots', review: 'Comparison' };

export const outcomeLabels: Record<RunOutcome, string> = {
	done: 'Done',
	failed: 'Failed',
	cancelled: 'Cancelled',
	stopped: 'Stopped',
	limit: 'Limit reached',
};

/** The model families the usage log names, in the order they are shown. */
const modelOrder = ['haiku', 'sonnet', 'opus', 'other'];

/** A model family as a name: "sonnet" is "Sonnet". */
export const modelLabel = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/** Model families in the order they are shown: Haiku, Sonnet, Opus, Other, then any other name by the alphabet. */
export function sortModels(names: string[]): string[] {
	const place = (name: string) => (modelOrder.includes(name) ? modelOrder.indexOf(name) : modelOrder.length);

	return [...names].sort((a, b) => place(a) - place(b) || a.localeCompare(b));
}

/** The models a run used: "Sonnet + Opus". */
export function modelsText(names: string[]): string {
	return sortModels(names).map(modelLabel).join(' + ') || '—';
}

/** The tokens the usage numbers count: input, output and cache creation, over every model. */
export function tokensOf(models: Record<string, ModelTokens>): number {
	return Object.values(models).reduce((sum, used) => sum + used.input + used.output + used.cacheCreate, 0);
}

/** A token count in short: "950", "12.4k", "1.2M". */
export function tokensText(tokens: number): string {
	if (tokens < 1000) return String(Math.round(tokens));

	const short = (value: number, unit: string) => `${value.toFixed(1).replace(/\.0$/, '')}${unit}`;

	// From 999.95k up, one decimal of thousands would read "1000k".
	return tokens < 999_950 ? short(tokens / 1000, 'k') : short(tokens / 1_000_000, 'M');
}

/** What the tokens would cost at API list prices. A comparison only: the designer pays for a plan. */
export function priceText(usd: number): string {
	return `≈ $${usd.toFixed(2)} at API prices`;
}

/** A share of the 5-hour limit in percentage points, or a dash when Claude reported no plan numbers. */
export function percentText(share: number | null): string {
	return share === null ? '—' : `${Math.round(share)}%`;
}
