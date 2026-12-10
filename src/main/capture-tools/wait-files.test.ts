import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { clearWait, readWait, requestPause, takeAnswer, takePause, writeAnswer, writeWait } from './wait-files.ts';
import type { WaitFile } from './wait-files.ts';

async function runFolder(t: TestContext): Promise<string> {
	const runDir = await mkdtemp(path.join(tmpdir(), 'wait-files-test-'));

	t.after(() => rm(runDir, { recursive: true, force: true }));

	return runDir;
}

const wait: WaitFile = {
	id: 'w1',
	kind: 'asked',
	reason: 'Needs the code from the SMS',
	screenId: 'new-offer',
	lastNote: 'Typed the code.',
	inexact: false,
	deadline: '2026-12-10T10:00:00.000Z',
	error: null,
	refused: 0,
};

test('a wait is read back as written, and cleared', async (t) => {
	const runDir = await runFolder(t);

	assert.equal(await readWait(runDir), null);

	await writeWait(runDir, wait);
	assert.deepEqual(await readWait(runDir), wait);

	await clearWait(runDir);
	assert.equal(await readWait(runDir), null);
	// Clearing what is not there is fine.
	await clearWait(runDir);
});

test('a file that is not a wait reads as null', async (t) => {
	const runDir = await runFolder(t);

	for (const text of ['not json', '{}', JSON.stringify({ id: 5 })]) {
		await writeFile(path.join(runDir, 'wait.json'), text);
		assert.equal(await readWait(runDir), null, text);
	}
});

test('an answer is taken once', async (t) => {
	const runDir = await runFolder(t);

	await writeAnswer(runDir, { id: 'a', how: 'done', note: 'Typed the code.' });

	assert.deepEqual(await takeAnswer(runDir, 'a'), { id: 'a', how: 'done', note: 'Typed the code.' });
	assert.equal(await takeAnswer(runDir, 'a'), null);
	await assert.rejects(stat(path.join(runDir, 'answer.json')), { code: 'ENOENT' });
});

test('an answer for another wait is removed and not returned', async (t) => {
	const runDir = await runFolder(t);

	await writeAnswer(runDir, { id: 'a', how: 'skip', note: '' });

	assert.equal(await takeAnswer(runDir, 'b'), null);
	assert.equal(await takeAnswer(runDir, 'a'), null);
});

test('a file that is not an answer is removed and not returned', async (t) => {
	const runDir = await runFolder(t);

	await writeFile(path.join(runDir, 'answer.json'), JSON.stringify({ id: 'a', how: 'maybe', note: '' }));

	assert.equal(await takeAnswer(runDir, 'a'), null);
	await assert.rejects(stat(path.join(runDir, 'answer.json')), { code: 'ENOENT' });
});

test('a pause request is taken once', async (t) => {
	const runDir = await runFolder(t);

	assert.equal(await takePause(runDir), false);

	await requestPause(runDir);
	await requestPause(runDir);

	assert.equal(await takePause(runDir), true);
	assert.equal(await takePause(runDir), false);
});

test('every file is readable by its owner only', async (t) => {
	const runDir = await runFolder(t);

	await writeWait(runDir, wait);
	await writeAnswer(runDir, { id: 'a', how: 'continue', note: '' });
	await requestPause(runDir);

	for (const name of ['wait.json', 'answer.json', 'pause']) {
		assert.equal((await stat(path.join(runDir, name))).mode & 0o777, 0o600, name);
	}

	assert.equal(JSON.parse(await readFile(path.join(runDir, 'wait.json'), 'utf8')).id, 'w1');
});
