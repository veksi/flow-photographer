import { run } from './run.ts';
import type { RunResult } from './run.ts';

/** Git never waits for a password or a passphrase: a fetch that needs one fails instead. */
export const gitEnv: NodeJS.ProcessEnv = {
	...process.env,
	GIT_TERMINAL_PROMPT: '0',
	GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
};

export type Git = (cwd: string, args: string[]) => Promise<RunResult>;

export const git: Git = (cwd, args) => run('git', args, { cwd, env: gitEnv, timeoutMs: 60_000 });

/** The commit screenshots are compared against, and whether the fetch before it failed. */
export interface ComparedCommit {
	/** Null when git can't read the app repo (not a repo, no commits). */
	commit: string | null;
	fetchFailed: boolean;
}

export const fetchFailedNotice = "Couldn't fetch the app repo; using what was fetched last.";

/** The checks running now, by app repo. */
const running = new Map<string, Promise<ComparedCommit>>();

/**
 * The commit the test environment runs: the upstream of the app repo's current branch, fetched first,
 * or `HEAD` when the branch has no upstream (then nothing is fetched). Only fetches and reads: the
 * working tree, the index and local branches stay as they are. Checks of the same repo while one runs
 * share it, so they never race for git's locks.
 */
export function comparedCommit(appRepo: string, runGit: Git = git): Promise<ComparedCommit> {
	const current = running.get(appRepo);

	if (current) return current;

	const check = readComparedCommit(appRepo, runGit).finally(() => running.delete(appRepo));

	running.set(appRepo, check);

	return check;
}

async function readComparedCommit(appRepo: string, runGit: Git): Promise<ComparedCommit> {
	const commitOf = async (ref: string) => {
		const result = await runGit(appRepo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);

		return result.ok && result.stdout ? result.stdout : null;
	};
	const upstream = await runGit(appRepo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);

	if (!upstream.ok) return { commit: await commitOf('HEAD'), fetchFailed: false };

	const fetched = await runGit(appRepo, ['fetch', '--quiet']);

	return { commit: await commitOf('@{upstream}'), fetchFailed: !fetched.ok };
}
