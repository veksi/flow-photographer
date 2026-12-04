import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { removeStaleRuns } from './stale-runs.ts';

const freshDir = () => mkdtemp(path.join(tmpdir(), 'flow-stale-runs-'));
const exists = (file: string) =>
	access(file).then(
		() => true,
		() => false
	);

test('removeStaleRuns: removes every run folder, and nothing else in the data folder', async (t) => {
	const dataDir = await freshDir();

	t.after(() => rm(dataDir, { recursive: true, force: true }));
	await mkdir(path.join(dataDir, 'runs', 'one'), { recursive: true });
	await mkdir(path.join(dataDir, 'runs', 'two'), { recursive: true });
	await writeFile(path.join(dataDir, 'runs', 'one', 'plan.json'), '{}');
	await writeFile(path.join(dataDir, 'settings.json'), 'kept');
	await mkdir(path.join(dataDir, 'sessions'));

	await removeStaleRuns(dataDir);

	assert.equal(await exists(path.join(dataDir, 'runs')), false);
	assert.equal(await readFile(path.join(dataDir, 'settings.json'), 'utf8'), 'kept');
	assert.equal(await exists(path.join(dataDir, 'sessions')), true);
});

test('removeStaleRuns: no runs folder is nothing to do, and a path that cannot be removed does not throw', async (t) => {
	const dataDir = await freshDir();

	t.after(() => rm(dataDir, { recursive: true, force: true }));
	await removeStaleRuns(dataDir);
	await removeStaleRuns(path.join(dataDir, 'missing', 'deeper'));
	// A file where the data folder should be: `rm` fails, and the start-up goes on.
	await writeFile(path.join(dataDir, 'file'), 'x');
	await removeStaleRuns(path.join(dataDir, 'file'));
});
