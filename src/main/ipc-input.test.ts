import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	appSettingsInput,
	captureScope,
	conflictChoice,
	conflictId,
	flag,
	flowEdits,
	imageKind,
	isVariants,
	itemId,
	linkText,
	projectId,
	runAnswer,
	screenRefs,
	importMode,
	projectInput,
	shareChoiceMap,
	shareText,
	usageDays,
	variantName,
	variantsChoice,
} from './ipc-input.ts';
import { maxShareBytes } from './share-format.ts';
import { flowKey, screenKey } from './merge-scan.ts';
import { defaultSettings } from '../shared/settings-defaults.ts';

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

test('projectInput refuses a field named after an object built-in, as it does any unknown field', () => {
	for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
		// JSON.parse makes `__proto__` an own key, as a message from the window would.
		const input = JSON.parse(`{ "name": "Shop", "${name}": {} }`);

		assert.throws(() => projectInput(input), new RegExp(`Unknown field: ${name}`));
	}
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

const flowEdit = { id: 'f1', name: 'Log in', start: '/login', access: 'unknown', state: 'active', screens: [] };
const screenEdit = { id: 's1', name: 'Form', kind: 'page', deleted: false };

test('flowEdits passes a list of flows and refuses anything else', () => {
	const edits = [{ ...flowEdit, screens: [screenEdit, { name: 'New', kind: 'state', deleted: false }] }];

	assert.equal(flowEdits(edits), edits);
	assert.deepEqual(flowEdits([]), []);

	// A new flow has no id, and a save that did not touch access leaves it out.
	const { id: _id, access: _access, ...newFlow } = flowEdit;

	assert.deepEqual(flowEdits([newFlow]), [newFlow]);

	for (const bad of [null, undefined, 'flows', { 0: {} }, [null], ['Log in'], [{}, 42]]) {
		assert.throws(() => flowEdits(bad), /Not a list of flows/, JSON.stringify(bad));
	}
});

test('flowEdits passes an edit with notes and refuses notes that are not text', () => {
	const edits = [{ ...flowEdit, notes: 'x' }];

	assert.equal(flowEdits(edits), edits);
	assert.throws(() => flowEdits([{ ...flowEdit, notes: 5 }]), /Not a list of flows/);
});

test('flowEdits checks the type of every field of a flow and of its screens', () => {
	const bad = [
		{ ...flowEdit, name: 1 },
		{ ...flowEdit, name: undefined },
		{ ...flowEdit, id: 7 },
		{ ...flowEdit, start: null },
		{ ...flowEdit, access: 3 },
		{ ...flowEdit, state: undefined },
		{ ...flowEdit, state: {} },
		{ ...flowEdit, screens: undefined },
		{ ...flowEdit, screens: 'x' },
		{ ...flowEdit, screens: [null] },
		{ ...flowEdit, screens: ['x'] },
		{ ...flowEdit, screens: [{ ...screenEdit, id: 1 }] },
		{ ...flowEdit, screens: [{ ...screenEdit, name: 1 }] },
		{ ...flowEdit, screens: [{ ...screenEdit, kind: undefined }] },
		{ ...flowEdit, screens: [{ ...screenEdit, deleted: 'no' }] },
	];

	for (const edit of bad) {
		assert.throws(() => flowEdits([flowEdit, edit]), /Not a list of flows/, JSON.stringify(edit));
	}
	assert.throws(() => flowEdits([{ name: 1 }]), /Not a list of flows/);
});

test('flowEdits refuses a list too long to be a real one', () => {
	const flow = { name: 'x'.repeat(1000), start: '/', access: 'unknown', state: 'active', screens: [] };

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

test('itemId passes text of 1 to 120 characters and refuses anything else', () => {
	assert.equal(itemId('checkout'), 'checkout');
	assert.equal(itemId('x'.repeat(120)), 'x'.repeat(120));

	for (const bad of ['', 'x'.repeat(121), 1, null, undefined, {}, ['a']]) {
		assert.throws(() => itemId(bad), /Not an id/, JSON.stringify(bad));
	}
});

test('linkText passes text of 1 to 2,000 characters and refuses anything else', () => {
	const longest = `https://www.figma.com/design/AbCdEfGhIjKlMnOpQrStUv/Shop?node-id=1-2&x=${'a'.repeat(2000)}`.slice(
		0,
		2000
	);

	assert.equal(linkText(longest), longest);

	for (const bad of ['', 'x'.repeat(2001), 5, null, ['https://www.figma.com/design/AbCdEfGhIjKlMnOpQrStUv/Shop']]) {
		assert.throws(() => linkText(bad), /^Error: Not a link\.$/, JSON.stringify(bad));
	}
});

test('captureScope passes the three kinds', () => {
	assert.deepEqual(captureScope({ kind: 'project' }), { kind: 'project' });
	assert.deepEqual(captureScope({ kind: 'flows', flowIds: ['a', 'b'] }), { kind: 'flows', flowIds: ['a', 'b'] });
	assert.deepEqual(captureScope({ kind: 'screens', screens: [{ flowId: 'a', screenId: 'b' }] }), {
		kind: 'screens',
		screens: [{ flowId: 'a', screenId: 'b' }],
	});
});

test('captureScope refuses what is not a scope', () => {
	const bad = [
		null,
		'project',
		[],
		{},
		{ kind: 'all' },
		{ kind: 'flows' },
		{ kind: 'flows', flowIds: 'a' },
		{ kind: 'flows', flowIds: [1] },
		{ kind: 'flows', flowIds: [''] },
		{ kind: 'screens' },
		{ kind: 'screens', screens: [{ flowId: 'a' }] },
		{ kind: 'screens', screens: [{ flowId: 'a', screenId: 'b', extra: 1 }] },
		{ kind: 'screens', screens: ['a'] },
		{ kind: 'project', flowIds: [] },
		{ kind: 'flows', flowIds: ['a'], extra: 1 },
		{ kind: 'flows', flowIds: Array.from({ length: 501 }, (_, index) => `f${index}`) },
		{ kind: 'screens', screens: Array.from({ length: 5001 }, (_, index) => ({ flowId: 'a', screenId: `s${index}` })) },
	];

	for (const value of bad) assert.throws(() => captureScope(value), /Not a scope/, JSON.stringify(value)?.slice(0, 80));
});

test('captureScope passes the largest scopes', () => {
	const flowIds = Array.from({ length: 500 }, (_, index) => `f${index}`);
	const screens = Array.from({ length: 5000 }, (_, index) => ({ flowId: 'a', screenId: `s${index}` }));

	assert.equal(captureScope({ kind: 'flows', flowIds }).kind, 'flows');
	assert.equal(captureScope({ kind: 'screens', screens }).kind, 'screens');
});

test('variantsChoice passes a choice of variants and refuses an empty or malformed one', () => {
	const choice = { widths: [1440, 390], themes: ['light'], languages: ['en'] };

	assert.deepEqual(variantsChoice(choice), choice);
	assert.deepEqual(variantsChoice({ widths: [1440], themes: ['dark'], languages: [] }).widths, [1440]);

	const bad = [
		{ widths: [], themes: ['light'], languages: [] },
		{ widths: [1440], themes: [], languages: [] },
		{ widths: [], themes: [], languages: [] },
		{ widths: [1440], themes: ['light'] },
		{ widths: [1441], themes: ['light'], languages: [] },
		{ widths: [1440], themes: ['light'], languages: [1] },
		{ widths: [1440], themes: ['light'], languages: Array.from({ length: 2000 }, () => 'x'.repeat(20)) },
		'wide',
		null,
	];

	for (const value of bad)
		assert.throws(() => variantsChoice(value), /Not a choice of variants/, JSON.stringify(value)?.slice(0, 80));
});

test('variantName passes a variant name and refuses anything that could leave a folder', () => {
	for (const good of ['default', '1440-light-en', '390', 'x'.repeat(40)]) assert.equal(variantName(good), good);

	for (const bad of ['../x', '', 'A', 'a/b', 'a b', 'x'.repeat(41), 1, null, undefined]) {
		assert.throws(() => variantName(bad), /Not a variant/, JSON.stringify(bad));
	}
});

test('imageKind passes current, previous and diff', () => {
	assert.equal(imageKind('current'), 'current');
	assert.equal(imageKind('previous'), 'previous');
	assert.equal(imageKind('diff'), 'diff');

	for (const bad of ['before', '', 'Current', 1, null, undefined]) {
		assert.throws(() => imageKind(bad), /Not an image/, JSON.stringify(bad));
	}
});

test('flag passes true and false and refuses anything else', () => {
	assert.equal(flag(true), true);
	assert.equal(flag(false), false);

	for (const bad of ['true', 1, 0, null, undefined, {}]) {
		assert.throws(() => flag(bad), /Not true or false/, JSON.stringify(bad));
	}
});

test('shareText passes a share of sane size and refuses anything else', () => {
	assert.equal(shareText('flowphoto:1:abc'), 'flowphoto:1:abc');

	for (const bad of ['', 5, null, ['x'], 'x'.repeat(maxShareBytes + 1)]) {
		assert.throws(
			() => shareText(bad),
			/^Error: Not a share\.$/,
			typeof bad === 'string' ? `${bad.length}` : String(bad)
		);
	}
});

test('importMode is new or copy', () => {
	assert.equal(importMode('new'), 'new');
	assert.equal(importMode('copy'), 'copy');

	for (const bad of ['update', '', 1]) {
		assert.throws(() => importMode(bad), /^Error: Not an import mode\.$/, String(bad));
	}
});

test('shareChoiceMap takes a plain map of review choices, rebuilt', () => {
	const choices = { '["setting","name"]': 'theirs' };
	const checked = shareChoiceMap(JSON.parse(JSON.stringify(choices)));

	assert.deepEqual(checked, choices);
	assert.equal(Object.getPrototypeOf(checked), Object.prototype);

	const many = Object.fromEntries(Array.from({ length: 20_001 }, (_, i) => [`k${i}`, 'mine']));

	for (const bad of [[], null, 'x', { a: 'yes' }, { ['k'.repeat(2001)]: 'mine' }, { '': 'mine' }, many]) {
		assert.throws(() => shareChoiceMap(bad), /^Error: Not a list of choices\.$/);
	}
});

test('appSettingsInput accepts the defaults', () => {
	assert.deepEqual(appSettingsInput(structuredClone(defaultSettings)), defaultSettings);
	// The range is the store's to refuse, with a message under the field.
	assert.equal(appSettingsInput({ ...defaultSettings, warnRunPercent: 500 }).warnRunPercent, 500);
});

test('appSettingsInput refuses an unknown model', () => {
	const input = { ...defaultSettings, models: { ...defaultSettings.models, scan: 'gpt' } };

	assert.throws(() => appSettingsInput(input), /Not settings/);
});

test('appSettingsInput refuses an unknown job', () => {
	assert.throws(
		() => appSettingsInput({ ...defaultSettings, models: { ...defaultSettings.models, chat: 'opus' } }),
		/Not settings/
	);
	assert.throws(
		() => appSettingsInput({ ...defaultSettings, models: { scan: 'opus', capture: 'opus', explain: 'opus' } }),
		/Not settings/
	);
});

test('appSettingsInput refuses 12.5', () => {
	for (const field of ['warnRunPercent', 'warnPlanPercent', 'stopRunPercent']) {
		assert.throws(() => appSettingsInput({ ...defaultSettings, [field]: 12.5 }), /Not settings/, field);
		assert.throws(() => appSettingsInput({ ...defaultSettings, [field]: '12' }), /Not settings/, field);
	}
});

test('appSettingsInput refuses a wrong shape', () => {
	const bad = [
		null,
		[],
		'sonnet',
		{},
		{ ...defaultSettings, version: 2 },
		{ ...defaultSettings, opusRetry: 'yes' },
		{ ...defaultSettings, stopEnabled: 1 },
		{ ...defaultSettings, extra: true },
		{ ...defaultSettings, models: null },
	];

	for (const value of bad) assert.throws(() => appSettingsInput(value), /Not settings/, JSON.stringify(value));
});

test('usageDays accepts 7 and 30 only', () => {
	assert.equal(usageDays(7), 7);
	assert.equal(usageDays(30), 30);

	for (const bad of [0, 1, 14, 90, '7', '30', 7.5, null, undefined, [7], Number.NaN]) {
		assert.throws(() => usageDays(bad), /Not a number of days/, String(bad));
	}
});

test('settings input: models must name the figma job too', () => {
	const { figma: _figma, ...withoutFigma } = defaultSettings.models;

	assert.throws(() => appSettingsInput({ ...defaultSettings, models: withoutFigma }), /Not settings/);
	assert.doesNotThrow(() => appSettingsInput({ ...defaultSettings, models: { ...withoutFigma, figma: 'haiku' } }));
});

test('ipc input: screen refs must be objects with two ids', () => {
	const ref = { flowId: 'a', screenId: 'x' };

	assert.deepEqual(screenRefs([], 3), []);
	assert.deepEqual(screenRefs([ref, { flowId: 'b', screenId: 'y' }], 2), [ref, { flowId: 'b', screenId: 'y' }]);

	const bad: unknown[] = [
		null,
		undefined,
		'a',
		ref,
		[null],
		[[]],
		['a'],
		[{ flowId: 'a' }],
		[{ screenId: 'x' }],
		[{ flowId: '', screenId: 'x' }],
		[{ flowId: 'a', screenId: '' }],
		[{ flowId: 1, screenId: 'x' }],
		[{ flowId: 'a', screenId: ['x'] }],
		[{ flowId: 'a', screenId: 'x', extra: true }],
		[{ flowId: 'a', screenId: 'x', variant: 'default' }],
		[{ flowId: 'a'.repeat(1000), screenId: 'x' }],
		[ref, null],
	];

	for (const value of bad) assert.throws(() => screenRefs(value, 5), /Not screens/, JSON.stringify(value));
});

test('ipc input: screen refs are at most the screen count', () => {
	const ref = { flowId: 'a', screenId: 'x' };

	assert.doesNotThrow(() => screenRefs([ref, ref], 2));
	assert.throws(() => screenRefs([ref, ref, ref], 2), /Not screens/);
	assert.throws(() => screenRefs([ref], 0), /Not screens/);
	assert.doesNotThrow(() => screenRefs([], 0));
});

test('runAnswer passes the three answers and refuses what is not one', () => {
	assert.deepEqual(runAnswer({ how: 'done', note: '' }), { how: 'done', note: '' });
	assert.deepEqual(runAnswer({ how: 'skip', note: 'x' }), { how: 'skip', note: 'x' });
	assert.deepEqual(runAnswer({ how: 'continue', note: 'a'.repeat(2000) }), { how: 'continue', note: 'a'.repeat(2000) });

	const bad = [
		null,
		'done',
		[],
		{},
		{ how: 'done' },
		{ how: 'done', note: '', extra: 1 },
		{ how: 'stop', note: '' },
		{ how: 'done', note: 1 },
		{ how: 'done', note: 'a'.repeat(2001) },
	];

	for (const value of bad) assert.throws(() => runAnswer(value), /Not an answer/, JSON.stringify(value));
});
