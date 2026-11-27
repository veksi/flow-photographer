import { execFile } from 'node:child_process';

export interface RunResult {
	/** True when the command exited with code 0. */
	ok: boolean;
	stdout: string;
	stderr: string;
	/** Exit code; null when the command could not start or timed out. */
	code: number | null;
}

interface RunOptions {
	cwd?: string;
	timeoutMs?: number;
	env?: NodeJS.ProcessEnv;
	signal?: AbortSignal;
}

/**
 * Runs a command without a shell, so arguments are never interpreted. Never rejects: a command
 * that is missing, fails, times out or is stopped through `signal` comes back with `ok: false`.
 * Its input is closed at once, so nothing waits for input that never comes.
 */
export function run(command: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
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
