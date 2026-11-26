import { execFile } from 'node:child_process';

/**
 * @typedef {object} RunResult
 * @property {boolean} ok True when the command exited with code 0.
 * @property {string} stdout
 * @property {string} stderr
 * @property {number | null} code Exit code; null when the command could not start or timed out.
 */

/**
 * Runs a command without a shell, so arguments are never interpreted. Never rejects: a command
 * that is missing, fails, times out or is stopped through `signal` comes back with `ok: false`.
 * Its input is closed at once, so nothing waits for input that never comes.
 *
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string, timeoutMs?: number, env?: NodeJS.ProcessEnv, signal?: AbortSignal }} [options]
 * @returns {Promise<RunResult>}
 */
export function run(command, args, options = {}) {
	return new Promise((resolve) => {
		const child = execFile(
			command,
			args,
			{
				cwd: options.cwd,
				env: options.env ?? process.env,
				timeout: options.timeoutMs ?? 30_000,
				maxBuffer: 10 * 1024 * 1024,
				signal: options.signal,
			},
			(error, stdout, stderr) => {
				const code = error ? (typeof error.code === 'number' ? error.code : null) : 0;

				resolve({ ok: !error, stdout: String(stdout).trim(), stderr: String(stderr).trim(), code });
			}
		);

		child.stdin?.end();
	});
}
