import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { parseScreenStoreKey, screenStoreKey } from '../shared/screen-key.ts';
import type { Recipe, RecipeBook, ScreenRecipes, ScreenRef } from '../shared/types.ts';
import { isRecipe } from './capture-tools/recipe.ts';
import { uuidPattern } from './projects.ts';
import { createQueue, readStored, writeAtomic } from './storage.ts';

/**
 * The recipes of a project: the steps that reach a screen without Claude, kept so later runs cost
 * no tokens. A screen has one recipe for all variants and, for a variant that needed its own (a
 * language), one of its own. A recipe that stops working keeps its steps and is marked broken.
 *
 * Stored per project in `<userData>/recipes/<project id>.json`. A recipe may come from a teammate's
 * shared project, so one that `isRecipe` does not accept is dropped on read.
 */

export type RecipeStore = ReturnType<typeof createRecipeStore>;

const emptyBook = (): RecipeBook => ({ version: 1, screens: {} });

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** The screens of a stored book that still hold a recipe this app accepts; null when it is not a book. */
function checked(stored: unknown): RecipeBook | null {
	if (!isObject(stored) || stored['version'] !== 1 || !isObject(stored['screens'])) return null;

	const screens = Object.entries(stored['screens']).flatMap(([key, value]): [string, ScreenRecipes][] => {
		if (!isObject(value)) return [];

		const byVariant = isObject(value['byVariant'])
			? Object.entries(value['byVariant']).filter((entry): entry is [string, Recipe] => isRecipe(entry[1]))
			: [];
		const recipe = isRecipe(value['recipe']) ? value['recipe'] : null;

		return recipe || byVariant.length ? [[key, { recipe, byVariant: Object.fromEntries(byVariant) }]] : [];
	});

	return { version: 1, screens: Object.fromEntries(screens) };
}

export function createRecipeStore({ dataDir }: { dataDir: string }) {
	const recipesDir = path.join(dataDir, 'recipes');
	const exclusive = createQueue();

	function fileOf(projectId: string): string {
		if (!uuidPattern.test(projectId)) throw new Error('Not a project id.');

		return path.join(recipesDir, `${projectId}.json`);
	}

	const read = (projectId: string): Promise<RecipeBook> => readStored(fileOf(projectId), checked, emptyBook);

	async function write(projectId: string, book: RecipeBook): Promise<RecipeBook> {
		await mkdir(recipesDir, { recursive: true });
		await writeAtomic(fileOf(projectId), `${JSON.stringify(book, null, '\t')}\n`);

		return book;
	}

	/** Changes one screen's recipes; `change` returns null to leave nothing for the screen. */
	function changeScreen(projectId: string, ref: ScreenRef, change: (old: ScreenRecipes) => ScreenRecipes | null) {
		return exclusive(async () => {
			const book = await read(projectId);
			const key = screenStoreKey(ref.flowId, ref.screenId);
			const { [key]: old, ...rest } = book.screens;
			const next = change(old ?? { recipe: null, byVariant: {} });

			return write(projectId, { ...book, screens: next ? { ...rest, [key]: next } : rest });
		});
	}

	return {
		get: (projectId: string) => exclusive(() => read(projectId)),

		/** Saves the recipe of the screen (`variant` null) or of one variant; a saved recipe is not broken. */
		save: (projectId: string, ref: ScreenRef, variant: string | null, recipe: Recipe) =>
			changeScreen(projectId, ref, (old) => {
				const saved = { ...recipe, broken: null };

				return variant === null
					? { ...old, recipe: saved }
					: { ...old, byVariant: { ...old.byVariant, [variant]: saved } };
			}),

		/** Marks a recipe broken and keeps its steps. A screen without that recipe stays as it is. */
		markBroken: (projectId: string, ref: ScreenRef, variant: string | null, reason: string) =>
			changeScreen(projectId, ref, (old) => {
				const recipe =
					variant === null ? old.recipe : Object.hasOwn(old.byVariant, variant) ? old.byVariant[variant] : null;

				if (!recipe) return old.recipe || Object.keys(old.byVariant).length ? old : null;

				const broken = { ...recipe, broken: reason };

				return variant === null
					? { ...old, recipe: broken }
					: { ...old, byVariant: { ...old.byVariant, [variant]: broken } };
			}),

		/** Removes the screen's recipe and every variant's. */
		clear: (projectId: string, ref: ScreenRef) => changeScreen(projectId, ref, () => null),

		/** Writes a whole book from a share: every key a screen key and every recipe one `isRecipe` accepts. */
		replace: (projectId: string, screens: Record<string, ScreenRecipes>) =>
			exclusive(() => {
				const valid = Object.entries(screens).every(
					([key, value]) =>
						parseScreenStoreKey(key) !== null &&
						(value.recipe === null || isRecipe(value.recipe)) &&
						Object.values(value.byVariant).every(isRecipe)
				);

				if (!valid) throw new Error('Not a recipe book.');

				return write(projectId, { version: 1, screens });
			}),

		remove: (projectId: string) => exclusive(() => rm(fileOf(projectId), { force: true })),
	};
}
