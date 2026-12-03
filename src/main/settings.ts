import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { defaultSettings } from '../shared/settings-defaults.ts';
import { claudeJobs, modelChoices } from '../shared/types.ts';
import type { AppSettings, ClaudeJob, ModelChoice, SaveSettingsResult } from '../shared/types.ts';
import { createQueue, writeAtomic } from './storage.ts';

/**
 * The app's own settings: which Claude model each job runs on, and the usage limits. Kept in
 * `<userData>/settings.json`, for every project on this Mac. Never part of a share.
 */

export { defaultSettings };

/** How hard Claude thinks, per job. Fixed: explaining changes is a small job, the rest are not. */
export function effortFor(job: ClaudeJob): 'low' | 'medium' {
	return job === 'explain' ? 'low' : 'medium';
}

const percentFields = ['warnRunPercent', 'warnPlanPercent', 'stopRunPercent'] as const;

const isPercent = (value: unknown): value is number =>
	typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 100;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const modelOr = (value: unknown, fallback: ModelChoice): ModelChoice =>
	modelChoices.find((choice) => choice === value) ?? fallback;

const flagOr = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);

const percentOr = (value: unknown, fallback: number) => (isPercent(value) ? value : fallback);

/**
 * Settings from whatever the file holds. Each field that is missing or invalid falls back to its
 * default on its own, so one bad value (or a hand edit) never costs the rest.
 */
export function readSettings(raw: unknown): AppSettings {
	const stored = isRecord(raw) ? raw : {};
	const models = isRecord(stored.models) ? stored.models : {};
	const warnRunPercent = percentOr(stored.warnRunPercent, defaultSettings.warnRunPercent);
	const stopRunPercent = percentOr(stored.stopRunPercent, defaultSettings.stopRunPercent);
	// A stop at or below the warning makes no sense as a pair: both go back to their defaults.
	const pair =
		stopRunPercent > warnRunPercent
			? { warnRunPercent, stopRunPercent }
			: { warnRunPercent: defaultSettings.warnRunPercent, stopRunPercent: defaultSettings.stopRunPercent };

	return {
		version: 1,
		models: {
			scan: modelOr(models.scan, defaultSettings.models.scan),
			capture: modelOr(models.capture, defaultSettings.models.capture),
			explain: modelOr(models.explain, defaultSettings.models.explain),
			review: modelOr(models.review, defaultSettings.models.review),
		},
		opusRetry: flagOr(stored.opusRetry, defaultSettings.opusRetry),
		warnRunPercent: pair.warnRunPercent,
		warnPlanPercent: percentOr(stored.warnPlanPercent, defaultSettings.warnPlanPercent),
		stopRunPercent: pair.stopRunPercent,
		stopEnabled: flagOr(stored.stopEnabled, defaultSettings.stopEnabled),
	};
}

/** A message per field that can't be saved; empty when the settings are valid. */
export function settingsErrors(input: AppSettings): Record<string, string> {
	const errors: Record<string, string> = {};

	for (const job of claudeJobs) {
		if (!modelChoices.some((choice) => choice === input.models[job])) errors[`models.${job}`] = 'Pick a model.';
	}
	for (const field of percentFields) {
		if (!isPercent(input[field])) errors[field] = 'Use a whole number from 1 to 100.';
	}
	if (!errors.stopRunPercent && !errors.warnRunPercent && input.stopRunPercent <= input.warnRunPercent) {
		errors.stopRunPercent = 'Stop must be above the run warning.';
	}

	return errors;
}

export function createSettingsStore({ dataDir }: { dataDir: string }) {
	const file = path.join(dataDir, 'settings.json');
	const queued = createQueue();

	return {
		/** The saved settings; the defaults when there is no file or it can't be read. */
		async get(): Promise<AppSettings> {
			try {
				return readSettings(JSON.parse(await readFile(file, 'utf8')));
			} catch {
				return readSettings(null);
			}
		},

		/** Saves valid settings; invalid ones come back with a message per field and nothing is written. */
		save(input: AppSettings): Promise<SaveSettingsResult> {
			return queued(async () => {
				const errors = settingsErrors(input);

				if (Object.keys(errors).length) return { ok: false, errors };

				// Rebuilt field by field, so nothing beyond the known fields is ever written.
				const settings = readSettings(input);

				await writeAtomic(file, `${JSON.stringify(settings, null, '\t')}\n`);

				return { ok: true, settings };
			});
		},
	};
}

export type SettingsStore = ReturnType<typeof createSettingsStore>;
