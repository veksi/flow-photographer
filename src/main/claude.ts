import type { ClaudeJob, ModelChoice } from '../shared/types.ts';
import type { RunResult } from './run.ts';
import { runStreaming } from './run.ts';

/**
 * How the app starts `claude -p`. Every headless run goes through `readOnlyArgs`, so each one gets
 * the same read-only tools and deny rules, and only the designer's own Claude settings. The one
 * exception is the design review, which builds its own arguments from `denyRules` in
 * `design-review-claude.ts`: it needs `Read` alone and the designer's Figma connector.
 *
 * Every run names its model and effort (`streamArgs`), so none falls back to the designer's own
 * default model, and streams its output, so its usage can be read while it runs.
 */

/** How hard Claude thinks about a job. */
export type Effort = 'low' | 'medium';

/** How hard Claude thinks, per job. A fixed rule, not a setting: explaining changes and placing screenshots in Figma are small jobs, the rest are not. */
export function effortFor(job: ClaudeJob): Effort {
	return job === 'explain' || job === 'figma' ? 'low' : 'medium';
}

/**
 * The arguments every run shares: output as one JSON object per line (which `--verbose` is needed
 * for), on the given model and effort.
 */
export function streamArgs(model: ModelChoice, effort: Effort): string[] {
	return ['--output-format', 'stream-json', '--verbose', '--model', model, '--effort', effort];
}

export type RunClaude = (
	args: string[],
	/** `onLine` gets every line Claude writes, as it arrives. */
	options: { cwd: string; signal: AbortSignal; timeoutMs?: number; onLine?: (line: string) => void }
) => Promise<RunResult>;

/** True for the line that ends a run and holds its answer: `{"type":"result",...}`. */
export function isResultLine(line: string): boolean {
	// Most lines of a long run are not the result: skip parsing those.
	if (!line.includes('"result"')) return false;

	try {
		const value: unknown = JSON.parse(line);

		return typeof value === 'object' && value !== null && 'type' in value && value.type === 'result';
	} catch {
		return false;
	}
}

/**
 * Runs `claude` through `runner`. Its `stdout` is the result line alone, so a run of any length costs
 * one line of memory; a run that was stopped or killed has no result line and an empty `stdout`.
 */
export function claudeRunner(runner: typeof runStreaming): RunClaude {
	return (args, options) =>
		runner('claude', args, {
			cwd: options.cwd,
			signal: options.signal,
			timeoutMs: options.timeoutMs ?? 15 * 60_000,
			onLine: options.onLine ?? (() => {}),
			keep: isResultLine,
		});
}

export const runClaude: RunClaude = claudeRunner(runStreaming);

/** Files Claude may never read or search: secrets, keys and saved logins. */
export const deniedFiles = ['**/.env', '**/.env.*', '**/*.pem', '**/*.key', '**/.auth/**'];

const readTools = ['Read', 'Grep', 'Glob'];

/**
 * What Claude may not read: the secret files anywhere, and everything inside each folder (given as an
 * absolute path; `//` starts an absolute path in a rule).
 */
export function denyRules(folders: string[]): string[] {
	const patterns = [...deniedFiles, ...folders.map((folder) => `/${folder.replace(/\/+$/, '')}/**`)];

	return patterns.flatMap((pattern) => readTools.map((tool) => `${tool}(${pattern})`));
}

/** The `claude` arguments for a run that can only read: it answers in JSON that fits `schema`. */
export function readOnlyArgs({
	prompt,
	schema,
	denyFolders,
	model,
	effort,
}: {
	prompt: string;
	schema: object;
	denyFolders: string[];
	model: ModelChoice;
	effort: Effort;
}): string[] {
	return [
		'-p',
		prompt,
		...streamArgs(model, effort),
		'--json-schema',
		JSON.stringify(schema),
		'--tools',
		readTools.join(','),
		'--permission-mode',
		'dontAsk',
		'--settings',
		JSON.stringify({ permissions: { deny: denyRules(denyFolders) } }),
		// Only the designer's own settings. A repo can carry hooks in `.claude/settings.json`, which run
		// commands when Claude starts there: a read-only run must not run them.
		'--setting-sources',
		'user',
		'--strict-mcp-config',
		'--no-session-persistence',
	];
}

/** Claude's or the command's own words, for the designer. */
export function claudeFailure(result: RunResult, what: string): string {
	const line = result.stderr
		.split('\n')
		.map((text) => text.trim())
		.filter(Boolean)
		.at(-1);

	return `Claude couldn't ${what}${line ? `: ${line.slice(0, 300)}` : '.'}`;
}
