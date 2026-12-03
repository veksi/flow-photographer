import type {
	AppSettings,
	ModelTokens,
	PlanUsage,
	PlanWindow,
	RunJob,
	RunUsage,
	UsageLive,
	UsageWarning,
} from '../shared/types.ts';
import type { RunClaude } from './claude.ts';
import { addTokens, modelFamily, noTokens, streamFact } from './usage-stream.ts';

/**
 * How much of the designer's Claude plan a run uses. A run is one thing the designer started (a scan,
 * a capture with all its flows, retries and its explanation, or one comparison), however many `claude`
 * processes it takes: they all feed one tracker.
 *
 * The tracker reads numbers from Claude's stream and nothing else. It never sees a prompt or an answer.
 */

/** The job in the words of the window. */
export const jobNames: Record<RunJob, string> = { scan: 'Scan', capture: 'Screenshots', review: 'Comparison' };

/** Why the app stopped a run at the stop percent. Other Claude use on the same account counts too, so it says "rose by". */
export function stopText(percent: number): string {
	return `Your Claude use rose by ${Math.round(percent)}% of the 5-hour limit during this run, so it was stopped.`;
}

/** The plan's limit was reached; with the local time it resets at, when Claude said. */
export function limitText(resetsAt: string | null): string {
	const date = resetsAt === null ? null : new Date(resetsAt);

	if (!date || Number.isNaN(date.getTime())) return 'Your Claude limit is reached.';

	const two = (value: number) => String(value).padStart(2, '0');

	return `Your Claude limit is reached. It resets at ${two(date.getHours())}:${two(date.getMinutes())}.`;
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
	stopped(): 'share' | 'limit' | null;
	/** The first and the latest plan values the run saw. */
	plan(): { start: PlanUsage | null; end: PlanUsage | null };
	/** When the reached limit resets; null when no limit was reached or Claude gave no time. */
	limitResetsAt(): string | null;
}

/** One `claude` process of a run. */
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
	onStop: (reason: 'share' | 'limit') => void;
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
	let stopReason: 'share' | 'limit' | null = null;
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

		for (const process of processes) {
			if (process.result) {
				for (const [family, used] of Object.entries(process.result.models)) addTokens(models, family, used);
				turns += process.result.turns;
				continue;
			}

			const used = { ...process.running };

			if (process.reply) {
				used.input += process.reply.tokens.input;
				used.output += process.reply.tokens.output;
				used.cacheCreate += process.reply.tokens.cacheCreate;
				used.cacheRead += process.reply.tokens.cacheRead;
			}
			if (used.input || used.output || used.cacheCreate || used.cacheRead) addTokens(models, process.family, used);
		}

		const all = Object.values(models);

		return {
			models,
			turns,
			tokens: all.reduce((sum, used) => sum + used.input + used.output + used.cacheCreate, 0),
			costUsd: all.reduce((sum, used) => sum + used.costUsd, 0),
			share: share(),
			stopped: stopReason,
		};
	}

	const warning = (kind: UsageWarning['kind'], text: string): UsageWarning => ({
		id: `${runId}:${kind}`,
		kind,
		job,
		projectId,
		text,
	});

	function stop(reason: 'share' | 'limit', text: string) {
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

			return stop('limit', limitText(limitReset));
		}

		const used = share();

		if (used === null) return;
		if (settings.stopEnabled && used >= settings.stopRunPercent) return stop('share', stopText(used));
		if (!warned && used >= settings.warnRunPercent) {
			warned = true;
			onWarning(
				warning('run', `${jobNames[job]} for ${projectName} has used ${Math.round(used)}% of your 5-hour limit.`)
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
				process.running = sumOf(process.running, process.reply.tokens);
				process.reply = null;
			}
			if (fact.messageId === null) process.running = sumOf(process.running, fact.tokens);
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

function sumOf(sum: ModelTokens, more: Omit<ModelTokens, 'costUsd'>): ModelTokens {
	return {
		input: sum.input + more.input,
		output: sum.output + more.output,
		cacheCreate: sum.cacheCreate + more.cacheCreate,
		cacheRead: sum.cacheRead + more.cacheRead,
		costUsd: sum.costUsd,
	};
}
