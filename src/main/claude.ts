import type { RunResult } from './run.ts';
import { run } from './run.ts';

/**
 * How the app starts `claude -p`. Every headless run goes through `readOnlyArgs`, so each one gets
 * the same read-only tools and deny rules, and only the designer's own Claude settings. The one
 * exception is the design review, which builds its own arguments from `denyRules` in
 * `design-review-claude.ts`: it needs `Read` alone and the designer's Figma connector.
 */

export type RunClaude = (
	args: string[],
	options: { cwd: string; signal: AbortSignal; timeoutMs?: number }
) => Promise<RunResult>;

export const runClaude: RunClaude = (args, options) =>
	run('claude', args, { ...options, timeoutMs: options.timeoutMs ?? 15 * 60_000 });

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
}: {
	prompt: string;
	schema: object;
	denyFolders: string[];
}): string[] {
	return [
		'-p',
		prompt,
		'--output-format',
		'json',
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
