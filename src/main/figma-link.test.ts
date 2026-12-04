import assert from 'node:assert/strict';
import { test } from 'node:test';
import { screenStoreKey } from '../shared/screen-key.ts';
import type { FigmaPlacements, PlacedFrame } from '../shared/types.ts';
import { frameAddress, pageAddress } from './figma-link.ts';

const K = 'AbCdEfGhIjKlMnOpQrStUv';
const OTHER = 'ZyXwVuTsRqPoNmLkJiHgFe';
const page = `https://www.figma.com/design/${K}/Shop?node-id=0-1&t=abc`;
const ref = { flowId: 'a', screenId: 'x' };

const frame = (overrides: Partial<PlacedFrame> = {}): PlacedFrame => ({
	fileKey: K,
	nodeId: '12:34',
	sha256: null,
	at: '2026-12-03T12:00:00.000Z',
	...overrides,
});
const framesOf = (variants: Record<string, PlacedFrame>): FigmaPlacements['frames'] => ({
	[screenStoreKey('a', 'x')]: variants,
});

test('figma link: a frame in the page file opens as /design/<key>/ with node-id in the 1-2 form', () => {
	assert.equal(
		frameAddress(page, framesOf({ default: frame() }), ref, 'default'),
		`https://www.figma.com/design/${K}/?node-id=12-34`
	);
});

test('figma link: a frame stored under another file key has no address, so nothing is built from it', () => {
	assert.equal(frameAddress(page, framesOf({ default: frame({ fileKey: OTHER }) }), ref, 'default'), null);
});

test('figma link: no page, no frame, another variant or another screen has no address', () => {
	const frames = framesOf({ default: frame() });

	assert.equal(frameAddress(null, frames, ref, 'default'), null);
	assert.equal(frameAddress(page, {}, ref, 'default'), null);
	assert.equal(frameAddress(page, frames, ref, '390-dark'), null);
	assert.equal(frameAddress(page, frames, { flowId: 'a', screenId: 'y' }, 'default'), null);
	assert.equal(frameAddress(page, frames, ref, '__proto__'), null);
	assert.equal(frameAddress(page, frames, { flowId: '__proto__', screenId: 'x' }, 'default'), null);
});

test('figma link: a page that is not a Figma design link, or a node id that is not two numbers, has no address', () => {
	assert.equal(frameAddress('https://example.com/design/' + K, framesOf({ default: frame() }), ref, 'default'), null);
	assert.equal(frameAddress(page, framesOf({ default: frame({ nodeId: '1:2&x=y' }) }), ref, 'default'), null);
	assert.equal(frameAddress(page, framesOf({ default: frame({ nodeId: '../1:2' }) }), ref, 'default'), null);
});

test('figma link: a branch page opens its own file key', () => {
	const branch = 'Br4nchK3yExampleAbCdEf';

	assert.equal(
		frameAddress(
			`https://www.figma.com/design/${K}/branch/${branch}/Shop`,
			framesOf({ default: frame({ fileKey: branch }) }),
			ref,
			'default'
		),
		`https://www.figma.com/design/${branch}/?node-id=12-34`
	);
});

test('figma link: the page address is the stored link when it is a Figma design link, else none', () => {
	assert.equal(pageAddress(page), page);
	assert.equal(pageAddress(null), null);
	assert.equal(pageAddress(''), null);
	assert.equal(pageAddress('https://example.com/design/' + K), null);
	assert.equal(pageAddress('http://www.figma.com/design/' + K), null);
	assert.equal(pageAddress('javascript:alert(1)'), null);
	assert.equal(pageAddress(`https://www.figma.com/file/${K}/Old`), null);
});
