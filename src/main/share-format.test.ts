import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import type { ShareBundle } from '../shared/types.ts';
import {
	codePrefix,
	decodeShare,
	encodeShareCode,
	looksLikeShare,
	maxBundleBytes,
	maxShareBytes,
	shareFileText,
	shareMessages,
} from './share-format.ts';

const sample: ShareBundle = {
	format: 'flow-photographer',
	version: 1,
	exportedAt: '2026-11-30T09:00:00.000Z',
	project: {
		id: '0b9d3c55-6c2f-4a7e-9d1b-2f4e8a6c1d30',
		name: 'Shop',
		testAddress: 'https://shop.example.com',
		figmaPage: null,
		stacks: ['react'],
		variants: { widths: [1440], themes: ['light'], languages: [] },
		masking: { detectors: { email: true, iban: true, phone: true, card: true }, selectors: [] },
		allowedWritePaths: [],
	},
	flows: { flows: [], sharedFiles: [], dismissed: [], resolved: [] },
	recipes: {},
	designLinks: {},
};

test('the code and the file give the same data', () => {
	assert.deepEqual(decodeShare(encodeShareCode(sample)), { ok: true, raw: sample });
	assert.deepEqual(decodeShare(shareFileText(sample)), { ok: true, raw: sample });
});

test('the code is the prefix and base64url, the file indented JSON', () => {
	assert.match(encodeShareCode(sample), /^flowphoto:1:[A-Za-z0-9_-]+$/);
	assert.ok(shareFileText(sample).startsWith('{\n\t"format": "flow-photographer"'));
	assert.ok(shareFileText(sample).endsWith('}\n'));
});

test('a pasted code with breaks still reads', () => {
	const code = encodeShareCode(sample);
	const wrapped = `  ${code.match(/.{1,60}/g)?.join('\n')}\r\n`;

	assert.deepEqual(decodeShare(wrapped), { ok: true, raw: sample });
});

test('a newer version is refused', () => {
	for (const text of ['flowphoto:2:abc', '{"format":"flow-photographer","version":2}']) {
		assert.deepEqual(decodeShare(text), { ok: false, error: shareMessages.newer }, text);
	}
});

test('anything else is not a share', () => {
	for (const text of [
		'hello',
		'flowphoto:1:***',
		`flowphoto:1:${Buffer.from('not gzip').toString('base64url')}`,
		'{"format":"x"}',
		'[]',
		'flowphoto:x:abc',
		'{"format":"flow-photographer","version":"1"}',
	]) {
		assert.deepEqual(decodeShare(text), { ok: false, error: shareMessages.notShare }, text);
	}
});

test('too big text is refused', () => {
	// 'é' is two bytes in UTF-8, so the text is over the limit in bytes while far under it in characters.
	const head = '{"pad":"';
	const tail = '"}';
	const pad = 'é'.repeat(Math.ceil((maxShareBytes + 1 - head.length - tail.length) / 2));
	const text = head + pad + tail;

	assert.ok(Buffer.byteLength(text) > maxShareBytes);
	assert.deepEqual(decodeShare(text), { ok: false, error: shareMessages.tooBig });
});

test('a code that unpacks too big is refused', () => {
	const bomb = codePrefix + gzipSync(Buffer.alloc(maxBundleBytes + 1, 32)).toString('base64url');

	assert.ok(bomb.length < maxShareBytes);
	assert.deepEqual(decodeShare(bomb), { ok: false, error: shareMessages.tooBig });
});

test('looksLikeShare tells a share from other clipboard text', () => {
	assert.equal(looksLikeShare(encodeShareCode(sample)), true);
	assert.equal(looksLikeShare(shareFileText(sample)), true);
	assert.equal(looksLikeShare('  {"format": "flow-photographer"}'), true);
	assert.equal(looksLikeShare('hunter2'), false);
	assert.equal(looksLikeShare('{"a":1}'), false);
	assert.equal(looksLikeShare(''), false);
});
