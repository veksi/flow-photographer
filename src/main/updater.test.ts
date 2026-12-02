import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { run } from './run.ts';
import type { RunResult } from './run.ts';
import { createUpdater } from './updater.ts';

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

async function git(cwd: string, ...args: string[]): Promise<string> {
	const result = await run('git', args, { cwd, env });

	assert.ok(result.ok, `git ${args.join(' ')}: ${result.stderr}`);

	return result.stdout;
}

async function commit(repo: string, file: string, text: string): Promise<void> {
	await writeFile(path.join(repo, file), text);
	await git(repo, 'add', file);
	await git(repo, 'commit', '--quiet', '-m', `Change ${file}`);
}

/**
 * A stand-in for GitHub (`origin.git`), the app's clone (`app`) and a second clone that publishes
 * new versions (`publish`). The updater under test only ever sees `app`.
 */
async function setup(installResult: RunResult = { ok: true, stdout: '', stderr: '', code: 0 }) {
	const root = await mkdtemp(path.join(tmpdir(), 'flow-updater-'));
	const origin = path.join(root, 'origin.git');
	const app = path.join(root, 'app');
	const publisher = path.join(root, 'publish');

	await git(root, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
	await git(root, 'clone', '--quiet', origin, publisher);
	await commit(publisher, 'package.json', '{"version":"1"}');
	await commit(publisher, 'README.md', 'one');
	await git(publisher, 'push', '--quiet', 'origin', 'HEAD:main');
	await git(root, 'clone', '--quiet', origin, app);

	let installs = 0;
	const updater = createUpdater(app, async () => {
		installs += 1;

		return installResult;
	});

	return {
		app,
		updater,
		installs: () => installs,
		head: (repo: string) => git(repo, 'rev-parse', 'HEAD'),
		/** Puts a new commit on the stand-in for GitHub. */
		async publish(file: string, text: string) {
			await commit(publisher, file, text);
			await git(publisher, 'push', '--quiet', 'origin', 'HEAD:main');

			return git(publisher, 'rev-parse', 'HEAD');
		},
	};
}

test('a clone with nothing new is up to date, and updating changes nothing', async () => {
	const { app, updater, installs, head } = await setup();
	const before = await head(app);

	assert.deepEqual(await updater.checkForUpdate(), { state: 'up-to-date' });
	assert.deepEqual(await updater.applyUpdate(), { ok: true, updated: false });
	assert.equal(await head(app), before);
	assert.equal(installs(), 0);
});

test('checking says how many commits are new, without changing the clone', async () => {
	const { app, updater, publish, head } = await setup();
	const before = await head(app);

	await publish('README.md', 'two');
	await publish('README.md', 'three');

	assert.deepEqual(await updater.checkForUpdate(), { state: 'available', behind: 2 });
	assert.equal(await head(app), before);
});

test('updating fast-forwards to the new version, without reinstalling when dependencies are the same', async () => {
	const { app, updater, publish, installs, head } = await setup();
	const published = await publish('README.md', 'two');

	assert.deepEqual(await updater.applyUpdate(), { ok: true, updated: true });
	assert.equal(await head(app), published);
	assert.equal(await readFile(path.join(app, 'README.md'), 'utf8'), 'two');
	assert.equal(installs(), 0);
});

test('updating reinstalls the dependencies when package.json or the lockfile changed', async () => {
	const first = await setup();

	await first.publish('package.json', '{"version":"2"}');
	assert.deepEqual(await first.updater.applyUpdate(), { ok: true, updated: true });
	assert.equal(first.installs(), 1);

	const second = await setup();

	await second.publish('pnpm-lock.yaml', 'lockfileVersion: 9');
	assert.deepEqual(await second.updater.applyUpdate(), { ok: true, updated: true });
	assert.equal(second.installs(), 1);
});

test('a failed reinstall is reported, with the update already in place', async () => {
	const { app, updater, publish, head } = await setup({
		ok: false,
		stdout: '',
		stderr: 'error: registry unreachable',
		code: 1,
	});
	const published = await publish('package.json', '{"version":"2"}');
	const result = await updater.applyUpdate();

	assert.equal(result.ok, false);
	assert.equal(result.updated, true);
	assert.match(String(result.message), /installing the new dependencies failed: error: registry unreachable/);
	assert.equal(await head(app), published);
});

test('files changed on this Mac block the update and are left as they are', async () => {
	const { app, updater, publish, installs, head } = await setup();
	const before = await head(app);

	await publish('README.md', 'two');
	await writeFile(path.join(app, 'README.md'), 'my own notes');

	const status = await updater.checkForUpdate();

	assert.equal(status.state, 'local-changes');
	assert.equal(status.behind, 1);

	const result = await updater.applyUpdate();

	assert.equal(result.ok, false);
	assert.equal(result.updated, false);
	assert.match(String(result.message), /Commit or undo them/);
	assert.equal(await readFile(path.join(app, 'README.md'), 'utf8'), 'my own notes');
	assert.equal(await head(app), before);
	assert.equal(installs(), 0);
});

test('a new file of the designer does not block the update, and stays', async () => {
	const { app, updater, publish } = await setup();

	await publish('README.md', 'two');
	await writeFile(path.join(app, 'notes.txt'), 'mine');

	assert.deepEqual(await updater.applyUpdate(), { ok: true, updated: true });
	assert.equal(await readFile(path.join(app, 'notes.txt'), 'utf8'), 'mine');
});

test('a clone with its own commits is never merged, rebased or reset', async () => {
	const { app, updater, publish, installs, head } = await setup();

	await commit(app, 'local.txt', 'my own commit');

	const mine = await head(app);

	await publish('README.md', 'two');

	const result = await updater.applyUpdate();

	assert.equal(result.ok, false);
	assert.equal(result.updated, false);
	assert.match(String(result.message), /has its own commits/);
	assert.equal(await head(app), mine);
	assert.equal(await readFile(path.join(app, 'local.txt'), 'utf8'), 'my own commit');
	assert.equal(await readFile(path.join(app, 'README.md'), 'utf8'), 'one');
	assert.equal(installs(), 0);
});

test('a clone without a remote has nothing to update from', async () => {
	const { app, updater } = await setup();

	await git(app, 'remote', 'remove', 'origin');

	assert.equal((await updater.checkForUpdate()).state, 'no-remote');
	assert.equal((await updater.applyUpdate()).ok, false);
});

test('a remote that cannot be reached is reported as offline', async () => {
	const { app, updater } = await setup();

	await git(app, 'remote', 'set-url', 'origin', path.join(app, '..', 'gone.git'));

	const status = await updater.checkForUpdate();

	assert.equal(status.state, 'offline');
	assert.match(String(status.message), /Couldn't reach GitHub/);
});

test('currentCommit is the short commit of the clone', async () => {
	const { app, updater, head } = await setup();
	const short = await updater.currentCommit();

	assert.match(short, /^[0-9a-f]{7,}$/);
	assert.ok((await head(app)).startsWith(short));
});

test("the error line is git's English message, whatever the Mac's language", async (t) => {
	const { updater } = await setup();
	// A stand-in `git` that answers in German unless it is told to speak English, as a translated git would.
	const bin = await mkdtemp(path.join(tmpdir(), 'flow-fake-git-'));
	const fake = path.join(bin, 'git');

	await writeFile(
		fake,
		`#!/bin/sh
case "$1" in
	remote) exit 0 ;;
esac
if [ "$LC_ALL" = "C" ]; then echo "fatal: unable to access the remote" >&2; else echo "fatal: Zugriff auf das Remote nicht moeglich" >&2; fi
exit 1
`
	);
	await chmod(fake, 0o755);

	const saved = { PATH: process.env.PATH, LANG: process.env.LANG, LC_ALL: process.env.LC_ALL };

	t.after(() => {
		for (const [name, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	});
	process.env.PATH = `${bin}:${saved.PATH}`;
	process.env.LANG = 'de_DE.UTF-8';
	delete process.env.LC_ALL;

	assert.deepEqual(await updater.checkForUpdate(), {
		state: 'offline',
		message: "Couldn't reach GitHub (fatal: unable to access the remote).",
	});
});
