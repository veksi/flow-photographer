import path from 'node:path';
import type { ApplyUpdateResult, UpdateStatus } from '../shared/types.ts';
import { run } from './run.ts';
import type { RunResult } from './run.ts';

/** The app's own git clone: updates are a fast-forward of it. */
export const appRoot = path.resolve(import.meta.dirname, '..', '..');

const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' };

/** First line of git's error worth showing. */
const errorLine = (text: string) =>
	text.split('\n').find((line) => /^(fatal|error):/.test(line)) ?? text.split('\n')[0] ?? '';

/**
 * Updates of the git clone in `root`.
 *
 * @param install Reinstalls the dependencies after an update that changed them.
 */
export function createUpdater(
	root: string,
	install: () => Promise<RunResult> = () =>
		run('pnpm', ['install', '--frozen-lockfile'], { cwd: root, timeoutMs: 300_000 })
) {
	const git = (...args: string[]) => run('git', args, { cwd: root, env: gitEnv, timeoutMs: 60_000 });

	/**
	 * Fetches and says whether a newer version is on GitHub. Never changes the clone.
	 */
	async function checkForUpdate(): Promise<UpdateStatus> {
		const remote = await git('remote', 'get-url', 'origin');

		if (!remote.ok)
			return { state: 'no-remote', message: 'This copy has no GitHub remote, so it has nothing to update from.' };

		const fetched = await git('fetch', '--quiet', 'origin');

		if (!fetched.ok) return { state: 'offline', message: `Couldn't reach GitHub (${errorLine(fetched.stderr)}).` };

		const upstream = await git('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}');

		if (!upstream.ok) return { state: 'error', message: 'The current branch has no branch on GitHub to follow.' };

		const behind = Number((await git('rev-list', '--count', 'HEAD..@{u}')).stdout) || 0;

		if (!behind) return { state: 'up-to-date' };

		const edited = (await git('status', '--porcelain', '--untracked-files=no')).stdout;

		if (edited) {
			return {
				state: 'local-changes',
				behind,
				message: 'Files of the app were changed on this Mac. Commit or undo them before updating.',
			};
		}

		return { state: 'available', behind };
	}

	return {
		/** The short commit this copy runs; empty when git can't say. */
		async currentCommit(): Promise<string> {
			const commit = await git('rev-parse', '--short', 'HEAD');

			return commit.ok ? commit.stdout : '';
		},

		checkForUpdate,

		/**
		 * Fast-forwards to GitHub and reinstalls dependencies when they changed. Never discards local
		 * changes or commits: anything other than a clean fast-forward is refused.
		 */
		async applyUpdate(): Promise<ApplyUpdateResult> {
			const status = await checkForUpdate();

			if (status.state === 'up-to-date') return { ok: true, updated: false };
			if (status.state !== 'available') return { ok: false, updated: false, message: status.message };

			const before = (await git('rev-parse', 'HEAD')).stdout;
			const merged = await git('merge', '--ff-only', '@{u}');

			if (!merged.ok) {
				return {
					ok: false,
					updated: false,
					message: `This copy has its own commits, so it can't update by itself (${errorLine(merged.stderr)}).`,
				};
			}

			const after = (await git('rev-parse', 'HEAD')).stdout;
			const depsChanged = (await git('diff', '--name-only', before, after, '--', 'package.json', 'pnpm-lock.yaml'))
				.stdout;

			if (depsChanged) {
				const installed = await install();

				if (!installed.ok) {
					return {
						ok: false,
						updated: true,
						message: `Updated, but installing the new dependencies failed: ${errorLine(installed.stderr)}`,
					};
				}
			}

			return { ok: true, updated: before !== after };
		},
	};
}
