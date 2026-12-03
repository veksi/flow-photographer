import assert from 'node:assert/strict';
import { test } from 'node:test';
import { figmaPageOf, figmaUrl, linkMessages, maxLinkLength, parseDesignLink } from './design-link.ts';

const K = 'AbCdEfGhIjKlMnOpQrStUv';
const B = 'Br4nchK3yExampleAbCdEf';
const canonical = `https://www.figma.com/design/${K}/Shop?node-id=12-34`;

test('reads a frame link into file key, node id and a canonical address', () => {
	assert.deepEqual(parseDesignLink(canonical), {
		ok: true,
		link: { fileKey: K, nodeId: '12:34', url: canonical },
	});
});

test('accepts the node id with a colon or an encoded colon', () => {
	for (const node of ['12:34', '12%3A34']) {
		assert.deepEqual(parseDesignLink(`https://www.figma.com/design/${K}/Shop?node-id=${node}`), {
			ok: true,
			link: { fileKey: K, nodeId: '12:34', url: canonical },
		});
	}
});

test('trims the text and drops other query parameters and a bare host', () => {
	const result = parseDesignLink(`  https://figma.com/design/${K}/Shop?node-id=12-34&t=abc&p=f  `);

	assert.deepEqual(result, { ok: true, link: { fileKey: K, nodeId: '12:34', url: canonical } });
});

test('uses the branch key as the file key for a branch link', () => {
	const result = parseDesignLink(`https://www.figma.com/design/${K}/branch/${B}/Shop?node-id=5-6`);

	assert.deepEqual(result, {
		ok: true,
		link: { fileKey: B, nodeId: '5:6', url: `https://www.figma.com/design/${K}/branch/${B}/Shop?node-id=5-6` },
	});
});

test('accepts the older /file/ links', () => {
	const result = parseDesignLink(`https://www.figma.com/file/${K}/Shop?node-id=5-6`);

	assert.deepEqual(result, {
		ok: true,
		link: { fileKey: K, nodeId: '5:6', url: `https://www.figma.com/file/${K}/Shop?node-id=5-6` },
	});
});

test('refuses a link without a usable frame', () => {
	const base = `https://www.figma.com/design/${K}/Shop`;

	for (const text of [base, `${base}?node-id=0-1`, `${base}?node-id=abc`, `${base}?node-id=1-2-3`]) {
		assert.deepEqual(parseDesignLink(text), { ok: false, error: linkMessages.notFrame }, text);
	}
});

test('refuses what is not a Figma design link', () => {
	const node = '?node-id=1-2';
	const texts = [
		`http://www.figma.com/design/${K}/x${node}`,
		`https://me@www.figma.com/design/${K}/x${node}`,
		`https://me:secret@www.figma.com/design/${K}/x${node}`,
		`https://www.figma.com.example.com/design/${K}/x${node}`,
		`https://www.figma.com/proto/${K}/x${node}`,
		`https://www.figma.com/board/${K}/x${node}`,
		'nope',
		'',
		`https://www.figma.com/design/${K.slice(0, 21)}/x${node}`,
		`https://www.figma.com/design/${K}%2F..%2Fx/y${node}`,
		`https://www.figma.com/design/../x${node}`,
		`https://www.figma.com/design/${K}/${'a'.repeat(maxLinkLength)}${node}`,
	];

	for (const text of texts) {
		assert.deepEqual(parseDesignLink(text), { ok: false, error: linkMessages.notFigma }, text);
	}
});

test('refuses a link of exactly maxLinkLength + 1 characters, and accepts one of maxLinkLength', () => {
	const prefix = `https://www.figma.com/design/${K}/`;
	const suffix = '?node-id=1-2';
	const fill = (length: number) => prefix + 'a'.repeat(length - prefix.length - suffix.length) + suffix;

	assert.equal(fill(maxLinkLength + 1).length, 2001);
	assert.deepEqual(parseDesignLink(fill(maxLinkLength + 1)), { ok: false, error: linkMessages.notFigma });
	assert.equal(parseDesignLink(fill(maxLinkLength)).ok, true);
});

test('figmaUrl returns a URL for a figma.com https address and null for the rest', () => {
	assert.equal(figmaUrl('https://figma.com/design/x')?.pathname, '/design/x');
	assert.equal(figmaUrl('https://www.figma.com/design/x')?.hostname, 'www.figma.com');
	assert.equal(figmaUrl('http://www.figma.com/design/x'), null);
	assert.equal(figmaUrl('https://me@www.figma.com/design/x'), null);
	assert.equal(figmaUrl('https://:secret@www.figma.com/design/x'), null);
	assert.equal(figmaUrl('https://www.figma.com.example.com/design/x'), null);
	assert.equal(figmaUrl('https://example.com/design/x'), null);
	assert.equal(figmaUrl('nope'), null);
	assert.equal(figmaUrl(`https://www.figma.com/design/${'a'.repeat(maxLinkLength)}`), null);
});

test('figmaPageOf: a page link gives its file key and node', () => {
	assert.deepEqual(figmaPageOf(`https://www.figma.com/design/${K}/Shots?node-id=12-34`), {
		fileKey: K,
		nodeId: '12:34',
	});
	assert.deepEqual(figmaPageOf(`https://www.figma.com/design/${K}/Shots`), { fileKey: K, nodeId: null });
	assert.deepEqual(figmaPageOf(`https://www.figma.com/design/${K}/Shots?node-id=0-1`), { fileKey: K, nodeId: '0:1' });
	assert.equal(figmaPageOf(`https://www.figma.com/board/${K}/Jam`), null);
	assert.equal(figmaPageOf(`https://www.figma.com/file/${K}/Old`), null);
	assert.equal(figmaPageOf('https://example.com/design/x'), null);
	assert.equal(figmaPageOf('nope'), null);
});

test('figmaPageOf: a node id that is not two numbers is left out', () => {
	assert.equal(figmaPageOf(`https://www.figma.com/design/${K}/Shots?node-id=1-2;3-4`)?.nodeId, null);
	assert.equal(figmaPageOf(`https://www.figma.com/design/${K}/Shots?node-id=x`)?.nodeId, null);
});

test('figmaPageOf: a branch link uses the branch key', () => {
	assert.equal(figmaPageOf(`https://www.figma.com/design/${K}/branch/${B}/Shots`)?.fileKey, B);
});
