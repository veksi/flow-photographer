import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conflictChoice, conflictId, flowEdits, isVariants, projectId, projectInput } from './ipc-input.ts';
import { flowKey, screenKey } from './merge-scan.ts';

const id = '6f1c2a4e-9b3d-4c8e-a1f2-3d4e5f6a7b8c';

test('projectId passes a UUID and refuses anything else', () => {
	assert.equal(projectId(id), id);

	for (const bad of ['../x', '', `${id}/..`, 42, null, undefined, { id }, [id]]) {
		assert.throws(() => projectId(bad), /Not a project id/, JSON.stringify(bad));
	}
});

test('projectInput passes the form fields, with missing name and address as empty text', () => {
	assert.deepEqual(projectInput({ id, name: 'Shop', testAddress: 'https://example.com', appRepo: null }), {
		id,
		name: 'Shop',
		testAddress: 'https://example.com',
		appRepo: null,
	});
	assert.deepEqual(projectInput({}), { id: undefined, name: '', testAddress: '' });
	assert.deepEqual(projectInput({ id: null, name: null }), { id: undefined, name: '', testAddress: '' });
});

test('projectInput refuses what is not a plain object', () => {
	for (const bad of [null, undefined, 'Shop', 42, [], [{ name: 'Shop' }]]) {
		assert.throws(() => projectInput(bad), /Not a project/, JSON.stringify(bad));
	}
});

test('projectInput refuses fields the form does not have', () => {
	assert.throws(
		() => projectInput({ name: 'Shop', session: { savedAt: 'now', origin: 'x' } }),
		/Unknown field: session/
	);
	assert.throws(() => projectInput({ name: 'Shop', createdAt: 'now' }), /Unknown field: createdAt/);
	assert.throws(() => projectInput({ name: 'Shop', __proto__: null, constructor: 'x' }), /Unknown field: constructor/);
});

test('projectInput refuses values that are not text, and text that is too long', () => {
	assert.throws(() => projectInput({ name: 42 }), /Invalid value for name/);
	assert.throws(() => projectInput({ name: 'Shop', appRepo: ['/repo'] }), /Invalid value for appRepo/);
	assert.throws(() => projectInput({ name: 'Shop', figmaPage: { href: 'x' } }), /Invalid value for figmaPage/);
	assert.throws(() => projectInput({ name: 'x'.repeat(2001) }), /Invalid value for name/);
	assert.equal(projectInput({ name: 'x'.repeat(2000) }).name.length, 2000);
});

test('projectInput takes the capture settings in their shapes', () => {
	const settings = {
		variants: { widths: [1440, 390], themes: ['light', 'dark'], languages: ['en', 'hr'] },
		masking: { detectors: { email: true, iban: false, phone: true, card: true }, selectors: ['.avatar'] },
		allowFormSubmit: true,
		allowedWritePaths: ['/api/search'],
	};

	assert.deepEqual(projectInput({ name: 'Shop', ...settings }), {
		id: undefined,
		name: 'Shop',
		testAddress: '',
		...settings,
	});
	assert.deepEqual(projectInput({ name: 'Shop', allowFormSubmit: false, allowedWritePaths: [] }).allowedWritePaths, []);
});

test('projectInput refuses wrong shapes', () => {
	const detectors = { email: true, iban: true, phone: true, card: true };
	const variants = { widths: [1440], themes: ['light'], languages: [] };
	const refused: Array<[string, unknown]> = [
		['allowFormSubmit', 'yes'],
		['allowFormSubmit', null],
		['variants', []],
		['variants', null],
		['variants', { widths: ['1440'], themes: [], languages: [] }],
		['variants', { widths: [1000], themes: ['light'], languages: [] }],
		['variants', { widths: [1440], themes: ['blue'], languages: [] }],
		['variants', { widths: [1440], themes: ['light'], languages: [5] }],
		['variants', { widths: [1440], themes: ['light'] }],
		['variants', { ...variants, extra: 1 }],
		['masking', { detectors: { email: 'no' }, selectors: [] }],
		['masking', { detectors: { ...detectors, email: 'no' }, selectors: [] }],
		['masking', { detectors: { email: true, iban: true, phone: true }, selectors: [] }],
		['masking', { detectors: { ...detectors, extra: true }, selectors: [] }],
		['masking', { detectors, selectors: [5] }],
		['masking', { detectors, selectors: '.a' }],
		['masking', { detectors, selectors: [], extra: 1 }],
		['masking', []],
		['allowedWritePaths', '/api'],
		['allowedWritePaths', [5]],
		['allowedWritePaths', null],
		['allowedWritePaths', { 0: '/api' }],
		['allowedWritePaths', Array.from({ length: 2000 }, (_, index) => `/path-${index}-xxxx`)],
		['masking', { detectors, selectors: Array.from({ length: 2000 }, (_, index) => `.selector-${index}`) }],
	];

	for (const [key, value] of refused) {
		assert.throws(() => projectInput({ name: 'Shop', [key]: value }), new RegExp(`Invalid value for ${key}\\.`), key);
	}
});

test('isVariants is the shape check of the variants', () => {
	assert.equal(isVariants({ widths: [1440, 390], themes: ['dark'], languages: ['en'] }), true);
	assert.equal(isVariants({ widths: [], themes: [], languages: [] }), true);
	assert.equal(isVariants({ widths: [1440], themes: ['dark'] }), false);
	assert.equal(isVariants('wide'), false);
});

test('projectInput refuses an id that is not a project id', () => {
	assert.throws(() => projectInput({ id: '../x', name: 'Shop' }), /Not a project id/);
});

test('flowEdits passes a list of objects and refuses anything else', () => {
	const edits = [{ name: 'Log in', start: '/login', access: 'unknown', screens: [] }];

	assert.equal(flowEdits(edits), edits);
	assert.deepEqual(flowEdits([]), []);

	for (const bad of [null, undefined, 'flows', { 0: {} }, [null], ['Log in'], [{}, 42]]) {
		assert.throws(() => flowEdits(bad), /Not a list of flows/, JSON.stringify(bad));
	}
});

test('flowEdits refuses a list too long to be a real one', () => {
	const flow = { name: 'x'.repeat(1000), start: '/', access: 'unknown', screens: [] };

	assert.throws(() => flowEdits(Array.from({ length: 200 }, () => flow)), /too long/);
	assert.equal(flowEdits(Array.from({ length: 100 }, () => flow)).length, 100);
});

test('conflictId passes a conflict key and refuses anything else', () => {
	const key = flowKey('a', '/a');

	assert.equal(conflictId(key), key);
	assert.equal(conflictId('x'.repeat(2000)), 'x'.repeat(2000));

	// The longest real key: three texts of 120 characters, each quote escaped by JSON.
	const longest = screenKey('"'.repeat(120), '"'.repeat(120), '"'.repeat(120));

	assert.ok(longest.length > 400);
	assert.equal(conflictId(longest), longest);

	for (const bad of ['', 'x'.repeat(2001), 42, null, undefined, {}, [key]]) {
		assert.throws(() => conflictId(bad), /Not a conflict id/, JSON.stringify(bad));
	}
});

test('conflictChoice passes new and old and refuses anything else', () => {
	assert.equal(conflictChoice('new'), 'new');
	assert.equal(conflictChoice('old'), 'old');

	for (const bad of ['both', 1, undefined, null, 'NEW']) {
		assert.throws(() => conflictChoice(bad), /Not a choice/, JSON.stringify(bad));
	}
});
