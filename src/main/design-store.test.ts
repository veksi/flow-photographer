import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { screenStoreKey } from '../shared/screen-key.ts';
import type { DesignFile, DesignLink, ScreenRef, StoredDesignReview } from '../shared/types.ts';
import { createDesignStore } from './design-store.ts';
import { testPng } from './testing/png.ts';

const projectId = '6f1c2a4e-9b3d-4c8e-a1f2-3d4e5f6a7b8c';
const x: ScreenRef = { flowId: 'a', screenId: 'x' };
const y: ScreenRef = { flowId: 'a', screenId: 'y' };
const keyX = screenStoreKey('a', 'x');
const keyY = screenStoreKey('a', 'y');

const linkOf = (nodeId: string): DesignLink => ({
	fileKey: 'AbCdEfGhIjKlMnOpQrStUv',
	nodeId: nodeId.replace('-', ':'),
	url: `https://www.figma.com/design/AbCdEfGhIjKlMnOpQrStUv/Shop?node-id=${nodeId}`,
});
const linkX = linkOf('1-2');

/** A 2 x 3 pixel PNG. */
const png = testPng(2, 3);
const otherPng = testPng(2, 3, { block: { x: 0, y: 0, size: 1 } });
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

const reviewOf = (bytes: Buffer, link = linkX): StoredDesignReview => ({
	result: {
		summary: 'The button is smaller.',
		differences: [{ area: { x: 1, y: 2, width: 30, height: 40 }, kind: 'spacing', note: 'Less padding.' }],
		frame: { width: 1440, height: 900 },
	},
	sha256: sha(bytes),
	variant: '1440-light',
	fileKey: link.fileKey,
	nodeId: link.nodeId,
	at: '2026-11-30T10:00:00.000Z',
});

async function setup() {
	const dataDir = await mkdtemp(path.join(tmpdir(), 'flow-design-'));
	const file = path.join(dataDir, 'design', `${projectId}.json`);
	const images = path.join(dataDir, 'design', projectId);
	const imagesIn = () => readdir(images).catch(() => [] as string[]);

	return { dataDir, file, images, imagesIn, store: createDesignStore({ dataDir }) };
}

const exists = (file: string) =>
	stat(file).then(
		() => true,
		() => false
	);

test('links and reviews are kept in separate maps', async () => {
	const { dataDir, file, store } = await setup();
	const review = reviewOf(png);

	await store.link(projectId, x, linkX);
	assert.equal(await store.saveReview(projectId, x, review, png), true);

	const onDisk = JSON.parse(await readFile(file, 'utf8')) as DesignFile;

	assert.equal(onDisk.version, 1);
	assert.deepEqual(onDisk.links[keyX], linkX);
	assert.deepEqual(onDisk.reviews[keyX], review);
	assert.deepEqual(await createDesignStore({ dataDir }).get(projectId), onDisk);
	assert.deepEqual(await store.reviewImage(projectId, review.sha256), png);
});

test('an unknown project reads as empty', async () => {
	const { store } = await setup();

	assert.deepEqual(await store.get(projectId), { version: 1, links: {}, reviews: {} });
});

test('linking again keeps the review', async () => {
	const { store } = await setup();

	await store.link(projectId, x, linkX);
	await store.saveReview(projectId, x, reviewOf(png), png);

	const next = linkOf('3-4');
	const file = await store.link(projectId, x, next);

	assert.deepEqual(file.links[keyX], next);
	assert.deepEqual(file.reviews[keyX], reviewOf(png));
});

test('unlink removes the link, the review and its image, and leaves other screens alone', async () => {
	const { store, images, imagesIn } = await setup();
	const [reviewX, reviewY] = [reviewOf(png), reviewOf(otherPng)];

	await store.link(projectId, x, linkX);
	await store.link(projectId, y, linkX);
	await store.saveReview(projectId, x, reviewX, png);
	await store.saveReview(projectId, y, reviewY, otherPng);

	const file = await store.unlink(projectId, x);

	assert.deepEqual(Object.keys(file.links), [keyY]);
	assert.deepEqual(Object.keys(file.reviews), [keyY]);
	assert.equal(await exists(path.join(images, `${reviewX.sha256}.png`)), false);
	assert.deepEqual(await imagesIn(), [`${reviewY.sha256}.png`]);
	assert.equal(await store.reviewImage(projectId, reviewX.sha256), null);
});

test('an image that another review names stays when one review goes', async () => {
	const { store, imagesIn } = await setup();

	await store.link(projectId, x, linkX);
	await store.link(projectId, y, linkX);
	await store.saveReview(projectId, x, reviewOf(png), png);
	await store.saveReview(projectId, y, reviewOf(png), png);
	await store.unlink(projectId, x);

	assert.deepEqual(await imagesIn(), [`${sha(png)}.png`]);
});

test('a review for a screen with no link is not stored', async () => {
	const { store, file, imagesIn } = await setup();

	await store.link(projectId, x, linkX);
	assert.equal(await store.saveReview(projectId, y, reviewOf(otherPng), otherPng), false);

	assert.deepEqual(Object.keys((await store.get(projectId)).reviews), []);
	assert.deepEqual(await imagesIn(), []);
	assert.equal(JSON.parse(await readFile(file, 'utf8')).reviews[keyY], undefined);
});

test('a newer review replaces the image of the one before', async () => {
	const { store, images, imagesIn } = await setup();
	const [older, newer] = [reviewOf(png), reviewOf(otherPng)];

	await store.link(projectId, x, linkX);
	await store.saveReview(projectId, x, older, png);
	await store.saveReview(projectId, x, newer, otherPng);

	assert.equal(await exists(path.join(images, `${older.sha256}.png`)), false);
	assert.deepEqual(await imagesIn(), [`${newer.sha256}.png`]);
	assert.deepEqual((await store.get(projectId)).reviews[keyX], newer);
});

test('saving the same image again keeps it', async () => {
	const { store, imagesIn } = await setup();

	await store.link(projectId, x, linkX);
	await store.saveReview(projectId, x, reviewOf(png), png);
	await store.saveReview(projectId, x, reviewOf(png), png);

	assert.deepEqual(await imagesIn(), [`${sha(png)}.png`]);
});

test('reviewImage refuses anything but a sha256', async () => {
	const { store } = await setup();

	for (const name of ['../x', 'ABC', 'A'.repeat(64), `${'a'.repeat(63)}/`, '']) {
		assert.equal(await store.reviewImage(projectId, name), null);
	}
});

test('a damaged file is kept aside and reads as empty', async () => {
	const { store, file } = await setup();

	await store.link(projectId, x, linkX);
	await writeFile(file, '{ not json');

	assert.deepEqual(await store.get(projectId), { version: 1, links: {}, reviews: {} });
	assert.equal((await readdir(path.dirname(file))).filter((name) => name.includes('.damaged-')).length, 1);
});

test('entries that do not check out are dropped on read', async () => {
	const { file, dataDir } = await setup();
	const good = reviewOf(png);
	const stored = {
		version: 1,
		links: {
			[keyX]: { ...linkX, fileKey: 'Other'.repeat(5), nodeId: '9:9' },
			[keyY]: { fileKey: 'x', nodeId: '1:2', url: 'https://example.com/design/x?node-id=1-2' },
			'not a key': linkX,
		},
		reviews: {
			[keyX]: {
				...good,
				result: {
					...good.result,
					differences: [
						...good.result.differences,
						{ area: { x: 0, y: 0, width: 1, height: 1 }, kind: 'wobble', note: 'x' },
						{ area: { x: 'a', y: 0, width: 1, height: 1 }, kind: 'text', note: 'x' },
					],
				},
			},
			[keyY]: { ...good, result: { ...good.result, differences: 'none' } },
			[screenStoreKey('a', 'bad-sha')]: { ...good, sha256: '../../x' },
			[screenStoreKey('a', 'bad-variant')]: { ...good, variant: '../x' },
			[screenStoreKey('a', 'bad-frame')]: { ...good, result: { ...good.result, frame: { width: 0, height: 5 } } },
			'also not a key': good,
		},
	};

	await mkdir(path.dirname(file), { recursive: true });
	await writeFile(file, JSON.stringify(stored));

	const read = await createDesignStore({ dataDir }).get(projectId);

	// The link keeps what its address says, not the fields stored beside it.
	assert.deepEqual(read.links, { [keyX]: linkX });
	assert.deepEqual(Object.keys(read.reviews), [keyX]);
	assert.deepEqual(read.reviews[keyX]?.result.differences, good.result.differences);
});

test('remove deletes the file and the image folder', async () => {
	const { store, file, images } = await setup();

	await store.link(projectId, x, linkX);
	await store.saveReview(projectId, x, reviewOf(png), png);
	await store.remove(projectId);

	assert.equal(await exists(file), false);
	assert.equal(await exists(images), false);
	await store.remove(projectId);
});

test('a project id that is not a UUID is refused', async () => {
	const { store } = await setup();

	await assert.rejects(store.get('../x'), /Not a project id/);
	await assert.rejects(store.link('../x', x, linkX), /Not a project id/);
	await assert.rejects(store.reviewImage('../x', 'a'.repeat(64)), /Not a project id/);
	await assert.rejects(store.remove('../x'), /Not a project id/);
});
