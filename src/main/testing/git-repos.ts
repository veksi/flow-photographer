import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from '../run.ts';

/** Git for the test repos only: no global config, a made-up author. */
const env = {
	...process.env,
	GIT_CONFIG_GLOBAL: '/dev/null',
	GIT_CONFIG_NOSYSTEM: '1',
	GIT_AUTHOR_NAME: 'Test',
	GIT_AUTHOR_EMAIL: 'test@example.com',
	GIT_COMMITTER_NAME: 'Test',
	GIT_COMMITTER_EMAIL: 'test@example.com',
};

async function git(repo: string, ...args: string[]): Promise<string> {
	const result = await run('git', args, { cwd: repo, env });

	assert.ok(result.ok, `git ${args.join(' ')}: ${result.stderr}`);

	return result.stdout;
}

/**
 * Writes the files that have text, deletes those that are null, and commits what is staged. Something
 * staged before (a `git mv`) goes into the same commit.
 */
async function commit(repo: string, changes: Record<string, string | null>): Promise<void> {
	for (const [file, text] of Object.entries(changes)) {
		if (text === null) {
			await git(repo, 'rm', '--quiet', '--', file);
		} else {
			await mkdir(path.dirname(path.join(repo, file)), { recursive: true });
			await writeFile(path.join(repo, file), text);
			await git(repo, 'add', '--', file);
		}
	}
	await git(repo, 'commit', '--quiet', '-m', 'Change files');
}

/**
 * Throwaway repos in a temp folder: a stand-in for GitHub (`origin.git`), a clone that publishes new
 * commits (`publisher`) and the app's clone (`app`), which starts with `files` and its branch following
 * `origin/main`. Remove `root` when done.
 */
export async function createTestRepos(files: Record<string, string>) {
	const root = await mkdtemp(path.join(tmpdir(), 'flow-git-'));
	const origin = path.join(root, 'origin.git');
	const publisher = path.join(root, 'publish');
	const app = path.join(root, 'app');

	await git(root, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
	await git(root, 'clone', '--quiet', origin, publisher);
	await commit(publisher, files);
	await git(publisher, 'push', '--quiet', 'origin', 'HEAD:main');
	await git(root, 'clone', '--quiet', origin, app);

	return {
		root,
		app,
		publisher,
		git,
		head: (repo: string) => git(repo, 'rev-parse', 'HEAD'),
		/** Commits the changes in the publisher and pushes them; `null` deletes a file. Returns the new commit. */
		async publish(changes: Record<string, string | null>): Promise<string> {
			await commit(publisher, changes);
			await git(publisher, 'push', '--quiet', 'origin', 'HEAD:main');

			return git(publisher, 'rev-parse', 'HEAD');
		},
		remove: () => rm(root, { recursive: true, force: true }),
	};
}

export type TestRepos = Awaited<ReturnType<typeof createTestRepos>>;
