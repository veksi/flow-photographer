import type { ModelTokens, RunJob } from './types.ts';

/** A run's job as the usage page, the warnings and the meter name it. */
export const jobLabels: Record<RunJob, string> = {
	scan: 'Scan',
	capture: 'Screenshots',
	review: 'Comparison',
	figma: 'Figma',
};

/**
 * The tokens the usage numbers count: input, output and cache creation. Cache reads are left out: they
 * cost far less, and counting them (a long run re-reads its context on every turn) would swamp the rest.
 * They stay in the log on their own.
 */
export const tokensOf = (used: Omit<ModelTokens, 'costUsd'>): number => used.input + used.output + used.cacheCreate;

/** `tokensOf`, summed over every model. */
export const tokensOfModels = (models: Record<string, Omit<ModelTokens, 'costUsd'>>): number =>
	Object.values(models).reduce((sum, used) => sum + tokensOf(used), 0);
