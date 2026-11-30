import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createQueue, damagedPath, readStored, writeAtomic } from './storage.ts';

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

const tempDir = () => mkdtemp(path.join(tmpdir(), 'flow-storage-'));
const asList = (stored: unknown) => (Array.isArray(stored) ? (stored as number[]) : null);

test('readStored reads a file that passes the check', async () => {
	const file = path.join(await tempDir(), 'a.json');

	await writeFile(file, '[1, 2]');
	assert.deepEqual(await readStored(file, asList, () => []), [1, 2]);
});

test('readStored reads a missing file as empty and creates nothing', async () => {
	const dir = await tempDir();

	assert.deepEqual(await readStored(path.join(dir, 'a.json'), asList, () => [0]), [0]);
	assert.deepEqual(await readdir(dir), []);
});

test('readStored moves a file that is not JSON or fails the check aside', async () => {
	for (const content of ['{ nope', '{"a": 1}']) {
		const dir = await tempDir();
		const file = path.join(dir, 'a.json');

		await writeFile(file, content);
		assert.deepEqual(await readStored(file, asList, () => []), []);
		await assert.rejects(stat(file));

		const [aside] = await readdir(dir);

		assert.match(aside ?? '', /^a\.damaged-/);
		assert.equal(await readFile(path.join(dir, aside ?? ''), 'utf8'), content);
	}
});

test('readStored throws a read error that is not a missing file and leaves the file', async () => {
	const dir = await tempDir();
	const file = path.join(dir, 'a.json');

	await mkdir(file);
	await assert.rejects(
		readStored(file, asList, () => []),
		{ code: 'EISDIR' }
	);
	assert.ok((await stat(file)).isDirectory());
	assert.deepEqual(await readdir(dir), ['a.json']);
});
