import assert from 'node:assert/strict';
import { access, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { comparedCommit, git, gitEnv } from './git.ts';
import type { Git } from './git.ts';
import { createTestRepos } from './testing/git-repos.ts';

const files = { 'src/pages/offers.tsx': 'v1', 'README.md': 'one' };

async function repos(t: TestContext) {
	const made = await createTestRepos(files);

	t.after(made.remove);

	return made;
}

/** The real `git`, keeping each call's args. */
function recording() {
	const calls: string[][] = [];
	const runGit: Git = (cwd, args) => {
		calls.push(args);

		return git(cwd, args);
	};

	return { calls, runGit, fetches: () => calls.filter((args) => args.includes('fetch')).length };
}

test('with an upstream it fetches and compares against it, and never touches the working tree', async (t) => {
	const r = await repos(t);
	const before = await r.head(r.app);
	const published = await r.publish({ 'src/pages/offers.tsx': 'v2' });

	assert.deepEqual(await comparedCommit(r.app), { commit: published, fetchFailed: false });
	assert.equal(await r.head(r.app), before);
	assert.equal(await r.git(r.app, 'status', '--porcelain'), '');
	assert.equal(await readFile(path.join(r.app, 'src/pages/offers.tsx'), 'utf8'), 'v1');
});

test('without an upstream it compares against HEAD and does not fetch', async (t) => {
	const r = await repos(t);
	const { calls, runGit, fetches } = recording();

	await r.publish({ 'src/pages/offers.tsx': 'v2' });
	await r.git(r.app, 'checkout', '--quiet', '-b', 'local');

	assert.deepEqual(await comparedCommit(r.app, runGit), { commit: await r.head(r.app), fetchFailed: false });
	assert.equal(fetches(), 0, JSON.stringify(calls));
});

test('a detached HEAD compares against HEAD and does not fetch', async (t) => {
	const r = await repos(t);
	const { calls, runGit, fetches } = recording();

	await r.publish({ 'src/pages/offers.tsx': 'v2' });
	await r.git(r.app, 'checkout', '--quiet', '--detach');

	assert.deepEqual(await comparedCommit(r.app, runGit), { commit: await r.head(r.app), fetchFailed: false });
	assert.equal(fetches(), 0, JSON.stringify(calls));
});

test('an upstream whose remote-tracking branch is gone has no commit, not HEAD', async (t) => {
	const r = await repos(t);
	const { calls, runGit, fetches } = recording();

	await r.publish({ 'src/pages/offers.tsx': 'v2' });
	await r.git(r.app, 'update-ref', '-d', 'refs/remotes/origin/main');

	assert.deepEqual(await comparedCommit(r.app, runGit), { commit: null, fetchFailed: false });
	assert.equal(fetches(), 0, JSON.stringify(calls));
});

test("the fetch runs none of the app repo's hooks", async (t) => {
	const r = await repos(t);
	const hooks = path.join(r.root, 'hooks');
	const marker = path.join(r.root, 'hook-ran');
	const hook = path.join(hooks, 'reference-transaction');

	await mkdir(hooks);
	await writeFile(hook, `#!/bin/sh\ntouch '${marker}'\n`);
	await chmod(hook, 0o755);
	await r.git(r.app, 'config', 'core.hooksPath', hooks);

	const published = await r.publish({ 'src/pages/offers.tsx': 'v2' });

	assert.deepEqual(await comparedCommit(r.app), { commit: published, fetchFailed: false });
	await assert.rejects(access(marker), 'the hook never ran');
});

test('a failed fetch uses what was fetched last and says so', async (t) => {
	const r = await repos(t);
	const cloned = await r.head(r.app);

	await r.publish({ 'src/pages/offers.tsx': 'v2' });
	await r.git(r.app, 'remote', 'set-url', 'origin', path.join(r.root, 'missing.git'));

	assert.deepEqual(await comparedCommit(r.app), { commit: cloned, fetchFailed: true });
});

test('two checks at once share one fetch', async (t) => {
	const r = await repos(t);
	const { runGit, fetches } = recording();
	const published = await r.publish({ 'src/pages/offers.tsx': 'v2' });
	const [first, second] = await Promise.all([comparedCommit(r.app, runGit), comparedCommit(r.app, runGit)]);

	assert.equal(fetches(), 1);
	assert.equal(first.commit, published);
	assert.deepEqual(second, first);

	// Once it is done, the next check fetches again.
	await comparedCommit(r.app, runGit);
	assert.equal(fetches(), 2);
});

test('a folder that is not a git repo has no commit', async (t) => {
	const folder = await mkdtemp(path.join(tmpdir(), 'flow-not-git-'));

	t.after(() => rm(folder, { recursive: true, force: true }));

	assert.deepEqual(await comparedCommit(folder), { commit: null, fetchFailed: false });
	assert.deepEqual(await comparedCommit(path.join(folder, 'gone')), { commit: null, fetchFailed: false });
});

test('git never asks for a password, and always speaks English', () => {
	const env = gitEnv();

	assert.equal(env.GIT_TERMINAL_PROMPT, '0');
	assert.equal(env.GCM_INTERACTIVE, 'never');
	assert.match(String(env.GIT_SSH_COMMAND), /BatchMode=yes/);
	assert.equal(env.LC_ALL, 'C');
});

test("git's environment is read when it is used, so a PATH set after the import counts", (t) => {
	const before = process.env.PATH;

	t.after(() => {
		process.env.PATH = before;
	});
	process.env.PATH = '/after/the/import:/usr/bin';

	assert.equal(gitEnv().PATH, '/after/the/import:/usr/bin');
});
