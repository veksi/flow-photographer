import { randomUUID } from 'node:crypto';
import { runEndings } from '../shared/types.ts';
import type {
	AppSettings,
	ModelTokens,
	PlanUsage,
	PlanWindow,
	RunEnding,
	RunJob,
	RunUsage,
	StopReason,
	UsageLive,
	UsageWarning,
} from '../shared/types.ts';
import { jobLabels, tokensOfModels } from '../shared/usage-numbers.ts';
import type { RunClaude } from './claude.ts';
import type { UsageStore } from './usage-store.ts';
import { addTokens, addUp, modelFamily, noTokens, streamFact } from './usage-stream.ts';

/**
 * How much of the designer's Claude plan a run uses. A run is one thing the designer started (a scan,
 * a capture with all its flows, retries and its explanation, or one comparison), however many `claude`
 * processes it takes: they all feed one tracker.
 *
 * The tracker reads numbers from Claude's stream and nothing else. It never sees a prompt or an answer.
 */

/** Why the app stopped a run at the stop percent. Other Claude use on the same account counts too, so it says "rose by". */
export function stopText(percent: number): string {
	return `Your Claude use rose by ${Math.round(percent)}% of the 5-hour limit during this run, so it was stopped.`;
}

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * The plan's limit was reached; with the local time it resets at, when Claude said. A reset on another
 * day than `now` names the weekday, as the 7-day window resets days away ("Fri 14:00").
 */
export function limitText(resetsAt: string | null, now = new Date()): string {
	const date = resetsAt === null ? null : new Date(resetsAt);

	if (!date || Number.isNaN(date.getTime())) return 'Your Claude limit is reached.';

	const two = (value: number) => String(value).padStart(2, '0');
	const today = date.toDateString() === now.toDateString();
	const time = `${two(date.getHours())}:${two(date.getMinutes())}`;

	return `Your Claude limit is reached. It resets at ${today ? '' : `${weekdays[date.getDay()]} `}${time}.`;
}

/** When the fullest window of the plan resets: the one a reached limit is about, when Claude named none. */
function fullestReset(plan: PlanUsage): string | null {
	const windows = [plan.fiveHour, plan.sevenDay].filter((window): window is PlanWindow => window !== null);

	return windows.sort((a, b) => b.utilization - a.utilization)[0]?.resetsAt ?? null;
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const liveEveryMs = 1000;

export interface RunTracker {
	/** Takes one line of a process's output. */
	line(text: string): void;
	/** A `runClaude` whose every line feeds this tracker; each call is one process of the run. */
	wrap(run: RunClaude): RunClaude;
	usage(): RunUsage;
	/** Why the tracker stopped the run; null while it has not. */
	stopped(): StopReason | null;
	/** The first and the latest plan values the run saw. */
	plan(): { start: PlanUsage | null; end: PlanUsage | null };
	/** When the reached limit resets; null when no limit was reached or Claude gave no time. */
	limitResetsAt(): string | null;
}

/**
 * One `claude` process of a run. Its tokens are counted twice over, on purpose. While it runs, the live
 * meter and the stop need numbers, and only the `assistant` lines give them: each reply's usage is added
 * as it arrives (a reply can come as several lines with one message id, so only the newest of an id is
 * held, and it is counted once). The `result` line at the end has the exact figures, with the turns and
 * the price, so when it comes it replaces what was counted. A process killed before its result (a
 * cancel, a stop, a timeout) never gets one: its run is `partial`, with its tokens from the replies but
 * its turns and price unknown.
 */
interface Process {
	/** The model family it was started on; `other` when its arguments name none. */
	family: string;
	/** What its replies used so far. */
	running: ModelTokens;
	/** Its newest reply, which may still come as more lines: counted once. */
	reply: { id: string; tokens: Omit<ModelTokens, 'costUsd'> } | null;
	/** Its exact usage, once it has ended with a result. */
	result: { models: Record<string, ModelTokens>; turns: number } | null;
}

export function createRunTracker({
	runId,
	job,
	projectId,
	projectName,
	settings,
	onLive,
	onWarning,
	onStop,
	onPlan,
	now,
}: {
	runId: string;
	job: RunJob;
	projectId: string;
	/** For the warning's text. */
	projectName: string;
	/** The settings as they were when the run started. */
	settings: AppSettings;
	onLive: (live: UsageLive) => void;
	onWarning: (warning: UsageWarning) => void;
	/** Called once, when the run must end: at the stop percent, or when the plan's limit is reached. */
	onStop: (reason: StopReason) => void;
	/** Every plan value the run sees. */
	onPlan: (plan: PlanUsage) => void;
	now: () => string;
}): RunTracker {
	const processes: Process[] = [];
	const direct = newProcess('other');
	/** The 5-hour window: where the share counts from, the latest value, and the share of windows that have reset. */
	let start: PlanWindow | null = null;
	let current: PlanWindow | null = null;
	let base = 0;
	let firstPlan: PlanUsage | null = null;
	let lastPlan: PlanUsage | null = null;
	let warned = false;
	let stopReason: StopReason | null = null;
	let limitReset: string | null = null;
	let lastLiveAt: number | null = null;

	function newProcess(family: string): Process {
		const process: Process = { family, running: noTokens(), reply: null, result: null };

		processes.push(process);

		return process;
	}

	function share(): number | null {
		if (!start || !current) return null;

		return round1((base + Math.max(0, current.utilization - start.utilization)) * 100);
	}

	function usage(): RunUsage {
		const models: Record<string, ModelTokens> = {};
		let turns = 0;
		let partial = false;

		for (const process of processes) {
			if (process.result) {
				for (const [family, used] of Object.entries(process.result.models)) addTokens(models, family, used);
				turns += process.result.turns;
				continue;
			}

			const used = process.reply ? addUp(process.running, process.reply.tokens) : process.running;
			if (used.input || used.output || used.cacheCreate || used.cacheRead) {
				addTokens(models, process.family, used);
				// Only a result names the turns and the price.
				partial = true;
			}
		}

		const all = Object.values(models);

		return {
			models,
			turns,
			tokens: tokensOfModels(models),
			costUsd: all.reduce((sum, used) => sum + used.costUsd, 0),
			share: share(),
			stopped: stopReason,
			...(partial ? { partial: true as const } : {}),
		};
	}

	const warning = (kind: UsageWarning['kind'], text: string): UsageWarning => ({
		id: `${runId}:${kind}`,
		kind,
		job,
		projectId,
		text,
	});

	function stop(reason: StopReason, text: string) {
		stopReason = reason;
		onWarning(warning(reason === 'share' ? 'stopped' : 'limit', text));
		onStop(reason);
	}

	function takePlan(plan: PlanUsage, resetsAt: string | null) {
		firstPlan ??= plan;
		lastPlan = plan;

		const window = plan.fiveHour;

		if (window) {
			if (!start || !current) start = window;
			else if (window.resetsAt !== current.resetsAt) {
				// The window has reset: what the run used of the old one is kept, and counting goes on from here.
				base += Math.max(0, current.utilization - start.utilization);
				start = window;
			}
			current = window;
		}

		onPlan(plan);

		if (stopReason) return;
		if (plan.status === 'rejected') {
			limitReset = resetsAt ?? fullestReset(plan);

			return stop('limit', limitText(limitReset, new Date(now())));
		}

		const used = share();

		if (used === null) return;
		if (settings.stopEnabled && used >= settings.stopRunPercent) return stop('share', stopText(used));
		if (!warned && used >= settings.warnRunPercent) {
			warned = true;
			onWarning(
				warning('run', `${jobLabels[job]} for ${projectName} has used ${Math.round(used)}% of your 5-hour limit.`)
			);
		}
	}

	function feed(process: Process, text: string) {
		const at = now();
		const fact = streamFact(text, at);

		if (!fact) return;
		if (fact.kind === 'plan') takePlan(fact.plan, fact.resetsAt);
		if (fact.kind === 'result') process.result = { models: fact.models, turns: fact.turns };
		if (fact.kind === 'tokens') {
			// The reply before this one is complete once another begins.
			if (process.reply && process.reply.id !== fact.messageId) {
				process.running = addUp(process.running, process.reply.tokens);
				process.reply = null;
			}
			if (fact.messageId === null) process.running = addUp(process.running, fact.tokens);
			else process.reply = { id: fact.messageId, tokens: fact.tokens };
		}

		const ms = Date.parse(at);

		if (lastLiveAt !== null && ms - lastLiveAt < liveEveryMs) return;

		lastLiveAt = ms;

		const used = usage();

		onLive({ runId, job, projectId, tokens: used.tokens, share: used.share, plan: lastPlan, done: false });
	}

	return {
		line: (text) => feed(direct, text),

		wrap(run) {
			return (args, options) => {
				const named = args.indexOf('--model');
				const process = newProcess(named >= 0 ? modelFamily(args[named + 1] ?? '') : 'other');

				return run(args, {
					...options,
					onLine: (line) => {
						feed(process, line);
						options.onLine?.(line);
					},
				});
			};
		},

		usage,
		stopped: () => stopReason,
		plan: () => ({ start: firstPlan, end: lastPlan }),
		limitResetsAt: () => limitReset,
	};
}

/** A run the hub follows. `finish` ends it: once, whatever happened. */
export interface HubRun extends RunTracker {
	/**
	 * Ends the run with how the manager saw it end. A run the tracker stopped is logged as `stopped` or
	 * `limit` instead. Writes the run's line in the usage log and sends its last live event; a run that
	 * never started Claude leaves no trace.
	 */
	finish(outcome: RunEnding): Promise<RunUsage>;
	/**
	 * Ends the run without a line in the usage log, for a run that turned out to be no run: it only closes the live
	 * meter. A later `finish` does nothing.
	 */
	discard(): void;
}

export interface UsageHub {
	/** Opens a run. `cancel` is how the hub stops it: at the stop percent, or when the plan's limit is reached. */
	start(run: { job: RunJob; projectId: string; projectName: string; cancel: () => void }): Promise<HubRun>;
	/** The newest plan values: what a run of this session saw, else the last in the log. */
	latestPlan(): Promise<PlanUsage | null>;
}

const planWindows = [
	['five', '5-hour', 'fiveHour'],
	['seven', 'weekly', 'sevenDay'],
] as const;

/**
 * What all runs share: the settings each run starts with, the newest plan values, the warnings about
 * the plan (shown once per window until it resets, whichever run sees them), and the usage log.
 */
export function createUsageHub({
	settings,
	store,
	emitLive,
	emitWarning,
	notify,
	now,
}: {
	settings: () => Promise<AppSettings>;
	store: UsageStore;
	emitLive: (live: UsageLive) => void;
	emitWarning: (warning: UsageWarning) => void;
	/** Every warning's text, for a notification when the window is not in front. */
	notify: (text: string) => void;
	now: () => string;
}): UsageHub {
	let latest: PlanUsage | null = null;
	/** The plan warnings shown, by window and reset time. In memory only: after a restart one may show once more. */
	const shown = new Set<string>();

	/** The window shows every warning; a notification is only for the ones the spec names: not for a stop or a reached limit, which the designer is looking at. */
	function warn(warning: UsageWarning) {
		emitWarning(warning);
		if (warning.kind === 'run' || warning.kind === 'plan' || warning.kind === 'claude') notify(warning.text);
	}

	function warnOnce(id: string, kind: 'plan' | 'claude', text: string) {
		if (shown.has(id)) return;

		shown.add(id);
		warn({ id, kind, job: null, projectId: null, text });
	}

	function checkPlan(plan: PlanUsage, warnPlanPercent: number) {
		latest = plan;

		for (const [key, name, field] of planWindows) {
			const window = plan[field];
			const percent = window ? round1(window.utilization * 100) : 0;

			if (window && percent >= warnPlanPercent) {
				warnOnce(
					`plan:${key}:${window.resetsAt}`,
					'plan',
					`Your Claude ${name} limit is ${Math.round(percent)}% used.`
				);
			}
		}
		// Claude's own word that the plan is running out: anything but "fine" and "refused".
		if (plan.status && plan.status !== 'allowed' && plan.status !== 'rejected') {
			warnOnce(
				`claude:${plan.fiveHour?.resetsAt ?? plan.sevenDay?.resetsAt ?? ''}`,
				'claude',
				'Claude says your plan is close to its limit.'
			);
		}
	}

	return {
		async start({ job, projectId, projectName, cancel }) {
			const runSettings = await settings();
			const runId = randomUUID();
			const startedAt = Date.parse(now());
			/** Whether any Claude process fed the run. */
			let ran = false;
			let finished = false;
			const tracker = createRunTracker({
				runId,
				job,
				projectId,
				projectName,
				settings: runSettings,
				onLive: emitLive,
				onWarning: warn,
				onStop: () => cancel(),
				onPlan: (plan) => checkPlan(plan, runSettings.warnPlanPercent),
				now,
			});

			return {
				...tracker,

				line(text) {
					ran = true;
					tracker.line(text);
				},

				wrap(run) {
					const wrapped = tracker.wrap(run);

					return (args, options) => {
						ran = true;

						return wrapped(args, options);
					};
				},

				discard() {
					if (finished) return;

					finished = true;

					const usage = tracker.usage();

					emitLive({
						runId,
						job,
						projectId,
						tokens: usage.tokens,
						share: usage.share,
						plan: tracker.plan().end,
						done: true,
					});
				},

				async finish(outcome) {
					const usage = tracker.usage();

					if (!ran || finished) return usage;

					finished = true;

					const { start, end } = tracker.plan();
					const stopped = tracker.stopped();
					const at = now();

					emitLive({ runId, job, projectId, tokens: usage.tokens, share: usage.share, plan: end, done: true });
					// A log that can't be written never fails the run it is about.
					await store
						.append({
							at,
							job,
							projectId,
							models: usage.models,
							turns: usage.turns,
							durationMs: Math.max(0, Date.parse(at) - startedAt),
							planStart: start,
							planEnd: end,
							share: usage.share,
							outcome: stopped === 'share' ? 'stopped' : stopped === 'limit' ? 'limit' : outcome,
						})
						.catch(() => undefined);

					return usage;
				},
			};
		},

		async latestPlan() {
			return latest ?? (await store.latestPlan().catch(() => null));
		},
	};
}

/**
 * How a run the app stopped itself ends: at the stop percent, as if the designer pressed Cancel, with
 * the message saying why; at the plan's limit, as a failure with the limit message. Null when the app
 * did not stop it.
 */
export function stoppedEnd(run: RunTracker): { state: 'cancelled' | 'failed'; message: string } | null {
	const reason = run.stopped();

	if (reason === 'share') return { state: 'cancelled', message: stopText(run.usage().share ?? 0) };

	return reason === 'limit' ? { state: 'failed', message: limitText(run.limitResetsAt()) } : null;
}

/**
 * What a job's manager (scan, comparison) keeps of its run: the run itself once the hub has opened it,
 * and how the job last ended, taken from the state of the events it sends. `finish` hands that ending to
 * the usage log; the hub overrides it when the app stopped the run. Nothing is logged for a job that
 * ended before it ever started Claude.
 */
export function followRun() {
	let run: HubRun | null = null;
	let ending: RunEnding = 'failed';

	return {
		/** Notes the state of an event the job sends; only an ending counts. */
		note(state: string) {
			const known = runEndings.find((candidate) => candidate === state);

			if (known) ending = known;
		},

		async start(hub: UsageHub, options: Parameters<UsageHub['start']>[0]): Promise<HubRun> {
			run = await hub.start(options);

			return run;
		},

		/** How the run ended when the app stopped it itself; null when it did not (or never started). */
		stopped: () => (run ? stoppedEnd(run) : null),

		finish: async (): Promise<void> => void (await run?.finish(ending)),
	};
}
