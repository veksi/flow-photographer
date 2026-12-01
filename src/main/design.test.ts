import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVariant, reviewIsStale } from '../shared/design.ts';
import { variantList } from '../shared/variants.ts';
import type { CaptureEntry, DesignLink, StoredDesignReview } from '../shared/types.ts';

const variants = variantList({ widths: [1440, 768, 390], themes: ['light', 'dark'], languages: [] });

const entry = (sha256: string): CaptureEntry => ({
	file: '/shots/a.png',
	takenAt: '2026-11-30T10:00:00.000Z',
	commit: null,
	sha256,
	width: 1440,
	height: 900,
	masked: { counts: { email: 0, iban: 0, phone: 0, card: 0, secret: 0 }, selectors: {}, invalid: [], areas: [] },
	previous: null,
	compare: null,
	diff: null,
});
const captured = (...names: string[]) => Object.fromEntries(names.map((name) => [name, entry(name)]));
const some = captured('1440-light', '390-light', '1440-dark');

test('compareVariant takes the default when the frame has no width', () => {
	assert.equal(compareVariant(variants, some, null)?.name, '1440-light');
});

test('compareVariant takes the width closest to the frame, in the default theme', () => {
	assert.equal(compareVariant(variants, some, 375)?.name, '390-light');
	// 768 is not captured: 1000 is nearer to 1440 than to 390.
	assert.equal(compareVariant(variants, some, 1000)?.name, '1440-light');
});

test('compareVariant lets the earlier variant win a tie', () => {
	const both = captured('1440-light', '768-light');

	// 1104 is 336 from 1440 and 336 from 768.
	assert.equal(compareVariant(variants, both, 1104)?.name, '1440-light');
});

test('compareVariant never takes another theme', () => {
	assert.equal(compareVariant(variants, captured('1440-dark'), null), null);
});

test('compareVariant takes the only captured variant of the default theme', () => {
	assert.equal(compareVariant(variants, captured('768-light'), null)?.name, '768-light');
});

test('compareVariant finds nothing without captures, variants, or one of the current variants', () => {
	assert.equal(compareVariant(variants, undefined, 375), null);
	assert.equal(compareVariant([], some, 375), null);
	assert.equal(compareVariant(variants, captured('1920-light'), null), null);
});

const link: DesignLink = {
	fileKey: 'AbCdEfGhIjKlMnOpQrStUv',
	nodeId: '1:2',
	url: 'https://www.figma.com/design/AbCdEfGhIjKlMnOpQrStUv/Shop?node-id=1-2',
};
const review: StoredDesignReview = {
	result: { summary: 'Close.', differences: [], frame: null },
	sha256: 'a'.repeat(64),
	variant: '1440-light',
	fileKey: link.fileKey,
	nodeId: link.nodeId,
	at: '2026-11-30T10:00:00.000Z',
};

test('a review of the same frame and the same screenshot is not stale', () => {
	assert.equal(reviewIsStale(review, link, entry('a'.repeat(64))), false);
});

test('a review is stale when the screenshot, the frame or the link is gone or different', () => {
	assert.equal(reviewIsStale(review, link, entry('b'.repeat(64))), true);
	assert.equal(reviewIsStale(review, { ...link, nodeId: '3:4' }, entry('a'.repeat(64))), true);
	assert.equal(reviewIsStale(review, { ...link, fileKey: 'Zz'.repeat(11) }, entry('a'.repeat(64))), true);
	assert.equal(reviewIsStale(review, null, entry('a'.repeat(64))), true);
	assert.equal(reviewIsStale(review, link, undefined), true);
});
