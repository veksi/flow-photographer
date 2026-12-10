import assert from 'node:assert/strict';
import { test } from 'node:test';
import { screenStoreKey } from '../shared/screen-key.ts';
import type { ShareBundle, ShareChoice, SharedFlowList } from '../shared/types.ts';
import { flowKey, screenKey } from './merge-scan.ts';
import { buildBundle } from './share-bundle.ts';
import { choicesForAll, defaultChoices, differenceSummary } from '../shared/share-choices.ts';
import { checkChoices, mergeShare, shareDifferences } from './share-merge.ts';
import type { ShareSnapshot } from './share-merge.ts';
import { flow, now, sampleLink, sampleProject, screen } from './testing/share.ts';
import { handRecipe, offer42Recipe, offerRecipe } from './testing/recipes.ts';

/** Mine: flows offers (/offers: list, summary) and settings (/settings: profile), a recipe and a link on summary. */
function mine(): ShareSnapshot {
	return {
		project: sampleProject(),
		list: {
			scannedAt: '2026-11-29T08:00:00.000Z',
			dismissed: ['old'],
			resolved: ['["flow","/legacy"]'],
			sharedFiles: [],
			conflicts: [],
			flows: [
				flow('offers', 'Create an offer', '/offers', {
					screens: [screen('list', 'Offer list'), screen('summary', 'Summary')],
				}),
				flow('settings', 'Settings', '/settings', { screens: [screen('profile', 'Profile')] }),
			],
		},
		recipes: { [screenStoreKey('offers', 'summary')]: { recipe: offerRecipe, byVariant: {} } },
		links: { [screenStoreKey('offers', 'summary')]: sampleLink },
	};
}

/** Theirs: a share of mine, with `change` applied to it. */
function theirs(change: (bundle: ShareBundle) => void = () => {}): ShareBundle {
	const snapshot = mine();
	const bundle = structuredClone(
		buildBundle({
			project: snapshot.project,
			list: snapshot.list,
			book: { version: 1, screens: snapshot.recipes },
			design: { version: 1, links: snapshot.links, reviews: {} },
			now,
		})
	);

	change(bundle);

	return bundle;
}

test('nothing differs, nothing listed', () => {
	assert.deepEqual(shareDifferences(mine(), theirs()), []);
});

test('a setting that differs is listed with both values', () => {
	assert.deepEqual(
		shareDifferences(
			mine(),
			theirs((b) => (b.project.testAddress = 'https://staging.example.com'))
		),
		[
			{
				id: '["setting","testAddress"]',
				group: 'project',
				kind: 'changed',
				label: 'Test address',
				context: null,
				mine: { title: 'Test address', lines: ['https://shop.example.com'] },
				theirs: { title: 'Test address', lines: ['https://staging.example.com'] },
			},
		]
	);
});

test('every setting is described in plain lines, and stacks are not listed', () => {
	const differences = shareDifferences(
		mine(),
		theirs((b) => {
			b.project.name = 'Shop staging';
			b.project.figmaPage = null;
			b.project.variants = { widths: [1440], themes: ['light', 'dark'], languages: ['en', 'hr'] };
			b.project.masking = { detectors: { email: false, iban: true, phone: true, card: true }, selectors: ['.secret'] };
			b.project.allowedWritePaths = [];
			b.project.stacks = ['vue'];
		})
	);

	assert.deepEqual(
		differences.map(({ label, mine: m, theirs: t }) => [label, m?.lines, t.lines]),
		[
			['Name', ['Shop'], ['Shop staging']],
			['Figma page', [sampleProject().figmaPage], ['Not set']],
			[
				'Variants',
				['Widths: 1440, 390', 'Themes: light', 'Languages: default'],
				['Widths: 1440', 'Themes: light, dark', 'Languages: en, hr'],
			],
			['Masking', ['Covers: email, IBAN, phone, card'], ['Covers: IBAN, phone, card', '.secret']],
			['Write paths', ['/api/search'], ['None']],
		]
	);
});

/** Mine's flow list as a share carries it. */
function myShared(): SharedFlowList {
	const { flows, sharedFiles, dismissed, resolved } = mine().list;

	return { flows, sharedFiles, dismissed, resolved };
}

const billing = () =>
	flow('billing', 'Billing', '/billing', { screens: [screen('invoice', 'Invoice'), screen('paid', 'Paid')] });

/** Theirs with a Billing flow I don't have, its Invoice screen with a recipe and a link. */
const withBilling = () =>
	theirs((b) => {
		b.flows.flows.push(billing());
		b.recipes[screenStoreKey('billing', 'invoice')] = { recipe: offer42Recipe, byVariant: {} };
		b.designLinks[screenStoreKey('billing', 'invoice')] = sampleLink;
	});

const choose = (choice: ShareChoice, ...ids: string[]) => Object.fromEntries(ids.map((id) => [id, choice]));

test('a flow only theirs has is new and brings its screens, recipes and links', () => {
	const share = withBilling();
	const id = '["flow","billing"]';

	assert.deepEqual(shareDifferences(mine(), share), [
		{
			id,
			group: 'flows',
			kind: 'new',
			label: 'Flow',
			context: null,
			mine: null,
			theirs: { title: 'Billing', lines: ['Starts at /billing', 'Logged in', 'Active', '2 screens'] },
		},
	]);

	const added = mergeShare(mine(), share, choose('add', id), now);

	assert.deepEqual(added.list.flows, [...myShared().flows, billing()]);
	assert.deepEqual(added.recipes[screenStoreKey('billing', 'invoice')], { recipe: offer42Recipe, byVariant: {} });
	assert.deepEqual(added.links[screenStoreKey('billing', 'invoice')], sampleLink);

	const skipped = mergeShare(mine(), share, choose('skip', id), now);

	assert.deepEqual(skipped.list, myShared());
	assert.deepEqual(skipped.recipes, mine().recipes);
	assert.deepEqual(skipped.links, mine().links);
});

test('a flow I dismissed is not offered', () => {
	const share = theirs((b) => b.flows.flows.push(flow('old', 'Old', '/old')));

	assert.deepEqual(shareDifferences(mine(), share), []);
});

/** Theirs: offers renamed and ignored, its Summary a state, and a new Empty screen. */
const changedOffers = () =>
	theirs((b) => {
		const offers = b.flows.flows[0];

		offers.name = 'Offers list';
		offers.state = 'ignored';
		offers.hiddenAt = '2026-11-28T09:00:00.000Z';
		offers.screens[1].kind = 'state';
		offers.screens.push(screen('empty', 'Empty'));
	});

test('a flow that differs, and inside it a screen', () => {
	assert.deepEqual(shareDifferences(mine(), changedOffers()), [
		{
			id: '["flow","offers"]',
			group: 'flows',
			kind: 'changed',
			label: 'Flow',
			context: null,
			mine: { title: 'Create an offer', lines: ['Starts at /offers', 'Logged in', 'Active'] },
			theirs: { title: 'Offers list', lines: ['Starts at /offers', 'Logged in', 'Ignored'] },
		},
		{
			id: '["screen","offers","summary"]',
			group: 'flows',
			kind: 'changed',
			label: 'Screen',
			context: 'Create an offer',
			mine: { title: 'Summary', lines: ['Page'] },
			theirs: { title: 'Summary', lines: ['State'] },
		},
		{
			id: '["screen","offers","empty"]',
			group: 'flows',
			kind: 'new',
			label: 'Screen',
			context: 'Create an offer',
			mine: null,
			theirs: { title: 'Empty', lines: ['Page'] },
		},
	]);
});

test('taking theirs sets the flow as the editor would, keeps my order, and adds the new screen at the end', () => {
	const merged = mergeShare(
		mine(),
		changedOffers(),
		{
			'["flow","offers"]': 'theirs',
			'["screen","offers","summary"]': 'theirs',
			'["screen","offers","empty"]': 'add',
		},
		now
	);
	const [offers, settings] = merged.list.flows;

	assert.equal(offers.id, 'offers');
	assert.equal(offers.name, 'Offers list');
	assert.equal(offers.edited, true);
	assert.equal(offers.state, 'ignored');
	assert.equal(offers.hiddenAt, now);
	assert.deepEqual(
		offers.screens.map((s) => [s.id, s.kind, s.edited]),
		[
			['list', 'page', false],
			['summary', 'state', true],
			['empty', 'page', false],
		]
	);
	assert.equal(settings.id, 'settings');
});

const otherLink = {
	fileKey: sampleLink.fileKey,
	nodeId: '56:78',
	url: `https://www.figma.com/design/${sampleLink.fileKey}/Shop?node-id=56-78`,
};

test('recipes and links are listed per screen, in plain steps', () => {
	const summary = screenStoreKey('offers', 'summary');
	const list = screenStoreKey('offers', 'list');
	const share = theirs((b) => {
		b.recipes[summary] = { recipe: offer42Recipe, byVariant: { '390': offerRecipe } };
		b.designLinks[list] = otherLink;
	});

	assert.deepEqual(shareDifferences(mine(), share), [
		{
			id: '["link","offers","list"]',
			group: 'recipes',
			kind: 'new',
			label: 'Design link',
			context: 'Create an offer › Offer list',
			mine: null,
			theirs: { title: 'Design link', lines: [otherLink.url] },
		},
		{
			id: '["recipe","offers","summary"]',
			group: 'recipes',
			kind: 'changed',
			label: 'Recipe',
			context: 'Create an offer › Summary',
			mine: {
				title: 'Recipe',
				lines: [
					'Open /offers',
					'Click test id "new-offer"',
					'Type "Test Company" into "Company name"',
					'Choose "Slovenia" in "Country"',
				],
			},
			theirs: { title: 'Recipe', lines: ['Open /offers', 'Click "Offer 42"', '+ 1 variant recipe'] },
		},
	]);
});

test('a shared recipe with a step by hand is listed in plain steps, and taking theirs keeps it as it is', () => {
	const summary = screenStoreKey('offers', 'summary');
	const share = theirs((b) => {
		b.recipes[summary] = { recipe: handRecipe, byVariant: {} };
	});
	const [difference] = shareDifferences(mine(), share);

	assert.equal(difference?.label, 'Recipe');
	assert.deepEqual(difference?.theirs?.lines, ['Open /entry/example', 'You: Typed the code.', 'Click "Continue"']);

	const merged = mergeShare(mine(), share, choose('theirs', difference?.id ?? ''), now);

	assert.deepEqual(merged.recipes[summary], { recipe: handRecipe, byVariant: {} });
});

test('a recipe only I have is not listed and stays', () => {
	const share = theirs((b) => {
		b.recipes = {};
		b.designLinks = {};
	});

	assert.deepEqual(shareDifferences(mine(), share), []);
	assert.deepEqual(mergeShare(mine(), share, {}, now).recipes, mine().recipes);
	assert.deepEqual(mergeShare(mine(), share, {}, now).links, mine().links);
});

test('matched by start path and name, mine keeps my ids', () => {
	const share = theirs((b) => {
		b.flows.flows[0] = flow('offers-2', 'Create an offer', '/offers/', {
			screens: [screen('list', 'Offer list'), screen('sum', 'Summary')],
		});
		b.recipes = { [screenStoreKey('offers-2', 'sum')]: { recipe: offer42Recipe, byVariant: {} } };
		b.designLinks = { [screenStoreKey('offers-2', 'sum')]: otherLink };
	});
	const differences = shareDifferences(mine(), share);

	assert.deepEqual(
		differences.map((d) => [d.id, d.context]),
		[
			['["recipe","offers-2","sum"]', 'Create an offer › Summary'],
			['["link","offers-2","sum"]', 'Create an offer › Summary'],
		]
	);

	const merged = mergeShare(mine(), share, choose('theirs', ...differences.map((d) => d.id)), now);

	assert.deepEqual(merged.recipes[screenStoreKey('offers', 'summary')], { recipe: offer42Recipe, byVariant: {} });
	assert.deepEqual(merged.links[screenStoreKey('offers', 'summary')], otherLink);
	assert.deepEqual(
		merged.list.flows.map((f) => f.id),
		['offers', 'settings']
	);
	assert.equal(merged.recipes[screenStoreKey('offers-2', 'sum')], undefined);
});

test('lists are merged by rule: dropped items stay dropped, my files win while I have any', () => {
	const share = theirs((b) => {
		b.flows.dismissed = ['gone', 'old'];
		b.flows.resolved = ['["flow","/drafts"]'];
		b.flows.sharedFiles = ['src/theme.ts'];
		b.flows.flows[0].files = ['src/offers.tsx'];
		b.flows.flows[1].files = ['src/settings.tsx'];
	});
	const snapshot = mine();

	snapshot.list.flows[1].files = ['src/a.tsx'];

	const merged = mergeShare(snapshot, share, {}, now);

	assert.deepEqual(merged.list.dismissed, ['old', 'gone']);
	assert.deepEqual(merged.list.resolved, ['["flow","/legacy"]', '["flow","/drafts"]']);
	assert.deepEqual(merged.list.sharedFiles, ['src/theme.ts']);
	assert.deepEqual(merged.list.flows[0].files, ['src/offers.tsx']);
	assert.deepEqual(merged.list.flows[1].files, ['src/a.tsx']);

	snapshot.list.sharedFiles = ['src/mine.css'];
	assert.deepEqual(mergeShare(snapshot, share, {}, now).list.sharedFiles, ['src/mine.css']);
});

test('defaults are Mine and Add: nothing of mine changes, every new item is added', () => {
	const share = theirs((b) => {
		b.project.testAddress = 'https://staging.example.com';
		b.flows.flows[0].name = 'Offers list';
		b.flows.flows.push(billing());
	});
	const differences = shareDifferences(mine(), share);
	const choices = defaultChoices(differences);

	assert.deepEqual(choices, {
		'["setting","testAddress"]': 'mine',
		'["flow","offers"]': 'mine',
		'["flow","billing"]': 'add',
	});

	const merged = mergeShare(mine(), share, choices, now);

	assert.deepEqual(merged.settings, {});
	assert.deepEqual(merged.list.flows, [...myShared().flows, billing()]);
});

test('Apply writes exactly the choices', () => {
	const share = theirs((b) => {
		b.project.testAddress = 'https://staging.example.com';
		b.project.name = 'Shop staging';
		b.flows.flows[0].name = 'Offers list';
		b.flows.flows.push(billing());
	});
	const ids = shareDifferences(mine(), share).map((d) => d.id);
	const onlyAddress = mergeShare(
		mine(),
		share,
		{
			'["setting","name"]': 'mine',
			'["setting","testAddress"]': 'theirs',
			'["flow","offers"]': 'mine',
			'["flow","billing"]': 'skip',
		},
		now
	);

	assert.deepEqual(ids.length, 4);
	assert.deepEqual(onlyAddress.settings, { testAddress: 'https://staging.example.com' });
	assert.deepEqual(onlyAddress.list, myShared());
	assert.deepEqual(onlyAddress.recipes, mine().recipes);
	assert.deepEqual(onlyAddress.links, mine().links);
});

test('checkChoices needs exactly one choice of the right kind for each item', () => {
	const share = theirs((b) => {
		b.project.testAddress = 'https://staging.example.com';
		b.flows.flows.push(billing());
	});
	const differences = shareDifferences(mine(), share);
	const stale = 'Your project changed since the review opened. Open the share again.';
	const address = '["setting","testAddress"]';
	const flowId = '["flow","billing"]';

	assert.equal(checkChoices(differences, defaultChoices(differences)), null);
	assert.equal(checkChoices(differences, { [address]: 'theirs', [flowId]: 'skip' }), null);
	for (const choices of [
		{ [address]: 'mine' },
		{ [address]: 'mine', [flowId]: 'add', '["setting","name"]': 'mine' },
		{ [address]: 'add', [flowId]: 'add' },
		{ [address]: 'mine', [flowId]: 'theirs' },
	] as Record<string, ShareChoice>[]) {
		assert.equal(checkChoices(differences, choices), stale, JSON.stringify(choices));
	}
});

test('the summary counts differences and new items, and the shortcuts set only differences', () => {
	const share = theirs((b) => {
		b.project.testAddress = 'https://staging.example.com';
		b.flows.flows[0].name = 'Offers list';
		b.flows.flows.push(billing());
	});
	const differences = shareDifferences(mine(), share);

	assert.equal(differenceSummary(differences), '2 differences · 1 new item');
	assert.equal(differenceSummary(differences.slice(0, 1)), '1 difference · 0 new items');
	assert.equal(differenceSummary([]), '0 differences · 0 new items');

	const current = { ...defaultChoices(differences), '["flow","billing"]': 'skip' as const };

	assert.deepEqual(choicesForAll(differences, current, 'theirs'), {
		'["setting","testAddress"]': 'theirs',
		'["flow","offers"]': 'theirs',
		'["flow","billing"]': 'skip',
	});
	assert.deepEqual(choicesForAll(differences, current, 'mine'), {
		'["setting","testAddress"]': 'mine',
		'["flow","offers"]': 'mine',
		'["flow","billing"]': 'skip',
	});
});

test('taking their screen with a new kind marks it edited', () => {
	const share = theirs((b) => {
		b.flows.flows[0].screens[1].kind = 'state';
	});
	const merged = mergeShare(mine(), share, { '["screen","offers","summary"]': 'theirs' }, now);
	const [, summary] = merged.list.flows[0].screens;

	assert.equal(summary.kind, 'state');
	assert.equal(summary.edited, true);
});

test('their remembered keys for items matched by path are rewritten to my ids', () => {
	const share = theirs((b) => {
		b.flows.flows[0] = flow('offer-list', 'Create an offer', '/offers', {
			screens: [screen('overview', 'Offer list'), screen('summary', 'Summary')],
		});
		b.recipes = {};
		b.designLinks = {};
		b.flows.dismissed = ['offer-list', 'gone'];
		b.flows.resolved = [
			flowKey('offer-list', '/offers'),
			screenKey('offer-list', 'overview', 'Offer list'),
			screenKey('offer-list', 'summary', 'Summary'),
			flowKey('elsewhere', '/elsewhere'),
			screenKey('elsewhere', 'x', 'X'),
			'not a key',
		];
	});
	const merged = mergeShare(mine(), share, {}, now);

	assert.deepEqual(merged.list.dismissed, ['old', 'offers', 'gone']);
	assert.deepEqual(merged.list.resolved, [
		'["flow","/legacy"]',
		flowKey('offers', '/offers'),
		screenKey('offers', 'list', 'Offer list'),
		screenKey('offers', 'summary', 'Summary'),
		flowKey('elsewhere', '/elsewhere'),
		screenKey('elsewhere', 'x', 'X'),
		'not a key',
	]);
});

test('two of their flows matching one of mine: the second is offered as new', () => {
	const share = theirs((b) => {
		// The first matches mine by id, the second only by start path.
		b.flows.flows.unshift(flow('offers-copy', 'Offers copy', '/offers'));
		b.flows.flows[1] = flow('offers', 'Create an offer', '/elsewhere');
		b.recipes = {};
		b.designLinks = {};
	});
	const differences = shareDifferences(mine(), share);
	const copy = differences.find((d) => d.id === '["flow","offers-copy"]');

	assert.equal(copy?.kind, 'new');

	const merged = mergeShare(mine(), share, choose('add', '["flow","offers-copy"]'), now);

	assert.deepEqual(
		merged.list.flows.map((f) => f.id),
		['offers', 'settings', 'offers-copy']
	);
});

const withNotes = () =>
	theirs((b) => {
		b.flows.flows[0].notes = 'Use Test d.o.o.';
	});

test('flows that differ only in notes are one difference, with their notes in the lines', () => {
	const differences = shareDifferences(mine(), withNotes());

	assert.equal(differences.length, 1);
	assert.equal(differences[0].id, '["flow","offers"]');
	assert.equal(differences[0].label, 'Flow');
	assert.deepEqual(differences[0].mine?.lines, ['Starts at /offers', 'Logged in', 'Active']);
	assert.deepEqual(differences[0].theirs.lines, [
		'Starts at /offers',
		'Logged in',
		'Active',
		'Notes for Claude: Use Test d.o.o.',
	]);
});

test('their notes are cut to 120 characters in the lines', () => {
	const long = theirs((b) => {
		b.flows.flows[0].notes = 'a'.repeat(121);
	});
	const exact = theirs((b) => {
		b.flows.flows[0].notes = 'a'.repeat(120);
	});

	assert.equal(shareDifferences(mine(), long)[0].theirs.lines[3], `Notes for Claude: ${'a'.repeat(120)}…`);
	assert.equal(shareDifferences(mine(), exact)[0].theirs.lines[3], `Notes for Claude: ${'a'.repeat(120)}`);
});

test('choosing theirs writes their notes and leaves the flow unedited, choosing mine keeps mine', () => {
	const taken = mergeShare(mine(), withNotes(), { '["flow","offers"]': 'theirs' }, now);

	assert.equal(taken.list.flows[0].notes, 'Use Test d.o.o.');
	assert.equal(taken.list.flows[0].edited, false);
	assert.equal(mergeShare(mine(), withNotes(), { '["flow","offers"]': 'mine' }, now).list.flows[0].notes, '');
});
