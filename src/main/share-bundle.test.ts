import assert from 'node:assert/strict';
import { test } from 'node:test';
import { screenStoreKey } from '../shared/screen-key.ts';
import { buildBundle, checkBundle } from './share-bundle.ts';
import { handRecipe } from './testing/recipes.ts';
import { figmaKey, now, sampleBook, sampleDesign, sampleList, sampleProject } from './testing/share.ts';

/** A valid bundle as it arrives: built, then through JSON, with any changes on top. */
function bundleOf(change: (raw: any) => void = () => {}): any {
	const raw = JSON.parse(
		JSON.stringify(
			buildBundle({ project: sampleProject(), list: sampleList(), book: sampleBook(), design: sampleDesign(), now })
		)
	);

	change(raw);

	return raw;
}

test('the bundle holds the project setup', () => {
	const project = sampleProject();
	const list = sampleList();
	const bundle = buildBundle({ project, list, book: sampleBook(), design: sampleDesign(), now });

	assert.equal(bundle.format, 'flow-photographer');
	assert.equal(bundle.version, 1);
	assert.equal(bundle.exportedAt, now);
	assert.deepEqual(bundle.project, {
		id: project.id,
		name: 'Shop',
		testAddress: 'https://shop.example.com',
		figmaPage: project.figmaPage,
		stacks: ['react'],
		variants: project.variants,
		masking: project.masking,
		allowedWritePaths: ['/api/search'],
	});
	assert.deepEqual(bundle.flows, {
		flows: list.flows,
		sharedFiles: ['src/styles.css'],
		dismissed: ['old-flow'],
		resolved: ['["flow","/legacy"]'],
	});
	assert.deepEqual(bundle.recipes, sampleBook().screens);
	assert.deepEqual(bundle.designLinks, sampleDesign().links);
});

test('nothing private is in it', () => {
	const project = { ...sampleProject(), token: 'private-token' };
	const list = sampleList();
	const withToken = { ...list.flows[0], token: 'private-token' };
	const bundle = buildBundle({
		project,
		list: { ...list, flows: [withToken, ...list.flows.slice(1)] },
		book: sampleBook(),
		design: sampleDesign(),
		now,
	});
	const text = JSON.stringify(bundle);

	for (const value of [
		'private-origin.example.com',
		'/Users/jane/private-app',
		'/Users/jane/private-e2e',
		'/Users/jane/private-shots',
		'private-conflict-reason',
		'2026-11-29T08:00:00.000Z',
		'private-review-summary',
		'private-token',
	]) {
		assert.ok(!text.includes(value), value);
	}
	for (const key of [
		'session',
		'appRepo',
		'e2eRepo',
		'screenshotFolder',
		'allowFormSubmit',
		'conflicts',
		'scannedAt',
		'reviews',
		'token',
	]) {
		assert.ok(!text.includes(`"${key}"`), key);
	}
});

test('a built bundle checks out unchanged', () => {
	assert.deepEqual(checkBundle(bundleOf()), { ok: true, bundle: bundleOf() });
});

test('unknown fields are dropped', () => {
	const result = checkBundle(
		bundleOf((raw) => {
			raw.extra = 'x';
			raw.project.session = { savedAt: now, origin: 'https://private-origin.example.com' };
			raw.project.appRepo = '/Users/jane/private-app';
			raw.project.allowFormSubmit = true;
			raw.flows.conflicts = [];
		})
	);

	assert.deepEqual(result, { ok: true, bundle: bundleOf() });
});

test('the project is checked like the form', () => {
	const setting = (field: string) => `This share has a broken project setting: ${field}.`;
	const cases: [string, (raw: any) => void, string][] = [
		['an id that is no UUID', (raw) => (raw.project.id = 'x'), 'This share has a broken project id.'],
		['an ftp address', (raw) => (raw.project.testAddress = 'ftp://x'), setting('testAddress')],
		[
			'an address with a password',
			(raw) => (raw.project.testAddress = 'https://me:pw@example.com'),
			setting('testAddress'),
		],
		['an empty name', (raw) => (raw.project.name = ''), setting('name')],
		['a name too long', (raw) => (raw.project.name = 'x'.repeat(81)), setting('name')],
		['a figma page elsewhere', (raw) => (raw.project.figmaPage = 'https://example.com'), setting('figmaPage')],
		['no widths', (raw) => (raw.project.variants.widths = []), setting('variants.widths')],
		['a masking flag that is text', (raw) => (raw.project.masking.detectors.email = 'no'), setting('masking')],
		['a write path without /', (raw) => (raw.project.allowedWritePaths = ['api']), setting('allowedWritePaths')],
		['an unknown stack', (raw) => (raw.project.stacks = ['svelte']), setting('stacks')],
		['no project at all', (raw) => delete raw.project, 'This share has a broken project id.'],
	];

	for (const [what, change, error] of cases) {
		assert.deepEqual(checkBundle(bundleOf(change)), { ok: false, error }, what);
	}
});

test('recipes and links must belong to a screen of the bundle', () => {
	const summary = screenStoreKey('offers', 'summary');
	const recipe = () => sampleBook().screens[summary];
	const cases: [string, (raw: any) => void, string][] = [
		[
			'a __proto__ key',
			(raw) => (raw.recipes = JSON.parse(`{"__proto__": ${JSON.stringify(recipe())}}`)),
			'This share has a broken recipe.',
		],
		['a constructor key', (raw) => (raw.recipes.constructor = recipe()), 'This share has a broken recipe.'],
		['a key that is no screen key', (raw) => (raw.recipes['["a"]'] = recipe()), 'This share has a broken recipe.'],
		[
			'a screen not in the bundle',
			(raw) => (raw.recipes[screenStoreKey('nope', 'x')] = recipe()),
			'This share has a broken recipe.',
		],
		[
			'steps that are no recipe',
			(raw) => (raw.recipes[summary].recipe.steps = [{ do: 'hack' }]),
			'This share has a broken recipe for "Summary".',
		],
		[
			'a variant key that is a path',
			(raw) => (raw.recipes[summary].byVariant['../x'] = recipe().recipe),
			'This share has a broken recipe for "Summary".',
		],
		['recipes that are a list', (raw) => (raw.recipes = []), 'This share has a broken recipe.'],
		[
			'a link to a page elsewhere',
			(raw) => (raw.designLinks[summary].url = 'https://example.com/x'),
			'This share has a broken design link for "Summary".',
		],
		[
			'a link for a screen not in the bundle',
			(raw) => (raw.designLinks[screenStoreKey('nope', 'x')] = raw.designLinks[summary]),
			'This share has a broken design link.',
		],
		['an export time that is a number', (raw) => (raw.exportedAt = 5), 'This share has a broken export time.'],
	];

	for (const [what, change, error] of cases) {
		assert.deepEqual(checkBundle(bundleOf(change)), { ok: false, error }, what);
	}
});

test('a link is kept as parseDesignLink gives it', () => {
	const summary = screenStoreKey('offers', 'summary');
	const result = checkBundle(
		bundleOf((raw) => {
			raw.designLinks[summary] = { url: `https://figma.com/design/${figmaKey}/Shop?node-id=12-34&t=abc`, extra: 'x' };
		})
	);

	assert.equal(result.ok, true);
	assert.deepEqual(result.ok && result.bundle.designLinks[summary], {
		fileKey: figmaKey,
		nodeId: '12:34',
		url: `https://www.figma.com/design/${figmaKey}/Shop?node-id=12-34`,
	});
});

test('a recipe field the format does not name does not travel', () => {
	const original = structuredClone(sampleBook().screens[screenStoreKey('offers', 'summary')].recipe);
	const book = structuredClone(sampleBook());
	const key = screenStoreKey('offers', 'summary');
	const stored = book.screens[key] as any;

	stored.note = 'private';
	stored.recipe.note = 'private';
	stored.recipe.end.note = 'private';
	stored.recipe.steps[0].note = 'private';
	stored.byVariant['1440'] = { ...structuredClone(stored.recipe), note: 'private' };

	const bundle = buildBundle({ project: sampleProject(), list: sampleList(), book, design: sampleDesign(), now });

	assert.equal(JSON.stringify(bundle).includes('private'), false);
	assert.deepEqual(bundle.recipes[key].recipe, original);
	assert.deepEqual(Object.keys(bundle.recipes[key].byVariant), ['1440']);
	assert.deepEqual(checkBundle(JSON.parse(JSON.stringify(bundle))), { ok: true, bundle });
});

test('a step by hand travels with its line, its note and where it ended, and nothing else', () => {
	const key = screenStoreKey('offers', 'summary');
	const book = structuredClone(sampleBook());
	const stored = book.screens[key] as any;

	stored.recipe = structuredClone(handRecipe);
	stored.recipe.steps[1].hand.note = 'Typed the code.';
	stored.recipe.steps[1].hand.extra = 'private';
	stored.recipe.steps[1].hand.end.extra = 'private';

	const bundle = buildBundle({ project: sampleProject(), list: sampleList(), book, design: sampleDesign(), now });

	assert.equal(JSON.stringify(bundle).includes('private'), false);
	assert.deepEqual(bundle.recipes[key].recipe, handRecipe);
	assert.deepEqual(checkBundle(JSON.parse(JSON.stringify(bundle))), { ok: true, bundle });
});

test('a share holds no model or usage field', () => {
	// The bundle is built from the project, its flows, recipes and design links: never from the captures
	// (which name the model that reached a screen), the settings or the usage log.
	const text = JSON.stringify(bundleOf());

	for (const field of ['"usage"', '"costUsd"', '"model"', '"models"', '"opusRetry"', '"tokens"']) {
		assert.ok(!text.includes(field), field);
	}
	assert.deepEqual(Object.keys(bundleOf()).sort(), [
		'designLinks',
		'exportedAt',
		'flows',
		'format',
		'project',
		'recipes',
		'version',
	]);
});

test('the notes for Claude on a flow travel in the bundle', () => {
	const list = sampleList();

	list.flows[0].notes = 'Use Test d.o.o.';

	const bundle = buildBundle({ project: sampleProject(), list, book: sampleBook(), design: sampleDesign(), now });

	assert.equal(bundle.flows.flows[0].notes, 'Use Test d.o.o.');
	assert.equal(bundle.flows.flows[1].notes, '');
});
