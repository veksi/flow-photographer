import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseScreenStoreKey, screenStoreKey } from '../shared/screen-key.ts';
import type { Variants } from '../shared/types.ts';
import {
	byLanguage,
	chosenVariants,
	defaultVariants,
	isSubset,
	variantCount,
	variantList,
} from '../shared/variants.ts';

// The shared code is tested here: `node --test` collects only `src/main`.

const everything: Variants = { widths: [390, 1440], themes: ['dark', 'light'], languages: ['en', 'hr'] };

test('one value everywhere is named default', () => {
	assert.deepEqual(variantList(defaultVariants), [{ name: 'default', width: 1440, theme: 'light', language: null }]);
});

test('names keep only the parts that vary, default first', () => {
	const list = variantList(everything);

	assert.equal(list.length, 8);
	assert.deepEqual(list[0], { name: '1440-light-en', width: 1440, theme: 'light', language: 'en' });
	assert.deepEqual(list[7], { name: '390-dark-hr', width: 390, theme: 'dark', language: 'hr' });
	assert.deepEqual(
		list.map((variant) => variant.name),
		[
			'1440-light-en',
			'1440-light-hr',
			'1440-dark-en',
			'1440-dark-hr',
			'390-light-en',
			'390-light-hr',
			'390-dark-en',
			'390-dark-hr',
		]
	);
});

test('widths only', () => {
	const list = variantList({ widths: [1440, 768], themes: ['light'], languages: [] });

	assert.deepEqual(
		list.map((variant) => variant.name),
		['1440', '768']
	);
});

test('themes only', () => {
	const list = variantList({ widths: [1440], themes: ['dark', 'light'], languages: [] });

	assert.deepEqual(
		list.map((variant) => variant.name),
		['light', 'dark']
	);
});

test('a single language does not vary, so it stays out of the name but is still used', () => {
	assert.deepEqual(variantList({ widths: [1440], themes: ['light'], languages: ['hr'] }), [
		{ name: 'default', width: 1440, theme: 'light', language: 'hr' },
	]);
});

test('a region code keeps its case in the language but not in the name', () => {
	const list = variantList({ widths: [1440], themes: ['light'], languages: ['en-GB', 'hr'] });

	assert.deepEqual(list[0], { name: 'en-gb', width: 1440, theme: 'light', language: 'en-GB' });
	assert.ok(list.every((variant) => /^[a-z0-9-]{1,40}$/.test(variant.name)));
});

test("a run's choice keeps the project's names", () => {
	const project: Variants = { widths: [1440, 390], themes: ['light'], languages: [] };
	const choice: Variants = { widths: [390], themes: ['light'], languages: [] };

	assert.deepEqual(chosenVariants(project, choice), [{ name: '390', width: 390, theme: 'light', language: null }]);
	assert.equal(isSubset(choice, project), true);
	assert.equal(isSubset({ ...choice, widths: [768] }, project), false);
	assert.equal(isSubset(project, project), true);
	assert.equal(isSubset({ ...choice, themes: ['dark'] }, project), false);
});

test('a choice of languages is a subset of the project languages only', () => {
	assert.deepEqual(
		chosenVariants(everything, { ...everything, widths: [1440], themes: ['light'], languages: ['hr'] }).map(
			(variant) => variant.name
		),
		['1440-light-hr']
	);
	assert.equal(isSubset({ ...everything, languages: ['de'] }, everything), false);
	// The app's default language is not one of this project's languages.
	assert.equal(isSubset({ ...everything, languages: [] }, everything), false);
	assert.equal(isSubset(defaultVariants, defaultVariants), true);
});

test('counts', () => {
	assert.equal(variantCount(everything), 8);
	assert.equal(variantCount(defaultVariants), 1);
});

test('screen keys round-trip any id', () => {
	const key = screenStoreKey('a:b', '../c');

	assert.deepEqual(parseScreenStoreKey(key), { flowId: 'a:b', screenId: '../c' });
	assert.deepEqual(parseScreenStoreKey(screenStoreKey('"]', '\u0000')), { flowId: '"]', screenId: '\u0000' });
	assert.equal(parseScreenStoreKey('nope'), null);
	assert.equal(parseScreenStoreKey('["a"]'), null);
	assert.equal(parseScreenStoreKey('["a",1]'), null);
	assert.equal(parseScreenStoreKey('{"flowId":"a","screenId":"b"}'), null);
});

test('byLanguage groups the variants by language, in the order each language first comes', () => {
	const variant = (name: string, width: 390 | 1440, language: string | null) => ({
		name,
		width,
		theme: 'light' as const,
		language,
	});
	const a = variant('1440-light', 1440, null);
	const b = variant('390-light', 390, null);
	const c = variant('1440-light-hr', 1440, 'hr');

	assert.deepEqual(byLanguage([a, b, c]), [[a, b], [c]]);
	assert.deepEqual(byLanguage([a, c, b]), [[a, b], [c]]);
	assert.deepEqual(byLanguage([]), []);
});
