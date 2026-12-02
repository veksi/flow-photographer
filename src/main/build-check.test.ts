import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildErrorLine, buildingPage, ensureBuilt, forgetBuild, needsBuild, readStamp } from './build-check.ts';
import type { RunResult } from './run.ts';

/** A temp app root; a stamp also gets the window and the preload a real build leaves, unless `files` is false. */
async function withTempRoot(stamp: string | null, check: (root: string) => Promise<void>, files = true) {
	const root = await mkdtemp(path.join(tmpdir(), 'flow-build-check-'));

	try {
		if (stamp !== null) {
			await mkdir(path.join(root, 'dist', 'renderer'), { recursive: true });
			await writeFile(path.join(root, 'dist', 'build.json'), stamp);
			if (files) {
				await writeFile(path.join(root, 'dist', 'renderer', 'index.html'), '<!doctype html>');
				await writeFile(path.join(root, 'dist', 'preload.cjs'), '');
			}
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

test('readStamp is null when the window or the preload is missing, even with a good stamp', async () => {
	await withTempRoot(
		'{"commit":"abc"}',
		async (root) => {
			assert.equal(await readStamp(path.join(root, 'dist')), null);

			await writeFile(path.join(root, 'dist', 'renderer', 'index.html'), '<!doctype html>');
			assert.equal(await readStamp(path.join(root, 'dist')), null);

			await writeFile(path.join(root, 'dist', 'preload.cjs'), '');
			assert.deepEqual(await readStamp(path.join(root, 'dist')), { commit: 'abc' });
		},
		false
	);
});

test('forgetBuild removes the stamp, and is fine when there is none', async () => {
	await withTempRoot('{"commit":"abc"}', async (root) => {
		await forgetBuild(path.join(root, 'dist'));
		assert.equal(await readStamp(path.join(root, 'dist')), null);
		await forgetBuild(path.join(root, 'dist'));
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

/** The shape of a real `vite build` failure's stderr (trimmed): colours, a header, the message, stack frames, a dumped object. */
const viteFailure = [
	'\u001b[31m✗\u001b[39m Build failed in 40ms',
	'\u001b[31merror during build:',
	'\u001b[31mBuild failed with 1 error:',
	'',
	"\u001b[31m[UNRESOLVED_IMPORT] \u001b[0mCould not resolve './missing.ts' in main.ts",
	'   \u001b[38;5;246m╭─\u001b[0m\u001b[38;5;246m[\u001b[0m main.ts:1:8 \u001b[38;5;246m]\u001b[0m',
	' \u001b[38;5;240m  │\u001b[0m Module not found.',
	'\u001b[31m',
	'    at aggregateBindingErrorsIntoJsError (file:///app/node_modules/rolldown/dist/shared/error.mjs:50:18)',
	'    at async buildEnvironment (file:///app/node_modules/vite/dist/node/chunks/node.js:34787:66)',
	'    at async CAC.<anonymous> (file:///app/node_modules/vite/dist/node/cli.js:789:3) {',
	'  errors: [Getter/Setter]',
	'}\u001b[39m',
	'',
].join('\n');

test('ensureBuilt reports the build error from a real Vite failure, without colour codes, stack frames or a lone brace', async () => {
	await withTempRoot(null, async (root) => {
		const shown: string[] = [];
		const result = await ensureBuilt({
			appRoot: root,
			head: async () => 'abc',
			build: async () => ({ ok: false, code: 1, stdout: '', stderr: viteFailure }),
			show: (html) => shown.push(html),
		});

		assert.deepEqual(result, { ok: false, message: "[UNRESOLVED_IMPORT] Could not resolve './missing.ts' in main.ts" });
		assert.ok(!(result.ok === false && result.message.includes('\u001b')));
		assert.match(shown[1] ?? '', /Could not resolve/);
	});
});

test('ensureBuilt prefers a line that looks like an error, and skips stack frames and braces in the fallback', async () => {
	await withTempRoot(null, async (root) => {
		const base = { appRoot: root, head: async () => 'abc', show: () => {} };
		const withError = await ensureBuilt({
			...base,
			build: async () => ({
				ok: false,
				code: 1,
				stdout: '',
				stderr: 'starting\nSyntaxError: Unexpected token\n  at x (y:1:2)\n}\n',
			}),
		});
		const noError = await ensureBuilt({
			...base,
			build: async () => ({ ok: false, code: 1, stdout: '', stderr: 'it broke\n  at x (y:1:2)\n}\n' }),
		});

		assert.deepEqual(withError, { ok: false, message: 'SyntaxError: Unexpected token' });
		assert.deepEqual(noError, { ok: false, message: 'it broke' });
	});
});

test('buildingPage tells a failed build to quit and reopen the app, and only a failed one', () => {
	assert.match(buildingPage('x', true), /Quit the app and open it again to retry\./);
	assert.ok(!buildingPage('x', false).includes('Quit the app'));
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

test('buildErrorLine keeps the problems that follow the security-rules line', () => {
	const output = [
		'error during build:',
		"Error: index.html breaks the window's security rules:",
		"- The page must carry exactly one Content-Security-Policy meta tag with: default-src 'none'",
		'- Inline scripts are not allowed: script-src is self only',
		'    at transform (file:///app/vite/csp.ts:1:1)',
	].join('\n');
	const line = buildErrorLine(output);

	assert.ok(line?.includes('The page must carry'));
	assert.ok(line?.includes('Inline scripts are not allowed'));
	assert.ok(line?.includes('security rules'));
});
