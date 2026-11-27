import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildingPage, ensureBuilt, needsBuild, readStamp } from './build-check.ts';
import type { RunResult } from './run.ts';

async function withTempRoot(stamp: string | null, check: (root: string) => Promise<void>) {
	const root = await mkdtemp(path.join(tmpdir(), 'flow-build-check-'));

	try {
		if (stamp !== null) {
			await mkdir(path.join(root, 'dist'));
			await writeFile(path.join(root, 'dist', 'build.json'), stamp);
		}
		await check(root);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
}

test('needsBuild: missing stamp, other commit, same commit', () => {
	assert.equal(needsBuild(null, 'abc'), true);
	assert.equal(needsBuild({ commit: 'old' }, 'abc'), true);
	assert.equal(needsBuild({ commit: 'abc' }, 'abc'), false);
});

test('needsBuild without git uses an existing build', () => {
	assert.equal(needsBuild({ commit: 'abc' }, null), false);
	assert.equal(needsBuild({ commit: null }, null), false);
	assert.equal(needsBuild(null, null), true);
});

test('readStamp is null when the stamp is missing or unparsable', async () => {
	await withTempRoot(null, async (root) => assert.equal(await readStamp(path.join(root, 'dist')), null));
	await withTempRoot('not json', async (root) => assert.equal(await readStamp(path.join(root, 'dist')), null));
	await withTempRoot('{"commit":5}', async (root) => assert.equal(await readStamp(path.join(root, 'dist')), null));
	await withTempRoot('{"commit":"abc"}\n', async (root) => {
		assert.deepEqual(await readStamp(path.join(root, 'dist')), { commit: 'abc' });
	});
	await withTempRoot('{"commit":null}', async (root) => {
		assert.deepEqual(await readStamp(path.join(root, 'dist')), { commit: null });
	});
});

test('buildingPage escapes the message', () => {
	const html = buildingPage('<img src=x onerror=alert(1)> & "q"', true);

	assert.ok(!html.includes('<img'));
	assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &amp; &quot;q&quot;/);
	assert.match(html, /default-src 'none'/);
});

test('ensureBuilt builds when needed and reports the last error line on failure', async () => {
	await withTempRoot(null, async (root) => {
		const shown: string[] = [];
		const failed: RunResult = { ok: false, code: 1, stdout: '', stderr: 'x\nerror: Bad thing\n' };
		const result = await ensureBuilt({
			appRoot: root,
			head: async () => 'abc',
			build: async () => failed,
			show: (html) => shown.push(html),
		});

		assert.deepEqual(result, { ok: false, message: 'error: Bad thing' });
		assert.equal(shown.length, 2);
		assert.match(shown[0] ?? '', /Updating the app/);
		assert.match(shown[1] ?? '', /The app couldn't be built/);
		assert.match(shown[1] ?? '', /error: Bad thing/);
	});
});

test('ensureBuilt falls back to the last stdout line, then to a general message', async () => {
	await withTempRoot(null, async (root) => {
		const base = { appRoot: root, head: async () => 'abc', show: () => {} };
		const fromStdout = await ensureBuilt({
			...base,
			build: async () => ({ ok: false, code: 1, stdout: 'a\nfailed here\n\n', stderr: '\n' }),
		});
		const general = await ensureBuilt({
			...base,
			build: async () => ({ ok: false, code: null, stdout: '', stderr: '' }),
		});

		assert.deepEqual(fromStdout, { ok: false, message: 'failed here' });
		assert.deepEqual(general, { ok: false, message: "The app couldn't be built." });
	});
});

test('ensureBuilt shows only the building page when the build succeeds', async () => {
	await withTempRoot(null, async (root) => {
		const shown: string[] = [];
		const result = await ensureBuilt({
			appRoot: root,
			head: async () => 'abc',
			build: async () => ({ ok: true, code: 0, stdout: '', stderr: '' }),
			show: (html) => shown.push(html),
		});

		assert.deepEqual(result, { ok: true });
		assert.equal(shown.length, 1);
	});
});

test('ensureBuilt skips the build and shows nothing when the stamp matches', async () => {
	await withTempRoot('{"commit":"abc"}', async (root) => {
		let built = false;
		let shown = false;
		const result = await ensureBuilt({
			appRoot: root,
			head: async () => 'abc',
			build: async () => {
				built = true;
				return { ok: true, code: 0, stdout: '', stderr: '' };
			},
			show: () => {
				shown = true;
			},
		});

		assert.deepEqual(result, { ok: true });
		assert.equal(built, false);
		assert.equal(shown, false);
	});
});
