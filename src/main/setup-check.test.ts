import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import type { FigmaCheck, FigmaTools } from './figma-tools.ts';
import { atLeast, figmaItem, minimum, versionIn } from './setup-check.ts';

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

const figmaTools = (check: FigmaCheck, workedAt: string | null = null): FigmaTools => ({
	check: async () => check,
	allowed: async () => [],
	learn: async () => false,
	markWorked: async () => {},
	workedAt: async () => workedAt,
});

test('figmaItem is a hint that is never missing: it names the connected server', async () => {
	assert.deepEqual(await figmaItem(figmaTools({ state: 'connected', server: 'claude.ai Figma' })), {
		id: 'figma',
		name: 'Figma connected to Claude',
		ok: true,
		optional: true,
		detail: 'claude.ai Figma',
	});
});

test('figmaItem says a connector that is still starting is not ready yet', async () => {
	assert.deepEqual(await figmaItem(figmaTools({ state: 'connecting', server: 'claude.ai Figma' })), {
		id: 'figma',
		name: 'Figma connected to Claude',
		ok: false,
		optional: true,
		detail: 'claude.ai Figma is still connecting',
		fix: 'Check again in a moment.',
	});
});

test('figmaItem says Figma is not connected when the init line shows none', async () => {
	assert.deepEqual(await figmaItem(figmaTools({ state: 'missing' })), {
		id: 'figma',
		name: 'Figma connected to Claude',
		ok: false,
		optional: true,
		detail: 'Not connected',
		fix: 'Connect Figma to Claude: claude.ai, Settings, Connectors',
	});
});

test('figmaItem says a server that is there needs signing in', async () => {
	assert.deepEqual(await figmaItem(figmaTools({ state: 'not-connected', server: 'claude.ai Figma' })), {
		id: 'figma',
		name: 'Figma connected to Claude',
		ok: false,
		optional: true,
		detail: 'claude.ai Figma needs signing in',
		fix: 'Connect Figma to Claude: claude.ai, Settings, Connectors',
	});
});

test('figmaItem: an old successful comparison does not beat what the init line shows', async () => {
	for (const check of [
		{ state: 'missing' },
		{ state: 'not-connected', server: 'claude.ai Figma' },
		{ state: 'connecting', server: 'claude.ai Figma' },
	] as FigmaCheck[]) {
		const item = await figmaItem(figmaTools(check, '2026-11-30T10:00:00.000Z'));

		assert.equal(item.ok, false);
		assert.equal(item.optional, true);
	}
});

test('figmaItem falls back to a comparison that worked when the check itself cannot run', async () => {
	const item = await figmaItem(figmaTools({ state: 'unknown' }, '2026-11-30T10:00:00.000Z'));

	assert.equal(item.ok, true);
	assert.equal(item.optional, true);
	assert.equal(item.detail, 'Worked in the last comparison');
});

test('figmaItem says when it could not check', async () => {
	const item = await figmaItem(figmaTools({ state: 'unknown' }));

	assert.equal(item.ok, false);
	assert.equal(item.optional, true);
	assert.equal(item.detail, "Couldn't check");
	assert.equal(item.fix, 'Connect Figma to Claude: claude.ai, Settings, Connectors');
});
