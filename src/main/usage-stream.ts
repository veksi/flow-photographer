import { isRecord } from '../shared/is-record.ts';
import { modelChoices } from '../shared/types.ts';
import type { ModelTokens, PlanUsage, PlanWindow } from '../shared/types.ts';

/**
 * Reads one line of Claude's streamed output (`--output-format stream-json --verbose`) for what it
 * says about usage. Nothing else of the line is kept: no text, no tool call, no path.
 *
 * The plan numbers (`rate_limit_event`) are not a documented part of the output, so every part of
 * them is optional here: a value that is missing or makes no sense is left out, never guessed.
 */

export type StreamFact =
	/** The plan's usage windows. `resetsAt` is when the limit Claude names resets, when it says so. */
	| { kind: 'plan'; plan: PlanUsage; resetsAt: string | null }
	/** What one reply used. A reply can come as several lines with the same `messageId`. */
	| { kind: 'tokens'; tokens: Omit<ModelTokens, 'costUsd'>; messageId: string | null }
	/** The end of a process: its exact usage by model family. */
	| { kind: 'result'; models: Record<string, ModelTokens>; turns: number };

/** A count of tokens or dollars: a finite number that is not negative, else 0. */
const amount = (value: unknown): number =>
	typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

/** Unix seconds as an ISO time; null when it is no time. */
function isoTime(seconds: unknown): string | null {
	if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;

	const date = new Date(seconds * 1000);

	return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * One plan window, from how much of it is used (0 to 1) and when it resets (an ISO time). Null when
 * either makes no sense. The one check for a window, whether it comes from Claude's stream or from the
 * app's own usage log.
 */
export function planWindowOf(utilization: unknown, resetsAt: string | null): PlanWindow | null {
	if (typeof utilization !== 'number' || !Number.isFinite(utilization) || utilization < 0 || utilization > 1)
		return null;

	return resetsAt && !Number.isNaN(Date.parse(resetsAt)) ? { utilization, resetsAt } : null;
}

const planWindow = (value: unknown): PlanWindow | null =>
	isRecord(value) ? planWindowOf(value.utilization, isoTime(value.resetsAt)) : null;

/** Claude's status word, only when it is a plain word. */
const statusWord = (value: unknown): string | null =>
	typeof value === 'string' && /^[a-z_]{1,40}$/i.test(value) ? value : null;

function planFact(info: unknown, now: string): StreamFact | null {
	if (!isRecord(info)) return null;

	const windows = isRecord(info.unifiedWindows) ? info.unifiedWindows : {};
	// A window of its own can be refused while the status of the whole is not: the plan is then as good as refused.
	const refused = [windows.five_hour, windows.seven_day].find(
		(window): window is Record<string, unknown> => isRecord(window) && statusWord(window.status) === 'rejected'
	);
	const plan: PlanUsage = {
		fiveHour: planWindow(windows.five_hour),
		sevenDay: planWindow(windows.seven_day),
		status: refused ? 'rejected' : statusWord(info.status),
		at: now,
	};

	if (!plan.fiveHour && !plan.sevenDay && !plan.status) return null;

	// The refused window says when it resets; the top-level time may be another window's.
	const resetsAt = (refused && isoTime(refused.resetsAt)) ?? isoTime(info.resetsAt);

	return { kind: 'plan', plan, resetsAt };
}

function tokensFact(message: unknown): StreamFact | null {
	const usage = isRecord(message) ? message.usage : null;

	if (!isRecord(message) || !isRecord(usage)) return null;

	return {
		kind: 'tokens',
		tokens: {
			input: amount(usage.input_tokens),
			output: amount(usage.output_tokens),
			cacheCreate: amount(usage.cache_creation_input_tokens),
			cacheRead: amount(usage.cache_read_input_tokens),
		},
		messageId: typeof message.id === 'string' ? message.id : null,
	};
}

/** The family a model's full name belongs to, so the log and the window hold `sonnet`, never a version string. */
export function modelFamily(name: string): string {
	const lower = name.toLowerCase();

	return modelChoices.find((choice) => lower.includes(choice)) ?? 'other';
}

export const noTokens = (): ModelTokens => ({ input: 0, output: 0, cacheCreate: 0, cacheRead: 0, costUsd: 0 });

/** `sum` plus `more`; a count with no price (the tokens of a reply) adds no cost. */
export function addUp(sum: ModelTokens, more: Omit<ModelTokens, 'costUsd'> & { costUsd?: number }): ModelTokens {
	return {
		input: sum.input + more.input,
		output: sum.output + more.output,
		cacheCreate: sum.cacheCreate + more.cacheCreate,
		cacheRead: sum.cacheRead + more.cacheRead,
		costUsd: sum.costUsd + (more.costUsd ?? 0),
	};
}

/** Adds `more` to `into[family]`. */
export function addTokens(into: Record<string, ModelTokens>, family: string, more: ModelTokens): void {
	into[family] = addUp(Object.hasOwn(into, family) ? (into[family] as ModelTokens) : noTokens(), more);
}

function resultFact(output: Record<string, unknown>): StreamFact {
	const models: Record<string, ModelTokens> = {};

	for (const [name, used] of Object.entries(isRecord(output.modelUsage) ? output.modelUsage : {})) {
		if (!isRecord(used)) continue;

		addTokens(models, modelFamily(name), {
			input: amount(used.inputTokens),
			output: amount(used.outputTokens),
			cacheCreate: amount(used.cacheCreationInputTokens),
			cacheRead: amount(used.cacheReadInputTokens),
			costUsd: amount(used.costUSD),
		});
	}

	return { kind: 'result', models, turns: Math.round(amount(output.num_turns)) };
}

/** What a line says about usage; null for any other line, and for one that can't be read. */
export function streamFact(line: string, now: string): StreamFact | null {
	let output: unknown;

	try {
		output = JSON.parse(line);
	} catch {
		return null;
	}
	if (!isRecord(output)) return null;
	if (output.type === 'rate_limit_event') return planFact(output.rate_limit_info, now);
	if (output.type === 'assistant') return tokensFact(output.message);
	if (output.type === 'result') return resultFact(output);

	return null;
}
