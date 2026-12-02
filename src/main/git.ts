import { run } from './run.ts';
import type { RunResult } from './run.ts';

/**
 * The environment git runs in, read when git is run so the PATH the login shell gave the app counts. Git never
 * waits for a password or a passphrase, and Git Credential Manager opens no login window: a fetch that needs one
 * fails instead. Git's messages are in English whatever the Mac's language, so a failure can be told apart by its
 * message.
 */
export const gitEnv = (): NodeJS.ProcessEnv => ({
	...process.env,
	GIT_TERMINAL_PROMPT: '0',
	GCM_INTERACTIVE: 'never',
	GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
	LC_ALL: 'C',
});

export type Git = (cwd: string, args: string[]) => Promise<RunResult>;

export const git: Git = (cwd, args) => run('git', args, { cwd, env: gitEnv(), timeoutMs: 60_000 });

/**
 * The fetch runs none of the app repo's hooks (its `core.hooksPath` may point at tracked scripts), starts no
 * garbage collection or maintenance, and leaves submodules alone: it only updates the remote-tracking branches.
 */
const fetchArgs = [
	'-c',
	'core.hooksPath=/dev/null',
	'-c',
	'gc.auto=0',
	'-c',
	'maintenance.auto=false',
	'fetch',
	'--quiet',
	'--no-recurse-submodules',
];

/** What git says when the current branch has no upstream, or HEAD is on no branch: the only failures that mean "use HEAD". */
const noUpstream = /^fatal: (no upstream configured for branch |HEAD does not point to a branch)/m;

/** The commit screenshots are compared against, and whether the fetch before it failed. */
export interface ComparedCommit {
	/** Null when git can't say: it can't read the app repo (not a repo, no commits), or the upstream can't be read. */
	commit: string | null;
	fetchFailed: boolean;
}

export const fetchFailedNotice = "Couldn't fetch the app repo; using what was fetched last.";

/** The checks running now, by app repo. */
const running = new Map<string, Promise<ComparedCommit>>();

/**
 * The commit the test environment runs: the upstream of the app repo's current branch, fetched first,
 * or `HEAD` when the branch has no upstream or HEAD is detached (then nothing is fetched); null when
 * git can't say. Only fetches and reads: the working tree, the index and local branches stay as they
 * are. Checks of the same repo while one runs share it, so they never race for git's locks.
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

	if (!upstream.ok) {
		// Any other failure (not a repo, a timeout, an upstream whose remote-tracking branch is gone) can't say which
		// commit the test environment runs; comparing against HEAD then could miss changes.
		return { commit: noUpstream.test(upstream.stderr) ? await commitOf('HEAD') : null, fetchFailed: false };
	}

	const fetched = await runGit(appRepo, fetchArgs);

	return { commit: await commitOf('@{upstream}'), fetchFailed: !fetched.ok };
}
