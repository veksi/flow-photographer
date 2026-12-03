import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { runJobs, runOutcomes } from '../shared/types.ts';
import type {
	ModelTokens,
	PlanUsage,
	PlanWindow,
	RunJob,
	UsageLine,
	UsageReport,
	UsageTotals,
} from '../shared/types.ts';
import { createQueue, writeAtomic } from './storage.ts';

/**
 * The usage log: `<userData>/usage.jsonl`, one line per finished Claude run. It holds numbers, model
 * names, the job, the project id, times and how the run ended. Nothing Claude was told or said, and no
 * path. It stays on this Mac: no share carries it.
 *
 * A line that can't be read (a hand edit, half a write) is skipped, and left behind at the next write.
 */

const keepDays = 90;
const maxRuns = 200;
const dayMs = 24 * 3600_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));

function readWindow(value: unknown): PlanWindow | null | undefined {
	if (value === null) return null;
	if (!isRecord(value) || !isAmount(value.utilization) || value.utilization > 1 || !isTime(value.resetsAt)) {
		return undefined;
	}

	return { utilization: value.utilization, resetsAt: value.resetsAt };
}

/** The plan values of a line; null when there are none or they make no sense. */
function readPlan(value: unknown): PlanUsage | null {
	if (!isRecord(value) || !isTime(value.at)) return null;

	const fiveHour = readWindow(value.fiveHour);
	const sevenDay = readWindow(value.sevenDay);
	const { status } = value;

	if (fiveHour === undefined || sevenDay === undefined) return null;
	if (status !== null && (typeof status !== 'string' || status.length > 40)) return null;

	return { fiveHour, sevenDay, status, at: value.at };
}

function readModels(value: unknown): Record<string, ModelTokens> | null {
	if (!isRecord(value)) return null;

	const models: Record<string, ModelTokens> = {};

	for (const [name, used] of Object.entries(value)) {
		if (name.length > 60 || !isRecord(used)) return null;

		const { input, output, cacheCreate, cacheRead, costUsd } = used;

		if (![input, output, cacheCreate, cacheRead, costUsd].every(isAmount)) return null;

		models[name] = {
			input: input as number,
			output: output as number,
			cacheCreate: cacheCreate as number,
			cacheRead: cacheRead as number,
			costUsd: costUsd as number,
		};
	}

	return models;
}

/** One line of the file; null when it is not a run the app wrote. */
function readLine(text: string): UsageLine | null {
	let value: unknown;

	try {
		value = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isRecord(value)) return null;

	const job = runJobs.find((known) => known === value.job);
	const outcome = runOutcomes.find((known) => known === value.outcome);
	const models = readModels(value.models);
	const { at, projectId, turns, durationMs } = value;

	if (!job || !outcome || !models || !isTime(at) || !isAmount(turns) || !isAmount(durationMs)) return null;
	if (typeof projectId !== 'string' || projectId.length > 100) return null;

	return {
		at,
		job,
		projectId,
		models,
		turns,
		durationMs,
		planStart: readPlan(value.planStart),
		planEnd: readPlan(value.planEnd),
		...(value.share === null || isAmount(value.share) ? { share: value.share } : {}),
		outcome,
	};
}

const tokensOf = (used: ModelTokens) => used.input + used.output + used.cacheCreate;
const noTotals = (): UsageTotals => ({ runs: 0, tokens: 0, costUsd: 0 });
/** Sums of dollars are rounded, so they don't pick up the noise of adding fractions. */
const dollars = (value: number) => Math.round(value * 1e6) / 1e6;

function add(totals: UsageTotals, models: ModelTokens[]) {
	totals.runs += 1;
	totals.tokens += models.reduce((sum, used) => sum + tokensOf(used), 0);
	totals.costUsd = dollars(totals.costUsd + models.reduce((sum, used) => sum + used.costUsd, 0));
}

/**
 * How much of the 5-hour limit the plan's use rose by during a run, in percentage points, from its
 * first and last plan values; null when either is missing or the window reset between them. Only for
 * lines that carry no share of their own (older ones): newer lines hold what the tracker kept.
 */
function shareOf({ planStart, planEnd }: UsageLine): number | null {
	const start = planStart?.fiveHour;
	const end = planEnd?.fiveHour;

	if (!start || !end || start.resetsAt !== end.resetsAt) return null;

	return Math.round(Math.max(0, end.utilization - start.utilization) * 1000) / 10;
}

export function createUsageStore({ dataDir, now }: { dataDir: string; now: () => string }) {
	const file = path.join(dataDir, 'usage.jsonl');
	const queued = createQueue();

	/**
	 * Every readable line, in file order. A missing file is an empty log. One that can't be read at all
	 * (no permission, a folder) throws, so no append ever writes a short log over it.
	 */
	async function lines(): Promise<UsageLine[]> {
		const text = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
			if (error.code === 'ENOENT') return '';

			throw error;
		});

		return text.split('\n').flatMap((line) => (line.trim() ? (readLine(line) ?? []) : []));
	}

	const since = (days: number) => Date.parse(now()) - days * dayMs;

	return {
		/** Adds a run, and drops the runs that ended more than 90 days ago. */
		append(line: UsageLine): Promise<void> {
			return queued(async () => {
				const oldest = since(keepDays);
				const kept = (await lines()).filter((old) => Date.parse(old.at) >= oldest);

				await writeAtomic(file, [...kept, line].map((item) => `${JSON.stringify(item)}\n`).join(''), 0o600);
			});
		},

		async report(days: 7 | 30): Promise<UsageReport> {
			const all = await lines();
			const oldest = since(days);
			const runs = all.filter((line) => Date.parse(line.at) >= oldest);
			const byJob = Object.fromEntries(runJobs.map((job) => [job, noTotals()])) as Record<RunJob, UsageTotals>;
			const byProject = new Map<string, UsageTotals>();
			const byModel: Record<string, UsageTotals> = {};

			for (const run of runs) {
				const models = Object.values(run.models);
				const project = byProject.get(run.projectId) ?? noTotals();

				add(byJob[run.job], models);
				add(project, models);
				byProject.set(run.projectId, project);
				for (const [name, used] of Object.entries(run.models)) {
					if (!Object.hasOwn(byModel, name)) byModel[name] = noTotals();
					add(byModel[name] as UsageTotals, [used]);
				}
			}

			return {
				days,
				plan: latestPlanOf(all),
				byJob,
				byProject: [...byProject]
					.map(([projectId, totals]) => ({ projectId, totals }))
					.sort((a, b) => b.totals.tokens - a.totals.tokens),
				byModel,
				runs: runs
					.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
					.slice(0, maxRuns)
					.map((run) => ({ ...run, share: run.share === undefined ? shareOf(run) : run.share })),
			};
		},

		/** The newest plan values in the log; null when no run has reported any. */
		async latestPlan(): Promise<PlanUsage | null> {
			return latestPlanOf(await lines());
		},
	};
}

function latestPlanOf(lines: UsageLine[]): PlanUsage | null {
	let latest: PlanUsage | null = null;

	for (const { planEnd } of lines) {
		if (planEnd && (!latest || Date.parse(planEnd.at) >= Date.parse(latest.at))) latest = planEnd;
	}

	return latest;
}

export type UsageStore = ReturnType<typeof createUsageStore>;
