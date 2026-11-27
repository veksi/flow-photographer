import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { detectStacks } from './stack.ts';

async function repo(files: Record<string, string>): Promise<string> {
	const root = await mkdtemp(path.join(tmpdir(), 'flow-stack-'));

	for (const [relative, text] of Object.entries(files)) {
		const file = path.join(root, relative);

		await mkdir(path.dirname(file), { recursive: true });
		await writeFile(file, text);
	}

	return root;
}

function pkg(deps: Record<string, string>, devDeps: Record<string, string> = {}): string {
	return JSON.stringify({ dependencies: deps, devDependencies: devDeps });
}

test('finds each stack from the root package.json', async () => {
	const cases: [Record<string, string>, string[]][] = [
		[{ react: '18' }, ['react']],
		[{ '@angular/core': '17' }, ['angular']],
		[{ vue: '3' }, ['vue']],
		[{ next: '14', react: '18' }, ['next']],
		[{ nuxt: '3', vue: '3' }, ['nuxt']],
	];

	for (const [deps, expected] of cases) {
		assert.deepEqual(await detectStacks(await repo({ 'package.json': pkg(deps) })), expected);
	}
});

test('reads devDependencies too', async () => {
	assert.deepEqual(await detectStacks(await repo({ 'package.json': pkg({}, { vue: '3' }) })), ['vue']);
});

test('looks one level down only when the root has no match', async () => {
	const root = await repo({
		'package.json': pkg({ lodash: '4' }),
		'apps/site/package.json': pkg({ next: '14', react: '18' }),
		'apps/admin/package.json': pkg({ '@angular/core': '17' }),
		'packages/ui/package.json': pkg({ vue: '3' }),
		'frontend/package.json': pkg({ react: '18' }),
	});

	assert.deepEqual(await detectStacks(root), ['next', 'react', 'angular', 'vue']);
});

test('a root match stops the search', async () => {
	const root = await repo({
		'package.json': pkg({ react: '18' }),
		'apps/admin/package.json': pkg({ '@angular/core': '17' }),
	});

	assert.deepEqual(await detectStacks(root), ['react']);
});

test('never reads node_modules or hidden folders', async () => {
	const root = await repo({
		'package.json': pkg({}),
		'node_modules/x/package.json': pkg({ vue: '3' }),
		'apps/node_modules/package.json': pkg({ vue: '3' }),
		'apps/.cache/package.json': pkg({ vue: '3' }),
	});

	assert.deepEqual(await detectStacks(root), []);
});

test('a repo without package.json, or with a broken one, is not detected', async () => {
	assert.deepEqual(await detectStacks(await repo({})), []);
	assert.deepEqual(await detectStacks(await repo({ 'package.json': '{oops' })), []);
});

test('odd package.json shapes are not detected', async () => {
	const folder = await repo({ 'package.json/keep.txt': 'x' });
	const texts = ['[]', 'null', '{"dependencies":"react"}', '{"dependencies":["react"]}'];

	assert.deepEqual(await detectStacks(folder), []);

	for (const text of texts) {
		assert.deepEqual(await detectStacks(await repo({ 'package.json': text })), []);
	}
});

test('a folder that does not exist is not detected', async () => {
	assert.deepEqual(await detectStacks('/nope/nowhere'), []);
});
