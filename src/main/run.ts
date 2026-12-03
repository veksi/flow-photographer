import { execFile, spawn } from 'node:child_process';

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

/** How much of what a streamed command wrote to stderr is kept: the last part. */
const stderrLimit = 64 * 1024;

/**
 * Runs a command the way `run` does (no shell, input closed, never rejects), but for output too long
 * to hold: each line it writes goes to `onLine` as it arrives.
 *
 * `stdout` in the result is not the whole output: it holds only the last line `keep` says yes to (for
 * Claude, the `result` line, which carries the answer). Every other line is dropped once `onLine` has
 * seen it, so a long run never piles its whole stream up in memory. `stderr` is capped too: only its
 * last 64 KB is kept.
 */
export function runStreaming(
	command: string,
	args: string[],
	options: RunOptions & { onLine: (line: string) => void; keep: (line: string) => boolean }
): Promise<RunResult> {
	return new Promise((resolve) => {
		let kept = '';
		let stderr = '';
		let partial = '';
		// Set when the command could not start, timed out or was stopped: then it has no exit code.
		let stopped = false;
		let settled = false;

		const child = spawn(command, args, {
			cwd: options.cwd,
			env: options.env ?? process.env,
			signal: options.signal,
			shell: false,
			stdio: ['ignore', 'pipe', 'pipe'],
		});

		const take = (line: string) => {
			options.onLine(line);

			if (options.keep(line)) kept = line;
		};

		const timer = setTimeout(() => {
			stopped = true;
			child.kill();
		}, options.timeoutMs ?? 30_000);

		const finish = (code: number | null) => {
			if (settled) return;

			settled = true;
			clearTimeout(timer);

			// The last line may have no newline after it.
			if (partial) take(partial);

			const exit = stopped ? null : code;

			resolve({ ok: exit === 0, stdout: kept.trim(), stderr: stderr.trim(), code: exit });
		};

		child.stdout.setEncoding('utf8');
		child.stdout.on('data', (chunk: string) => {
			const lines = (partial + chunk).split('\n');

			partial = lines.pop() ?? '';

			for (const line of lines) take(line);
		});

		child.stderr.setEncoding('utf8');
		child.stderr.on('data', (chunk: string) => {
			stderr = (stderr + chunk).slice(-stderrLimit);
		});

		// A missing command, or the signal: `close` follows once the output has ended, except when the
		// command never started.
		child.on('error', () => {
			stopped = true;

			if (child.pid === undefined) finish(null);
		});
		child.on('close', (code) => finish(code));
	});
}
