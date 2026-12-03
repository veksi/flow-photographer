import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { screenStoreKey } from '../shared/screen-key.ts';
import type { FigmaPlacements, ScreenRef } from '../shared/types.ts';
import { createFigmaStore } from './figma-store.ts';

const projectId = '6f1c2a4e-9b3d-4c8e-a1f2-3d4e5f6a7b8c';
const ref: ScreenRef = { flowId: 'f1', screenId: 's1' };
const other: ScreenRef = { flowId: 'f1', screenId: 's2' };
const key = screenStoreKey('f1', 's1');
const otherKey = screenStoreKey('f1', 's2');
const now = '2026-12-03T10:00:00.000Z';
const later = '2026-12-03T11:00:00.000Z';
const sha = 'a'.repeat(64);

async function setup(t: TestContext) {
	const dataDir = await mkdtemp(path.join(tmpdir(), 'figma-store-test-'));

	t.after(() => rm(dataDir, { recursive: true, force: true }));

	const dir = path.join(dataDir, 'figma');
	const file = path.join(dir, `${projectId}.json`);

	return { dir, file, store: createFigmaStore({ dataDir }) };
}

const exists = (file: string) =>
	stat(file).then(
		() => true,
		() => false
	);

test('figma store: frames saved after the script read back without a picture yet', async (t) => {
	const { store } = await setup(t);

	await store.saveFrames(
		projectId,
		'AbC',
		[{ ref, variant: 'default', nodeId: '1:2' }],
		[{ flowId: 'f1', nodeId: '1:1' }],
		now
	);

	const placements = await store.get(projectId);

	assert.deepEqual(placements.frames[key]?.['default'], { fileKey: 'AbC', nodeId: '1:2', sha256: null, at: now });
	assert.deepEqual(placements.sections['f1'], { fileKey: 'AbC', nodeId: '1:1' });
});

test('figma store: a project with nothing saved has no placements', async (t) => {
	const { store } = await setup(t);

	assert.deepEqual(await store.get(projectId), { version: 1, frames: {}, sections: {} });
});

test('figma store: markPlaced records the posted bytes', async (t) => {
	const { store } = await setup(t);

	await store.saveFrames(projectId, 'AbC', [{ ref, variant: 'default', nodeId: '1:2' }], [], now);
	await store.markPlaced(projectId, ref, 'default', sha, later);

	assert.deepEqual((await store.get(projectId)).frames[key]?.['default'], {
		fileKey: 'AbC',
		nodeId: '1:2',
		sha256: sha,
		at: later,
	});
});

test('figma store: saving a frame again forgets the bytes placed in it', async (t) => {
	const { store } = await setup(t);

	await store.saveFrames(projectId, 'AbC', [{ ref, variant: 'default', nodeId: '1:2' }], [], now);
	await store.markPlaced(projectId, ref, 'default', sha, now);
	await store.saveFrames(projectId, 'AbC', [{ ref, variant: 'default', nodeId: '1:3' }], [], later);

	assert.deepEqual((await store.get(projectId)).frames[key]?.['default'], {
		fileKey: 'AbC',
		nodeId: '1:3',
		sha256: null,
		at: later,
	});
});

test('figma store: markPlaced without a saved frame changes nothing', async (t) => {
	const { store, file } = await setup(t);

	await store.markPlaced(projectId, ref, 'default', sha, now);

	assert.equal(await exists(file), false);

	await store.saveFrames(projectId, 'AbC', [{ ref, variant: 'default', nodeId: '1:2' }], [], now);
	const before = await store.get(projectId);

	await store.markPlaced(projectId, other, 'default', sha, later);
	await store.markPlaced(projectId, ref, 'dark', sha, later);

	assert.deepEqual(await store.get(projectId), before);
});

test('figma store: frames lists only the current file', async (t) => {
	const { store } = await setup(t);

	await store.saveFrames(
		projectId,
		'Old',
		[
			{ ref, variant: 'default', nodeId: '1:2' },
			{ ref: other, variant: 'default', nodeId: '1:3' },
		],
		[],
		now
	);
	await store.saveFrames(
		projectId,
		'AbC',
		[
			{ ref, variant: 'dark', nodeId: '2:2' },
			{ ref, variant: 'light', nodeId: '2:3' },
		],
		[],
		later
	);

	assert.deepEqual(await store.frames(projectId, 'AbC'), { [key]: ['dark', 'light'] });
	assert.deepEqual(await store.frames(projectId, 'Old'), { [key]: ['default'], [otherKey]: ['default'] });
	assert.deepEqual(await store.frames(projectId, 'Nowhere'), {});
});

test('figma store: a damaged entry is dropped, the rest kept', async (t) => {
	const { store, dir, file } = await setup(t);
	const good = { fileKey: 'AbC', nodeId: '1:2', sha256: sha, at: now };

	await mkdir(dir, { recursive: true });
	await writeFile(
		file,
		JSON.stringify({
			version: 1,
			frames: {
				[key]: {
					default: good,
					badNode: { ...good, nodeId: 'x' },
					badSha: { ...good, sha256: 'abc' },
					noFile: { nodeId: '1:2', sha256: null, at: now },
					pending: { ...good, sha256: null },
				},
				[otherKey]: { default: { ...good, nodeId: '1:2; drop' } },
			},
			sections: {
				f1: { fileKey: 'AbC', nodeId: '1:1' },
				f2: { fileKey: 'AbC', nodeId: 'x' },
			},
		})
	);

	const placements: FigmaPlacements = await store.get(projectId);

	assert.deepEqual(placements, {
		version: 1,
		frames: { [key]: { default: good, pending: { ...good, sha256: null } } },
		sections: { f1: { fileKey: 'AbC', nodeId: '1:1' } },
	});
	assert.equal((await readdir(dir)).length, 1);
});

test('figma store: a file that is not placements is kept aside and reads as empty', async (t) => {
	const { store, dir, file } = await setup(t);

	await mkdir(dir, { recursive: true });
	await writeFile(file, JSON.stringify({ version: 2, frames: {}, sections: {} }));

	assert.deepEqual(await store.get(projectId), { version: 1, frames: {}, sections: {} });
	assert.equal(await exists(file), false);
	assert.equal((await readdir(dir)).filter((name) => name.includes('.damaged-')).length, 1);
});

test('figma store: a variant named like an object property stays a plain entry', async (t) => {
	const { store, file } = await setup(t);

	await store.saveFrames(projectId, 'AbC', [{ ref, variant: '__proto__', nodeId: '1:2' }], [], now);

	assert.match(await readFile(file, 'utf8'), /"__proto__"/);
	assert.deepEqual(await store.frames(projectId, 'AbC'), { [key]: ['__proto__'] });
});

test('figma store: a project id that is not a uuid is refused', async (t) => {
	const { store } = await setup(t);

	await assert.rejects(store.get('../etc'), /Not a project id/);
	await assert.rejects(store.saveFrames('../etc', 'AbC', [], [], now), /Not a project id/);
});

test('figma store: remove deletes the file', async (t) => {
	const { store, file } = await setup(t);

	await store.saveFrames(projectId, 'AbC', [{ ref, variant: 'default', nodeId: '1:2' }], [], now);
	assert.equal(await exists(file), true);

	await store.remove(projectId);

	assert.equal(await exists(file), false);
	assert.deepEqual(await store.get(projectId), { version: 1, frames: {}, sections: {} });
	await store.remove(projectId);
});
