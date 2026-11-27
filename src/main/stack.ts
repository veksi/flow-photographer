import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { stacks, type Stack } from '../shared/types.ts';

/** Folders that may hold an app of their own, next to a root that has none. */
const appFolders = ['frontend', 'web', 'client'];
/** Folders whose direct sub-folders may each hold an app. */
const appParents = ['apps', 'packages'];
const maxPerParent = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasPackage(manifest: Record<string, unknown>, name: string): boolean {
	return ['dependencies', 'devDependencies'].some((key) => {
		const deps = manifest[key];

		return isRecord(deps) && Object.hasOwn(deps, name);
	});
}

/** The stack one package.json is built on, if any. */
function stackOf(manifest: Record<string, unknown>): Stack[] {
	const found: Stack[] = [];

	if (hasPackage(manifest, 'next')) found.push('next');
	else if (hasPackage(manifest, 'react')) found.push('react');

	if (hasPackage(manifest, 'nuxt')) found.push('nuxt');
	else if (hasPackage(manifest, 'vue')) found.push('vue');

	if (hasPackage(manifest, '@angular/core')) found.push('angular');

	return found;
}

async function readStacks(folder: string): Promise<Stack[]> {
	try {
		const manifest: unknown = JSON.parse(await readFile(path.join(folder, 'package.json'), 'utf8'));

		return isRecord(manifest) ? stackOf(manifest) : [];
	} catch {
		return [];
	}
}

async function subFolders(parent: string): Promise<string[]> {
	try {
		const entries = await readdir(parent, { withFileTypes: true });

		return entries
			.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
			.map((entry) => entry.name)
			.sort()
			.slice(0, maxPerParent)
			.map((name) => path.join(parent, name));
	} catch {
		return [];
	}
}

/**
 * Works out which frontend stacks a repo uses from its package.json files: the root first, and only
 * when that shows nothing, one level down. Anything missing or broken counts as "not detected".
 */
export async function detectStacks(appRepo: string): Promise<Stack[]> {
	let found = await readStacks(appRepo);

	if (found.length === 0) {
		const folders = [
			...appFolders.map((name) => path.join(appRepo, name)),
			...(await Promise.all(appParents.map((name) => subFolders(path.join(appRepo, name))))).flat(),
		];

		found = (await Promise.all(folders.map(readStacks))).flat();
	}

	return stacks.filter((stack) => found.includes(stack));
}
