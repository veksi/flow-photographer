import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { screenStoreKey } from '../shared/screen-key.ts';
import type { Recipe, ScreenRecipes, ScreenRef } from '../shared/types.ts';
import { createRecipeStore } from './recipes.ts';
import { offer42Recipe, offerRecipe } from './testing/recipes.ts';

const projectId = '6f1c2a4e-9b3d-4c8e-a1f2-3d4e5f6a7b8c';
const ref: ScreenRef = { flowId: 'offers', screenId: 'summary' };
const other: ScreenRef = { flowId: 'offers', screenId: 'list' };
const key = screenStoreKey(ref.flowId, ref.screenId);

const freshDir = () => mkdtemp(path.join(tmpdir(), 'flow-recipes-'));
const fileIn = (dataDir: string) => path.join(dataDir, 'recipes', `${projectId}.json`);

test("saves a screen's recipe and a variant's own", async () => {
	const dataDir = await freshDir();
	const store = createRecipeStore({ dataDir });

	await store.save(projectId, ref, null, offerRecipe);

	const book = await store.save(projectId, ref, '390', offer42Recipe);

	assert.deepEqual(book.screens[key], { recipe: offerRecipe, byVariant: { '390': offer42Recipe } });
	assert.deepEqual(await createRecipeStore({ dataDir }).get(projectId), book);
});

test('an empty book is returned when nothing is stored', async () => {
	assert.deepEqual(await createRecipeStore({ dataDir: await freshDir() }).get(projectId), { version: 1, screens: {} });
});

test('markBroken keeps the steps and saving again clears it', async () => {
	const store = createRecipeStore({ dataDir: await freshDir() });

	await store.save(projectId, ref, null, offerRecipe);
	await store.save(projectId, ref, '390', offer42Recipe);

	const broken = await store.markBroken(projectId, ref, null, 'The button was gone.');

	assert.equal(broken.screens[key]?.recipe?.broken, 'The button was gone.');
	assert.deepEqual(broken.screens[key]?.recipe?.steps, offerRecipe.steps);
	assert.equal(broken.screens[key]?.byVariant['390']?.broken, null);

	const variantBroken = await store.markBroken(projectId, ref, '390', 'Wrong page.');

	assert.equal(variantBroken.screens[key]?.byVariant['390']?.broken, 'Wrong page.');

	const fixed = await store.save(projectId, ref, null, { ...offerRecipe, broken: 'old reason' });

	assert.equal(fixed.screens[key]?.recipe?.broken, null);
});

test('markBroken on a screen without a recipe changes nothing', async () => {
	const store = createRecipeStore({ dataDir: await freshDir() });

	assert.deepEqual(await store.markBroken(projectId, ref, null, 'Nothing here.'), { version: 1, screens: {} });
});

test("clear removes the recipe and every variant's, other screens stay", async () => {
	const store = createRecipeStore({ dataDir: await freshDir() });

	await store.save(projectId, ref, null, offerRecipe);
	await store.save(projectId, ref, '390', offer42Recipe);
	await store.save(projectId, other, null, offer42Recipe);

	const book = await store.clear(projectId, ref);

	assert.deepEqual(Object.keys(book.screens), [screenStoreKey(other.flowId, other.screenId)]);
});

test('a damaged file is kept aside and reads as empty', async () => {
	const dataDir = await freshDir();
	const store = createRecipeStore({ dataDir });

	await store.save(projectId, ref, null, offerRecipe);
	await writeFile(fileIn(dataDir), '{ not json');

	assert.deepEqual(await store.get(projectId), { version: 1, screens: {} });
	assert.ok((await readdir(path.join(dataDir, 'recipes'))).some((name) => name.includes('.damaged-')));
});

test('a file of the wrong shape is kept aside too', async () => {
	const dataDir = await freshDir();
	const store = createRecipeStore({ dataDir });

	await store.save(projectId, ref, null, offerRecipe);
	await writeFile(fileIn(dataDir), JSON.stringify({ version: 2, screens: [] }));

	assert.deepEqual(await store.get(projectId), { version: 1, screens: {} });
	assert.ok((await readdir(path.join(dataDir, 'recipes'))).some((name) => name.includes('.damaged-')));
});

test('a stored recipe that fails isRecipe is dropped on read', async () => {
	const dataDir = await freshDir();
	const store = createRecipeStore({ dataDir });
	const bad = { ...offerRecipe, steps: [{ do: 'eval', value: 'alert(1)' }] } as unknown as Recipe;

	await store.save(projectId, ref, null, offerRecipe);
	await store.save(projectId, ref, '390', offer42Recipe);
	await store.save(projectId, other, null, offerRecipe);

	const stored = JSON.parse(await readFile(fileIn(dataDir), 'utf8'));

	stored.screens[key].recipe = bad;
	stored.screens[screenStoreKey(other.flowId, other.screenId)].recipe = bad;
	await writeFile(fileIn(dataDir), JSON.stringify(stored));

	const book = await store.get(projectId);

	assert.deepEqual(book.screens[key], { recipe: null, byVariant: { '390': offer42Recipe } });
	assert.equal(book.screens[screenStoreKey(other.flowId, other.screenId)], undefined);
});

test('a variant named __proto__ is an ordinary key', async () => {
	const store = createRecipeStore({ dataDir: await freshDir() });
	const book = await store.save(projectId, ref, '__proto__', offerRecipe);

	assert.equal(Object.getPrototypeOf(book.screens[key]?.byVariant), Object.prototype);
	assert.deepEqual(Object.keys(book.screens[key]?.byVariant ?? {}), ['__proto__']);
});

test('remove deletes the file', async () => {
	const dataDir = await freshDir();
	const store = createRecipeStore({ dataDir });

	await store.save(projectId, ref, null, offerRecipe);
	await store.remove(projectId);
	await assert.rejects(stat(fileIn(dataDir)));
	await store.remove(projectId);
});

test('a project id that is not a UUID is refused', async () => {
	const store = createRecipeStore({ dataDir: await freshDir() });

	await assert.rejects(store.get('../evil'), /Not a project id/);
	await assert.rejects(store.save('../evil', ref, null, offerRecipe), /Not a project id/);
	await assert.rejects(store.remove('../evil'), /Not a project id/);
});

test('a file that cannot be read is an error, not an empty book, and stays as it is', async () => {
	const dataDir = await freshDir();
	const store = createRecipeStore({ dataDir });

	await mkdir(fileIn(dataDir), { recursive: true });
	await assert.rejects(store.get(projectId), { code: 'EISDIR' });
	await assert.rejects(store.save(projectId, ref, null, offerRecipe), { code: 'EISDIR' });
	assert.ok((await stat(fileIn(dataDir))).isDirectory());
	assert.deepEqual(await readdir(path.join(dataDir, 'recipes')), [`${projectId}.json`]);
});

test('replace writes the book', async () => {
	const dataDir = await freshDir();
	const screens: Record<string, ScreenRecipes> = {
		[key]: { recipe: offerRecipe, byVariant: { '390': offer42Recipe } },
		[screenStoreKey(other.flowId, other.screenId)]: { recipe: offer42Recipe, byVariant: {} },
	};

	await createRecipeStore({ dataDir }).replace(projectId, screens);
	assert.deepEqual(await createRecipeStore({ dataDir }).get(projectId), { version: 1, screens });
});

test('replace refuses a broken recipe and writes nothing', async () => {
	const dataDir = await freshDir();
	const store = createRecipeStore({ dataDir });

	await store.save(projectId, ref, null, offerRecipe);

	const before = await readFile(fileIn(dataDir), 'utf8');
	const broken = { ...offerRecipe, steps: [{ do: 'hack' }] } as unknown as Recipe;

	for (const screens of [
		{ [key]: { recipe: broken, byVariant: {} } },
		{ '["a"]': { recipe: offerRecipe, byVariant: {} } },
	]) {
		await assert.rejects(store.replace(projectId, screens), /Not a recipe book/);
	}
	assert.equal(await readFile(fileIn(dataDir), 'utf8'), before);
});
