import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import pngjs from 'pngjs';
import { compareImages, diffColor, sameBelow } from './compare-images.ts';
import { pixelAt, testPng } from './testing/png.ts';

const { PNG } = pngjs;

describe('compareImages', () => {
	it('the same pixels are Same', () => {
		const before = testPng(100, 100);
		const after = testPng(100, 100, { deflateLevel: 1 });
		assert.notDeepEqual(before, after);
		assert.deepEqual(compareImages(before, after), {
			result: 'same',
			changedShare: 0,
			sizeChanged: false,
			sizes: { before: { width: 100, height: 100 }, after: { width: 100, height: 100 } },
			diff: null,
		});
	});

	it('one changed region gives Changed with its share', () => {
		const comparison = compareImages(testPng(100, 100), testPng(100, 100, { block: { x: 20, y: 20, size: 10 } }));
		assert.equal(comparison.result, 'changed');
		assert.ok(comparison.changedShare !== null && Math.abs(comparison.changedShare - 0.01) < 0.0005);
		assert.equal(comparison.sizeChanged, false);
		assert.ok(comparison.diff);
		const diff = PNG.sync.read(comparison.diff);
		assert.equal(diff.width, 100);
		assert.equal(diff.height, 100);
		assert.deepEqual(pixelAt(comparison.diff, 25, 25), diffColor);
		assert.notDeepEqual(pixelAt(comparison.diff, 80, 80), diffColor);
	});

	it('under 0.1% is Same', () => {
		const comparison = compareImages(testPng(100, 100), testPng(100, 100, { block: { x: 20, y: 20, size: 3 } }));
		assert.equal(comparison.result, 'same');
		assert.ok(comparison.changedShare !== null && comparison.changedShare > 0 && comparison.changedShare < sameBelow);
		assert.equal(comparison.diff, null);
	});

	it('a size change is reported without a pixel diff', () => {
		assert.deepEqual(compareImages(testPng(100, 100), testPng(100, 120)), {
			result: 'changed',
			changedShare: null,
			sizeChanged: true,
			sizes: { before: { width: 100, height: 100 }, after: { width: 100, height: 120 } },
			diff: null,
		});
	});

	it("an image that can't be read counts as Changed", () => {
		const expected = { result: 'changed', changedShare: null, sizeChanged: false, sizes: null, diff: null };
		assert.deepEqual(compareImages(Buffer.from('not a png'), testPng(10, 10)), expected);
		assert.deepEqual(compareImages(testPng(10, 10), Buffer.from('not a png')), expected);
		assert.deepEqual(compareImages(Buffer.alloc(0), Buffer.alloc(0)), expected);
	});
});
