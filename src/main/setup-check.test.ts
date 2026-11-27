import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { atLeast, minimum, versionIn } from './setup-check.ts';

test('versionIn finds the first x.y.z in what a tool prints', () => {
	assert.deepEqual(versionIn('v24.22.2'), [24, 22, 2]);
	assert.deepEqual(versionIn('git version 2.50.1 (Apple Git-155)'), [2, 50, 1]);
	assert.deepEqual(versionIn('2.1.50 (Claude Code)'), [2, 1, 50]);
	assert.equal(versionIn('command not found'), null);
	assert.equal(versionIn('24.5'), null);
});

test('atLeast compares versions as numbers, part by part', () => {
	assert.equal(atLeast([24, 5, 0], '24.5.0'), true);
	assert.equal(atLeast([24, 5, 1], '24.5.0'), true);
	assert.equal(atLeast([25, 0, 0], '24.5.0'), true);
	assert.equal(atLeast([24, 4, 9], '24.5.0'), false);
	assert.equal(atLeast([23, 99, 99], '24.5.0'), false);
	// 10 is more than 5, though "10" sorts before "5" as text.
	assert.equal(atLeast([24, 10, 0], '24.5.0'), true);
	assert.equal(atLeast([11, 9, 0], '11.10.0'), false);
});

test('the minimum versions are the ones package.json asks for', async () => {
	const { engines } = JSON.parse(await readFile(path.join(import.meta.dirname, '..', '..', 'package.json'), 'utf8'));

	assert.match(minimum.node, /^\d+\.\d+\.\d+$/);
	assert.match(minimum.pnpm, /^\d+\.\d+\.\d+$/);
	assert.equal(engines.node, `^${minimum.node}`);
	assert.equal(engines.pnpm, `^${minimum.pnpm}`);
});
