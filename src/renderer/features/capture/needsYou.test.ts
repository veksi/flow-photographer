import { expect, test } from 'vitest';
import { handSentences } from '../../../shared/by-hand.ts';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type { Flow, Recipe, RecipeBook, RecipeStep } from '../../../shared/types.ts';
import { flowNeedsYou, leftByHand } from './needsYou.ts';

const flow = {
	id: 'f',
	screens: [
		{ id: 'a', deleted: false },
		{ id: 'gone', deleted: true },
	],
} as unknown as Flow;
const handStep: RecipeStep = { do: 'hand', hand: { reason: 'Log in', note: '', end: { path: '/', heading: '' } } };
const recipeOf = (...steps: RecipeStep[]): Recipe => ({
	steps,
	end: { path: '/', status: 200, heading: 'x' },
	language: null,
	savedAt: '2026-12-01T10:00:00.000Z',
	broken: null,
});
const bookOf = (screenId: string, recipe: Recipe | null, byVariant: Record<string, Recipe> = {}): RecipeBook => ({
	version: 1,
	screens: { [screenStoreKey('f', screenId)]: { recipe, byVariant } },
});

test('a flow with a step by hand in a shared recipe needs you', () => {
	expect(flowNeedsYou(flow, bookOf('a', recipeOf({ do: 'open', value: '/' }, handStep)))).toBe(true);
});

test('a flow with a step by hand only in a variant recipe needs you', () => {
	expect(flowNeedsYou(flow, bookOf('a', recipeOf({ do: 'open', value: '/' }), { '390': recipeOf(handStep) }))).toBe(
		true
	);
});

test('a flow with no step by hand does not need you', () => {
	expect(flowNeedsYou(flow, bookOf('a', recipeOf({ do: 'open', value: '/' })))).toBe(false);
	expect(flowNeedsYou(flow, bookOf('a', null))).toBe(false);
});

test('a flow does not need you while the recipes are loading', () => {
	expect(flowNeedsYou(flow, undefined)).toBe(false);
});

test("a deleted screen's recipe does not count", () => {
	expect(flowNeedsYou(flow, bookOf('gone', recipeOf(handStep)))).toBe(false);
});

test('leftByHand is true for the three reasons a step by hand leaves, and false for others', () => {
	expect(leftByHand(handSentences.skipped)).toBe(true);
	expect(leftByHand(handSentences.closed)).toBe(true);
	expect(leftByHand(handSentences.timedOut('Do the thing'))).toBe(true);
	expect(leftByHand('No link found.')).toBe(false);
	expect(leftByHand(null)).toBe(false);
});
