import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { screenStoreKey } from '../shared/screen-key.ts';
import type { MaskReport, ScreenAttempt, ScreenRef, TriedStep } from '../shared/types.ts';
import { captureFile, createCaptureStore, pngSize, safeSegment } from './captures.ts';
import { testPng } from './testing/png.ts';

const projectId = '6f1c2a4e-9b3d-4c8e-a1f2-3d4e5f6a7b8c';
const ref: ScreenRef = { flowId: 'offers', screenId: 'summary' };
const key = screenStoreKey(ref.flowId, ref.screenId);

/** A 2 x 3 pixel PNG. */
const png = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAADklEQVR4nGNoAAMGFAoAXpUJAdY1eq0AAAAASUVORK5CYII=',
	'base64'
);
/** The same size, other bytes. */
const otherPng = Buffer.concat([png.subarray(0, png.length - 12), Buffer.from('extra'), png.subarray(png.length - 12)]);
const masked: MaskReport = {
	counts: { email: 1, iban: 0, phone: 0, card: 0, secret: 0 },
	selectors: {},
	invalid: [],
	areas: [],
};
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

async function setup() {
	const dataDir = await mkdtemp(path.join(tmpdir(), 'flow-captures-'));
	const folder = path.join(await mkdtemp(path.join(tmpdir(), 'flow-shots-')), 'Shop');
	const store = createCaptureStore({ dataDir });
	const meta = (variant: string, at = '2026-11-30T10:00:00.000Z', place = 1) => ({
		file: captureFile(folder, ref.flowId, place, ref.screenId, variant),
		folder,
		takenAt: at,
		commit: 'abc1234',
		masked,
	});

	return { dataDir, folder, store, meta };
}

const recordFile = (dataDir: string) => path.join(dataDir, 'captures', `${projectId}.json`);

test('safeSegment keeps plain ids and slugs the rest with a short hash', () => {
	assert.equal(safeSegment('offer-summary'), 'offer-summary');

	const shape = /^[a-z0-9-]{1,48}-[0-9a-f]{8}$/;
	const odd = ['../x', 'a/b', '.', '', 'x'.repeat(200), 'Offer Summary', 'a--b', '-a'];

	for (const id of odd) assert.match(safeSegment(id), shape, JSON.stringify(id));
	assert.notEqual(safeSegment('a/b'), safeSegment('a-b'));
	assert.notEqual(safeSegment('a/b'), safeSegment('a\\b'));
	assert.equal(safeSegment('a/b'), safeSegment('a/b'));
	assert.ok(!safeSegment('../x').includes('/') && !safeSegment('../x').includes('.'));
});

test('captureFile puts files in the screenshot folder and nowhere else', () => {
	assert.equal(
		captureFile('/pics/Shop', 'offers', 3, 'summary', '1440-light'),
		'/pics/Shop/offers/03-summary/1440-light.png'
	);
	assert.equal(
		captureFile('/pics/Shop', 'offers', 12, 'summary', 'default'),
		'/pics/Shop/offers/12-summary/default.png'
	);
	assert.ok(captureFile('/pics/Shop', '../../etc', 1, '../../passwd', 'default').startsWith('/pics/Shop/'));
	assert.throws(() => captureFile('/pics/Shop', 'offers', 1, 'summary', '../x'), /Not a variant name/);
});

test('pngSize reads the size and refuses anything else', () => {
	assert.deepEqual(pngSize(png), { width: 2, height: 3 });
	assert.throws(() => pngSize(Buffer.from('hello')), /Not a PNG\./);
	assert.throws(() => pngSize(Buffer.alloc(0)), /Not a PNG\./);
	assert.throws(
		() => pngSize(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(30)])),
		/Not a PNG\./
	);
});

test('saveImage writes the file and records its hash and size', async () => {
	const { store, meta } = await setup();
	const info = meta('default');
	const entry = await store.saveImage(projectId, ref, 'default', png, info);

	assert.deepEqual(await readFile(info.file), png);
	assert.equal(entry.sha256, sha(png));
	assert.equal(entry.width, 2);
	assert.equal(entry.height, 3);
	assert.equal(entry.previous, null);
	assert.equal(entry.file, info.file);
	assert.equal(entry.commit, 'abc1234');
	assert.deepEqual(entry.masked, masked);
	assert.deepEqual((await store.get(projectId)).screens[key]?.captures['default'], entry);
});

test('saveImage refuses bytes that are not a PNG and a file outside the folder', async () => {
	const { store, meta, folder } = await setup();

	await assert.rejects(store.saveImage(projectId, ref, 'default', Buffer.from('nope'), meta('default')), /Not a PNG/);
	await assert.rejects(
		store.saveImage(projectId, ref, 'default', png, { ...meta('default'), file: path.join(folder, '..', 'x.png') }),
		/outside/
	);
	await assert.rejects(
		store.saveImage(projectId, ref, 'default', png, { ...meta('default'), file: path.join(folder, 'x.jpg') }),
		/\.png/
	);
});

test('a second capture keeps the first as previous', async () => {
	const { store, meta } = await setup();

	const first = await store.saveImage(projectId, ref, 'default', png, meta('default'));
	const second = await store.saveImage(
		projectId,
		ref,
		'default',
		otherPng,
		meta('default', '2026-12-01T10:00:00.000Z')
	);

	assert.equal(second.previous?.sha256, first.sha256);
	assert.equal(second.previous?.takenAt, '2026-11-30T10:00:00.000Z');
	assert.equal(second.previous?.commit, 'abc1234');
	assert.equal(second.sha256, sha(otherPng));
	assert.deepEqual(await store.image(projectId, ref, 'default', 'previous', meta('default').folder), png);
	assert.deepEqual(await store.image(projectId, ref, 'default', 'current', meta('default').folder), otherPng);

	const third = await store.saveImage(projectId, ref, 'default', png, meta('default', '2026-12-02T10:00:00.000Z'));

	assert.equal(third.previous?.sha256, sha(otherPng));
	assert.ok(third.previous && !('previous' in third.previous));
});

test('another variant has its own current and previous', async () => {
	const { store, meta, folder } = await setup();

	await store.saveImage(projectId, ref, '1440', png, meta('1440'));
	await store.saveImage(projectId, ref, '390', otherPng, meta('390'));

	assert.deepEqual(await store.image(projectId, ref, '1440', 'current', folder), png);
	assert.deepEqual(await store.image(projectId, ref, '390', 'current', folder), otherPng);
	assert.equal(await store.image(projectId, ref, '390', 'previous', folder), null);
	assert.equal(await store.image(projectId, ref, 'default', 'current', folder), null);
});

test('a capture at a new path moves the old file out', async () => {
	const { store, meta, dataDir, folder } = await setup();
	const first = meta('default');
	const second = meta('default', '2026-12-01T10:00:00.000Z', 2);

	await store.saveImage(projectId, ref, 'default', png, first);

	const entry = await store.saveImage(projectId, ref, 'default', otherPng, second);

	await assert.rejects(stat(first.file));
	assert.deepEqual(await readFile(second.file), otherPng);
	assert.equal(entry.file, second.file);
	assert.deepEqual(await store.image(projectId, ref, 'default', 'previous', folder), png);
	assert.ok(
		(await stat(path.join(dataDir, 'captures', projectId, 'previous', 'offers', 'summary', 'default.png'))).isFile()
	);
});

test('a capture whose old file is gone keeps the earlier previous', async () => {
	const { store, meta, folder } = await setup();
	const info = meta('default');

	await store.saveImage(projectId, ref, 'default', png, info);
	await store.saveImage(projectId, ref, 'default', otherPng, info);
	await rm(info.file);

	const entry = await store.saveImage(projectId, ref, 'default', png, info);

	assert.equal(entry.previous?.sha256, sha(png));
	assert.deepEqual(await store.image(projectId, ref, 'default', 'previous', folder), png);
});

test('image reads only a .png inside the screenshot folder, or the previous folder', async () => {
	const { store, meta, dataDir, folder } = await setup();

	await store.saveImage(projectId, ref, 'default', png, meta('default'));

	const stored = JSON.parse(await readFile(recordFile(dataDir), 'utf8'));
	const outside = path.join(await mkdtemp(path.join(tmpdir(), 'flow-outside-')), 'secret.png');

	await writeFile(outside, png);
	for (const file of ['/etc/hosts', outside, path.join(folder, '..', 'x.png'), path.join(folder, 'offers.txt')]) {
		stored.screens[key].captures.default.file = file;
		await writeFile(recordFile(dataDir), JSON.stringify(stored));
		assert.equal(await store.image(projectId, ref, 'default', 'current', folder), null, file);
	}
});

test('a capture never deletes or copies a file the record names outside the folder', async () => {
	const { store, meta, dataDir } = await setup();

	await store.saveImage(projectId, ref, 'default', png, meta('default'));

	const outside = path.join(await mkdtemp(path.join(tmpdir(), 'flow-outside-')), 'keep.png');
	const stored = JSON.parse(await readFile(recordFile(dataDir), 'utf8'));

	await writeFile(outside, Buffer.from('mine'));
	stored.screens[key].captures.default.file = outside;
	await writeFile(recordFile(dataDir), JSON.stringify(stored));

	const entry = await store.saveImage(projectId, ref, 'default', otherPng, meta('default', '2026-12-01T10:00:00.000Z'));

	assert.equal((await readFile(outside)).toString(), 'mine');
	assert.equal(entry.previous, null);
});

test('image refuses a variant that is not a name', async () => {
	const { store, folder } = await setup();

	await assert.rejects(store.image(projectId, ref, '../x', 'previous', folder), /Not a variant name/);
});

const step = (n: number): TriedStep => ({ tool: 'click', detail: `step ${n}`, refused: null });
const attempt = (tried: TriedStep[]): ScreenAttempt => ({
	at: '2026-11-30T10:00:00.000Z',
	outcome: 'taken',
	reason: null,
	tried,
	blockedWrites: false,
});

test('recordAttempt keeps the last 60 steps', async () => {
	const { store } = await setup();

	await store.recordAttempt(projectId, ref, attempt(Array.from({ length: 75 }, (_, i) => step(i + 1))));

	const last = (await store.get(projectId)).screens[key]?.last;

	assert.equal(last?.tried.length, 60);
	assert.equal(last?.tried[0]?.detail, 'step 16');
	assert.equal(last?.tried[59]?.detail, 'step 75');
});

test('recordAttempt keeps the screen’s captures and replaces its last attempt', async () => {
	const { store, meta } = await setup();

	await store.saveImage(projectId, ref, 'default', png, meta('default'));
	await store.recordAttempt(projectId, ref, attempt([step(1)]));
	await store.recordAttempt(projectId, ref, { ...attempt([step(2)]), outcome: 'couldnt', reason: 'No button.' });

	const screen = (await store.get(projectId)).screens[key];

	assert.equal(screen?.last?.outcome, 'couldnt');
	assert.equal(screen?.last?.tried.length, 1);
	assert.deepEqual(Object.keys(screen?.captures ?? {}), ['default']);
});

test('setLastRun stores the summary', async () => {
	const { store } = await setup();
	const summary = {
		finishedAt: '2026-11-30T10:05:00.000Z',
		taken: 3,
		couldnt: 1,
		recipeBroke: 0,
		images: 6,
		missedImages: ['Offer summary at 390'],
		blocked: [{ method: 'POST', path: '/api/offers', count: 2 }],
		unmatched: [{ selector: '.x', screens: 1 }],
		invalid: [],
		loginExpired: false,
		cancelled: false,
		changed: 1,
		newScreens: 0,
		explain: 'done' as const,
	};

	await store.setLastRun(projectId, summary);
	assert.deepEqual((await store.get(projectId)).lastRun, summary);
});

test('a last run saved before missed images were counted reads as having none', async () => {
	const { store, dataDir } = await setup();
	const older = {
		finishedAt: '2026-11-30T10:05:00.000Z',
		taken: 1,
		couldnt: 0,
		recipeBroke: 0,
		images: 1,
		blocked: [],
		unmatched: [],
		invalid: [],
		loginExpired: false,
		cancelled: false,
	};

	await mkdir(path.dirname(recordFile(dataDir)), { recursive: true });
	await writeFile(recordFile(dataDir), JSON.stringify({ version: 1, screens: {}, lastRun: older }));

	assert.deepEqual((await store.get(projectId)).lastRun, {
		...older,
		missedImages: [],
		changed: 0,
		newScreens: 0,
		explain: 'off',
	});
});

test('a last run saved before changes were counted reads as none changed, none new and not explained', async () => {
	const { store, dataDir } = await setup();
	const stored = {
		finishedAt: '2026-11-30T10:05:00.000Z',
		taken: 1,
		couldnt: 0,
		recipeBroke: 0,
		images: 1,
		missedImages: [],
		blocked: [],
		unmatched: [],
		invalid: [],
		loginExpired: false,
		cancelled: false,
	};

	await mkdir(path.dirname(recordFile(dataDir)), { recursive: true });
	for (const odd of [{}, { changed: '3', newScreens: null, explain: 'maybe' }, { changed: Infinity, explain: 5 }]) {
		await writeFile(recordFile(dataDir), JSON.stringify({ version: 1, screens: {}, lastRun: { ...stored, ...odd } }));

		const lastRun = (await store.get(projectId)).lastRun;

		assert.deepEqual(
			lastRun && [lastRun.changed, lastRun.newScreens, lastRun.explain],
			[0, 0, 'off'],
			JSON.stringify(odd)
		);
	}
});

test('an empty record is returned when nothing is stored', async () => {
	const { store } = await setup();

	assert.deepEqual(await store.get(projectId), { version: 1, screens: {}, lastRun: null });
});

test('a damaged record is kept aside and reads as empty', async () => {
	const { store, dataDir, meta } = await setup();

	await store.saveImage(projectId, ref, 'default', png, meta('default'));
	await writeFile(recordFile(dataDir), '{ nope');

	assert.deepEqual(await store.get(projectId), { version: 1, screens: {}, lastRun: null });
	assert.ok((await readdir(path.join(dataDir, 'captures'))).some((name) => name.includes('.damaged-')));
});

test('entries of the wrong shape are dropped on read', async () => {
	const { store, dataDir, meta } = await setup();

	await store.saveImage(projectId, ref, 'default', png, meta('default'));
	await store.saveImage(projectId, ref, 'default', otherPng, meta('default'));

	const stored = JSON.parse(await readFile(recordFile(dataDir), 'utf8'));

	stored.screens[key].captures['390'] = { file: 5 };
	stored.screens[key].captures.default.previous = { file: 'x' };
	stored.screens[key].last = { outcome: 'exploded' };
	await writeFile(recordFile(dataDir), JSON.stringify(stored));

	const screen = (await store.get(projectId)).screens[key];

	assert.deepEqual(Object.keys(screen?.captures ?? {}), ['default']);
	assert.equal(screen?.captures['default']?.previous, null);
	assert.equal(screen?.last, null);
});

test('remove deletes the record and the previous images, not the screenshot folder', async () => {
	const { store, meta, dataDir } = await setup();
	const info = meta('default');

	await store.saveImage(projectId, ref, 'default', png, info);
	await store.saveImage(projectId, ref, 'default', otherPng, info);
	await store.remove(projectId);

	await assert.rejects(stat(recordFile(dataDir)));
	await assert.rejects(stat(path.join(dataDir, 'captures', projectId)));
	assert.deepEqual(await readFile(info.file), otherPng);
	await store.remove(projectId);
});

test('a project id that is not a UUID is refused', async () => {
	const { store, folder } = await setup();

	await assert.rejects(store.get('../evil'), /Not a project id/);
	await assert.rejects(store.image('../evil', ref, 'default', 'current', folder), /Not a project id/);
	await assert.rejects(store.remove('../evil'), /Not a project id/);
});

test('a record that cannot be read is an error, not an empty record, and stays as it is', async () => {
	const { store, dataDir, meta } = await setup();

	await mkdir(recordFile(dataDir), { recursive: true });
	await assert.rejects(store.get(projectId), { code: 'EISDIR' });
	await assert.rejects(store.saveImage(projectId, ref, 'default', png, meta('default')), { code: 'EISDIR' });
	await assert.rejects(store.recordAttempt(projectId, ref, attempt([])), { code: 'EISDIR' });
	assert.ok((await stat(recordFile(dataDir))).isDirectory());
	assert.deepEqual((await readdir(path.join(dataDir, 'captures'))).sort(), [`${projectId}.json`]);
});

test('a variant keeps its previous image until that variant is captured again', async () => {
	const { store, meta, dataDir, folder } = await setup();
	const summary = {
		finishedAt: '2026-11-30T10:05:00.000Z',
		taken: 1,
		couldnt: 0,
		recipeBroke: 0,
		images: 3,
		missedImages: [],
		blocked: [],
		unmatched: [],
		invalid: [],
		loginExpired: false,
		cancelled: false,
		changed: 1,
		newScreens: 0,
		explain: 'done' as const,
	};

	await store.saveImage(projectId, ref, '1440', png, meta('1440'));

	const second = await store.saveImage(projectId, ref, '1440', otherPng, meta('1440', '2026-12-01T10:00:00.000Z'));

	await store.saveImage(projectId, ref, '390', png, meta('390', '2026-12-02T10:00:00.000Z'));
	await store.recordAttempt(projectId, ref, attempt([step(1)]));
	await store.setLastRun(projectId, summary);
	await store.saveImage(projectId, { flowId: 'offers', screenId: 'list' }, '1440', png, {
		...meta('1440'),
		file: captureFile(folder, 'offers', 2, 'list', '1440'),
	});

	// A new store reads the same files, as after a restart.
	const fresh = createCaptureStore({ dataDir });
	const kept = (await fresh.get(projectId)).screens[key]?.captures['1440'];

	assert.deepEqual(kept, second);
	assert.equal(kept?.previous?.sha256, sha(png));
	assert.deepEqual(await fresh.image(projectId, ref, '1440', 'previous', folder), png);
	assert.deepEqual(await fresh.image(projectId, ref, '1440', 'current', folder), otherPng);
	assert.equal((await fresh.get(projectId)).screens[key]?.captures['390']?.previous, null);
	assert.deepEqual((await fresh.get(projectId)).lastRun, summary);
});

test('an attempt with blocked writes and a refused step survives a new store', async () => {
	const { store, dataDir } = await setup();
	const tried: TriedStep[] = [step(1), { tool: 'click', detail: 'Delete offer', refused: 'That would submit a form.' }];

	await store.recordAttempt(projectId, ref, {
		at: '2026-11-30T10:00:00.000Z',
		outcome: 'couldnt',
		reason: 'Blocked.',
		tried,
		blockedWrites: true,
	});

	assert.deepEqual((await createCaptureStore({ dataDir }).get(projectId)).screens[key]?.last, {
		at: '2026-11-30T10:00:00.000Z',
		outcome: 'couldnt',
		reason: 'Blocked.',
		tried,
		blockedWrites: true,
	});
});

const wide = testPng(100, 100);
const withBlock = testPng(100, 100, { block: { x: 10, y: 10, size: 10 } });
const diffFolder = (dataDir: string) => path.join(dataDir, 'captures', projectId, 'diff');
const exists = (file: string) =>
	stat(file).then(
		() => true,
		() => false
	);

test('the first capture is New', async () => {
	const { store, meta } = await setup();
	const entry = await store.saveImage(projectId, ref, 'default', wide, meta('default'));

	assert.deepEqual(entry.compare, { result: 'new', changedShare: null, sizeChanged: false, explanation: null });
	assert.equal(entry.diff, null);
});

test('the same bytes again are Same', async () => {
	const { store, meta } = await setup();

	await store.saveImage(projectId, ref, 'default', wide, meta('default'));

	const entry = await store.saveImage(projectId, ref, 'default', wide, meta('default', '2026-12-01T10:00:00.000Z'));

	assert.deepEqual(entry.compare, { result: 'same', changedShare: 0, sizeChanged: false, explanation: null });
	assert.equal(entry.diff, null);
});

test('a changed capture is Changed with its share and a diff image', async () => {
	const { store, meta, dataDir, folder } = await setup();

	await store.saveImage(projectId, ref, 'default', wide, meta('default'));

	const entry = await store.saveImage(
		projectId,
		ref,
		'default',
		withBlock,
		meta('default', '2026-12-01T10:00:00.000Z')
	);

	assert.equal(entry.compare?.result, 'changed');
	assert.ok(Math.abs((entry.compare?.changedShare ?? 0) - 0.01) < 0.0005);
	assert.equal(entry.compare?.sizeChanged, false);
	assert.equal(entry.compare?.explanation, null);
	assert.ok(entry.diff?.startsWith(`${diffFolder(dataDir)}${path.sep}`), String(entry.diff));

	const diff = await store.image(projectId, ref, 'default', 'diff', folder);

	assert.ok(diff);
	assert.equal(pngSize(diff).width, 100);
	assert.deepEqual((await store.get(projectId)).screens[key]?.captures['default'], entry);
});

test('a size change is Changed with no diff', async () => {
	const { store, meta, folder } = await setup();

	await store.saveImage(projectId, ref, 'default', wide, meta('default'));

	const entry = await store.saveImage(projectId, ref, 'default', testPng(100, 120), meta('default'));

	assert.deepEqual(entry.compare, { result: 'changed', changedShare: null, sizeChanged: true, explanation: null });
	assert.equal(entry.diff, null);
	assert.equal(await store.image(projectId, ref, 'default', 'diff', folder), null);
});

test('a damaged or missing previous image counts as Changed and nothing throws', async () => {
	const { store, meta } = await setup();
	const info = meta('default');

	await store.saveImage(projectId, ref, 'default', wide, info);
	await writeFile(info.file, 'not a png');

	const damaged = await store.saveImage(projectId, ref, 'default', wide, info);

	assert.deepEqual(damaged.compare, { result: 'changed', changedShare: null, sizeChanged: false, explanation: null });
	assert.equal(damaged.diff, null);

	await rm(info.file);

	const missing = await store.saveImage(projectId, ref, 'default', wide, info);

	assert.deepEqual(missing.compare, { result: 'changed', changedShare: null, sizeChanged: false, explanation: null });
	assert.equal(missing.diff, null);
});

test('a later Same removes the old diff', async () => {
	const { store, meta, folder } = await setup();

	await store.saveImage(projectId, ref, 'default', wide, meta('default'));

	const changed = await store.saveImage(projectId, ref, 'default', withBlock, meta('default'));

	assert.ok(changed.diff && (await exists(changed.diff)));

	const same = await store.saveImage(projectId, ref, 'default', withBlock, meta('default'));

	assert.equal(same.compare?.result, 'same');
	assert.equal(same.diff, null);
	assert.equal(await exists(changed.diff), false);
	assert.equal(await store.image(projectId, ref, 'default', 'diff', folder), null);
});

test('a diff path the record does not own is never read', async () => {
	const { store, meta, dataDir, folder } = await setup();

	await store.saveImage(projectId, ref, 'default', wide, meta('default'));
	await store.saveImage(projectId, ref, 'default', withBlock, meta('default'));

	const stored = JSON.parse(await readFile(recordFile(dataDir), 'utf8'));

	stored.screens[key].captures.default.diff = '/etc/hosts';
	await writeFile(recordFile(dataDir), JSON.stringify(stored));

	assert.equal(await store.image(projectId, ref, 'default', 'diff', folder), null);
});

test('captures saved before comparisons read with compare and diff null', async () => {
	const { store, meta, dataDir } = await setup();

	await store.saveImage(projectId, ref, 'default', wide, meta('default'));

	const stored = JSON.parse(await readFile(recordFile(dataDir), 'utf8'));

	delete stored.screens[key].captures.default.compare;
	delete stored.screens[key].captures.default.diff;
	await writeFile(recordFile(dataDir), JSON.stringify(stored));

	const entry = (await store.get(projectId)).screens[key]?.captures['default'];

	assert.equal(entry?.compare, null);
	assert.equal(entry?.diff, null);
});

test('a compare of the wrong shape reads as null', async () => {
	const { store, meta, dataDir } = await setup();

	await store.saveImage(projectId, ref, 'default', wide, meta('default'));

	const stored = JSON.parse(await readFile(recordFile(dataDir), 'utf8'));

	stored.screens[key].captures.default.compare = { result: 'exploded', changedShare: 'x' };
	stored.screens[key].captures.default.diff = 5;
	await writeFile(recordFile(dataDir), JSON.stringify(stored));

	const entry = (await store.get(projectId)).screens[key]?.captures['default'];

	assert.equal(entry?.compare, null);
	assert.equal(entry?.diff, null);
});

test('previous carries no compare or diff of its own', async () => {
	const { store, meta } = await setup();

	await store.saveImage(projectId, ref, 'default', wide, meta('default'));
	await store.saveImage(projectId, ref, 'default', withBlock, meta('default'));

	const third = await store.saveImage(projectId, ref, 'default', wide, meta('default'));

	assert.ok(third.previous);
	assert.ok(!('compare' in third.previous));
	assert.ok(!('diff' in third.previous));
});

test('setExplanations sets the line only on changed captures, and a new capture clears it', async () => {
	const { store, meta } = await setup();
	const other: ScreenRef = { flowId: 'offers', screenId: 'list' };
	const otherMeta = { ...meta('default'), file: captureFile(meta('default').folder, 'offers', 2, 'list', 'default') };

	await store.saveImage(projectId, ref, 'default', wide, meta('default'));
	await store.saveImage(projectId, ref, 'default', withBlock, meta('default'));
	await store.saveImage(projectId, other, 'default', wide, otherMeta);
	await store.saveImage(projectId, other, 'default', wide, otherMeta);
	await store.setExplanations(projectId, [
		{ ref, variant: 'default', explanation: 'A button moved.' },
		{ ref: other, variant: 'default', explanation: 'Should not be kept.' },
		{ ref, variant: '390', explanation: 'No such variant.' },
	]);

	const after = await store.get(projectId);

	assert.equal(after.screens[key]?.captures['default']?.compare?.explanation, 'A button moved.');
	assert.equal(after.screens[screenStoreKey('offers', 'list')]?.captures['default']?.compare?.explanation, null);

	const again = await store.saveImage(projectId, ref, 'default', wide, meta('default'));

	assert.equal(again.compare?.explanation, null);
});

test('remove deletes the diff images too', async () => {
	const { store, meta, dataDir } = await setup();

	await store.saveImage(projectId, ref, 'default', wide, meta('default'));

	const changed = await store.saveImage(projectId, ref, 'default', withBlock, meta('default'));

	assert.ok(changed.diff && (await exists(changed.diff)));
	await store.remove(projectId);
	assert.equal(await exists(diffFolder(dataDir)), false);
});

test('a failed write of the new file leaves the previous slot and the record as they were', async () => {
	const { store, meta, dataDir, folder } = await setup();
	const third = testPng(8, 8);

	await store.saveImage(projectId, ref, 'default', png, meta('default'));
	await store.saveImage(projectId, ref, 'default', otherPng, meta('default', '2026-12-01T10:00:00.000Z'));

	const file = meta('default').file;
	const recordBefore = await readFile(recordFile(dataDir), 'utf8');
	// A new path whose parent is a regular file: it can't be written, whoever runs the test.
	const blocker = path.join(folder, 'blocker');

	await writeFile(blocker, 'a file, not a folder');
	await assert.rejects(
		store.saveImage(projectId, ref, 'default', third, {
			...meta('default', '2026-12-02T10:00:00.000Z'),
			file: path.join(blocker, 'default.png'),
		})
	);

	assert.equal(await readFile(recordFile(dataDir), 'utf8'), recordBefore);
	assert.deepEqual(await readFile(file), otherPng);
	assert.deepEqual(await store.image(projectId, ref, 'default', 'previous', folder), png);
});

test('a failed write of the diff image does not leave a stale record', async () => {
	const { store, meta, dataDir, folder } = await setup();
	const first = await store.saveImage(projectId, ref, 'default', wide, meta('default'));

	// A folder where the diff image goes: it can't be written, whoever runs the test.
	await mkdir(path.join(diffFolder(dataDir), ref.flowId, ref.screenId, 'default.png'), { recursive: true });

	const entry = await store.saveImage(
		projectId,
		ref,
		'default',
		withBlock,
		meta('default', '2026-12-01T10:00:00.000Z')
	);

	assert.equal(entry.sha256, sha(withBlock));
	assert.equal(entry.takenAt, '2026-12-01T10:00:00.000Z');
	assert.equal(entry.diff, null);
	assert.equal(entry.compare?.result, 'changed');
	assert.equal(entry.previous?.sha256, first.sha256);
	assert.deepEqual((await store.get(projectId)).screens[key]?.captures['default'], entry);
	assert.deepEqual(await readFile(meta('default').file), withBlock);
	assert.deepEqual(await store.image(projectId, ref, 'default', 'previous', folder), wide);
});
