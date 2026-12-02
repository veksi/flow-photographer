import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultCaptureSettings } from '../shared/capture-defaults.ts';
import type { Variants } from '../shared/types.ts';
import {
	checkCaptureSettings,
	maxLanguages,
	maxRuleLength,
	maxSelectors,
	normalizeCaptureSettings,
} from './capture-settings.ts';

const variants: Variants = { widths: [1440], themes: ['light'], languages: [] };

test('the defaults', () => {
	assert.deepEqual(defaultCaptureSettings(), {
		variants: { widths: [1440], themes: ['light'], languages: [] },
		masking: { detectors: { email: true, iban: true, phone: true, card: true }, selectors: [] },
		allowFormSubmit: false,
		allowedWritePaths: [],
	});
	assert.notEqual(defaultCaptureSettings().variants, defaultCaptureSettings().variants, 'each call gives its own copy');
});

test('stored settings read with defaults', () => {
	assert.deepEqual(normalizeCaptureSettings({}), defaultCaptureSettings());

	const read = normalizeCaptureSettings({
		variants: { widths: [1440, 7, '390'], themes: ['dark', 'x'], languages: ['en', 5] },
	});

	assert.deepEqual(read.variants, { widths: [1440], themes: ['dark'], languages: ['en'] });
	assert.deepEqual(
		normalizeCaptureSettings({ variants: { widths: [7], themes: [], languages: 'en' } }).variants,
		defaultCaptureSettings().variants
	);
	assert.deepEqual(normalizeCaptureSettings({ variants: 'wide' }), defaultCaptureSettings());
	assert.deepEqual(normalizeCaptureSettings({ masking: { detectors: { email: false } } }).masking, {
		detectors: { email: false, iban: true, phone: true, card: true },
		selectors: [],
	});
	assert.deepEqual(
		normalizeCaptureSettings({ masking: { selectors: ['.a', 5, null, '[data-x]'] } }).masking.selectors,
		['.a', '[data-x]']
	);
	assert.deepEqual(normalizeCaptureSettings({ masking: 'all' }), defaultCaptureSettings());
});

test('stored settings that would break the rules are cleaned up', () => {
	const read = normalizeCaptureSettings({
		variants: { widths: [1440], themes: ['light'], languages: ['english', 'en', 'EN', 'en-GB', 'en-gb'] },
		masking: { selectors: ['', 'x'.repeat(maxRuleLength + 1), '.ok'] },
		allowFormSubmit: 'yes',
		allowedWritePaths: ['/api/search', 'api/other', '/has space', 7],
	});

	assert.deepEqual(read.variants.languages, ['en', 'en-GB']);
	assert.deepEqual(read.masking.selectors, ['.ok']);
	assert.equal(read.allowFormSubmit, false);
	assert.deepEqual(read.allowedWritePaths, ['/api/search']);
	assert.equal(normalizeCaptureSettings({ allowFormSubmit: true }).allowFormSubmit, true);
});

test('stored lists are cut at their limits', () => {
	const read = normalizeCaptureSettings({
		variants: { widths: [1440], themes: ['light'], languages: ['aa', 'bb', 'cc', 'dd', 'ee', 'ff'] },
		masking: { selectors: Array.from({ length: 60 }, (_, index) => `.s${index}`) },
	});

	assert.equal(read.variants.languages.length, maxLanguages);
	assert.equal(read.masking.selectors.length, maxSelectors);
});

test('settings that are fine have no errors, and a field left out is not checked', () => {
	assert.deepEqual(checkCaptureSettings({}), {});
	assert.deepEqual(checkCaptureSettings(defaultCaptureSettings()), {});
	assert.deepEqual(
		checkCaptureSettings({
			variants: { widths: [1440, 390], themes: ['light', 'dark'], languages: ['en', 'hr', 'en-GB'] },
			masking: { detectors: defaultCaptureSettings().masking.detectors, selectors: ['.a', '[data-secret]'] },
			allowFormSubmit: true,
			allowedWritePaths: ['/api/search', '/graphql'],
		}),
		{}
	);
});

test('checks name each broken field', () => {
	const languages = 'Use language codes such as en, hr or en-GB, at most 5.';
	const selectors = 'Use at most 50 selectors of up to 200 characters.';
	const paths = 'Start each path with /, e.g. /api/search.';

	assert.deepEqual(checkCaptureSettings({ variants: { ...variants, widths: [] } }), {
		'variants.widths': 'Pick at least one width.',
	});
	assert.deepEqual(checkCaptureSettings({ variants: { ...variants, themes: [] } }), {
		'variants.themes': 'Pick at least one theme.',
	});

	for (const bad of [
		['english'],
		['en', 'hr', 'de', 'fr', 'it', 'es'],
		['en', 'en'],
		['en', 'EN'],
		['en-GB', 'en-gb'],
		['en-'],
		['en-abcdefghi'],
		['en-abcdefgh-12'],
		[''],
	]) {
		assert.deepEqual(checkCaptureSettings({ variants: { ...variants, languages: bad } }), {
			'variants.languages': languages,
		});
	}

	const detectors = defaultCaptureSettings().masking.detectors;

	for (const bad of [
		Array.from({ length: maxSelectors + 1 }, (_, index) => `.s${index}`),
		['x'.repeat(maxRuleLength + 1)],
		[''],
		['   '],
	]) {
		assert.deepEqual(checkCaptureSettings({ masking: { detectors, selectors: bad } }), {
			'masking.selectors': selectors,
		});
	}

	for (const bad of [['api/search'], ['/api search'], ['/ok', '/tab\t'], ['/'], ['/ok', '/']]) {
		assert.deepEqual(checkCaptureSettings({ allowedWritePaths: bad }), { allowedWritePaths: paths });
	}
	assert.deepEqual(checkCaptureSettings({ allowedWritePaths: Array.from({ length: 51 }, (_, i) => `/p${i}`) }), {
		allowedWritePaths: 'Use at most 50 paths of up to 200 characters.',
	});
	assert.deepEqual(checkCaptureSettings({ allowedWritePaths: [`/${'x'.repeat(200)}`] }), {
		allowedWritePaths: 'Use at most 50 paths of up to 200 characters.',
	});
});

test('several broken fields are all named', () => {
	assert.deepEqual(
		Object.keys(
			checkCaptureSettings({
				variants: { widths: [], themes: [], languages: ['x'] },
				allowedWritePaths: ['nope'],
			})
		).sort(),
		['allowedWritePaths', 'variants.languages', 'variants.themes', 'variants.widths']
	);
});
