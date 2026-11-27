import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createQueue, damagedPath, writeAtomic } from './storage.ts';

test('a queue runs changes one at a time, in the order they were asked for', async () => {
	const exclusive = createQueue();
	const log: string[] = [];
	const slow = exclusive(async () => {
		log.push('slow starts');
		await new Promise((resolve) => setTimeout(resolve, 20));
		log.push('slow ends');

		return 1;
	});
	const quick = exclusive(async () => {
		log.push('quick');

		return 2;
	});

	assert.deepEqual(await Promise.all([slow, quick]), [1, 2]);
	assert.deepEqual(log, ['slow starts', 'slow ends', 'quick']);
});

test('a change that fails rejects for its caller and lets the next one run', async () => {
	const exclusive = createQueue();
	const failed = exclusive(async () => {
		throw new Error('disk full');
	});
	const next = exclusive(async () => 'saved');

	await assert.rejects(failed, /disk full/);
	assert.equal(await next, 'saved');
});

test('damagedPath names a copy next to the file, different each time', () => {
	const file = path.join('/data', 'projects.json');
	const first = damagedPath(file);

	assert.match(first, /^\/data\/projects\.damaged-\d+-[0-9a-f]{8}\.json$/);
	assert.notEqual(damagedPath(file), first);
});

test('writeAtomic writes the text with the mode and leaves no temporary file', async () => {
	const dir = await mkdtemp(path.join(tmpdir(), 'flow-storage-'));
	const file = path.join(dir, 'session.json');

	await writeAtomic(file, 'first', 0o600);
	await writeAtomic(file, 'second', 0o600);

	assert.equal(await readFile(file, 'utf8'), 'second');
	assert.equal((await stat(file)).mode & 0o777, 0o600);
	assert.deepEqual(await readdir(dir), ['session.json']);
});
