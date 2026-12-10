import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RecipeStep } from '../../shared/types.ts';
import { describeStep } from '../../shared/recipe-text.ts';
import { offerRecipe } from '../testing/recipes.ts';
import { hasHandStep, isRecipe, matchesEnd, maxSteps, normalizeHeading, pathPattern } from './recipe.ts';

const base = 'https://x.example.com';

test('pathPattern: ids become *, words and the query do not', () => {
	assert.equal(pathPattern(`${base}/offers/42`), '/offers/*');
	assert.equal(pathPattern(`${base}/offers/3f2a9c1e-8b7d-4c1a-9e2f-0a1b2c3d4e5f/edit`), '/offers/*/edit');
	assert.equal(pathPattern(`${base}/users/ab12cd34`), '/users/*');
	assert.equal(pathPattern(`${base}/offers/new`), '/offers/new');
	assert.equal(pathPattern(`${base}/offers?page=2`), '/offers');
	assert.equal(pathPattern(`${base}/offers/`), '/offers');
	assert.equal(pathPattern(`${base}/`), '/');
	// Letters only, or too short, stay as they are.
	assert.equal(pathPattern(`${base}/settings/profile/v2`), '/settings/profile/v2');
	assert.equal(pathPattern(`${base}/abcdef`), '/abcdef');
});

test('pathPattern: a hash route counts, its query and a plain hash do not', () => {
	assert.equal(pathPattern(`${base}/#/offers/42`), '/#/offers/*');
	assert.equal(pathPattern(`${base}/app#/offers/42?tab=1`), '/app#/offers/*');
	assert.equal(pathPattern(`${base}/offers#section-2`), '/offers');
});

test('normalizeHeading: lower case, one space, numbers as #', () => {
	assert.equal(normalizeHeading('  Offer   42 '), 'offer #');
	assert.equal(normalizeHeading('Order 12 of 300'), 'order # of #');
});

const expected = { path: '/offers/*', status: 200, heading: 'offer #' };
const seen = { ...expected, loginPage: false };

test('matchesEnd says why a screen was not reached', () => {
	assert.equal(matchesEnd(expected, seen, true), null);
	assert.equal(matchesEnd(expected, { ...seen, path: '/offers' }, true), 'Ended on /offers instead of /offers/*.');
	assert.equal(matchesEnd(expected, { ...seen, status: 404 }, true), 'The page answered 404.');
	assert.equal(matchesEnd(expected, { ...seen, loginPage: true }, true), 'Ended on a login page.');
	assert.equal(matchesEnd(expected, { ...seen, heading: 'offers' }, true), 'The heading was "offers", not "offer #".');
});

test('matchesEnd counts a login page only where the recipe recorded one', () => {
	const login = { ...expected, loginPage: true };

	assert.equal(matchesEnd(login, { ...seen, loginPage: true }, true), null);
	assert.equal(matchesEnd(login, seen, true), 'Ended on a page that is not a login page.');
	assert.equal(
		matchesEnd({ ...expected, loginPage: false }, { ...seen, loginPage: true }, true),
		'Ended on a login page.'
	);
});

test('isRecipe takes the login-page flag only as a boolean', () => {
	assert.equal(isRecipe({ ...offerRecipe, end: { ...offerRecipe.end, loginPage: true } }), true);
	assert.equal(isRecipe({ ...offerRecipe, end: { ...offerRecipe.end, loginPage: false } }), true);
	assert.equal(isRecipe({ ...offerRecipe, end: { ...offerRecipe.end, loginPage: 'true' } }), false);
});

test('matchesEnd never accepts an error page, whatever the recipe recorded', () => {
	const recorded = (status: number) => ({ ...expected, status });

	assert.equal(matchesEnd(recorded(404), { ...seen, status: 404 }, true), 'The page answered 404.');
	assert.equal(matchesEnd(recorded(503), { ...seen, status: 503 }, true), 'The page answered 503.');
	assert.equal(matchesEnd(recorded(0), { ...seen, status: 0 }, true), 'The page answered 0.');
	// Any status below 400 counts as loaded.
	assert.equal(matchesEnd(expected, { ...seen, status: 304 }, true), null);
});

test('matchesEnd leaves the heading out when asked', () => {
	assert.equal(matchesEnd(expected, { ...seen, heading: 'offers' }, false), null);
	assert.equal(matchesEnd(expected, { ...seen, path: '/offers' }, false), 'Ended on /offers instead of /offers/*.');
});

test('isRecipe accepts a valid recipe', () => {
	assert.equal(isRecipe(offerRecipe), true);
	assert.equal(isRecipe({ ...offerRecipe, language: 'hr', broken: 'The page answered 404.' }), true);
	assert.equal(
		isRecipe({
			...offerRecipe,
			steps: [
				{ do: 'press', value: 'Enter' },
				{ do: 'wait', ms: 2000 },
				{ do: 'wait', value: 'Ready' },
				{ do: 'click', target: { text: 'Edit', nth: 1 } },
			],
		}),
		true
	);
});

const withSteps = (steps: unknown): unknown => ({ ...offerRecipe, steps });
const step = (value: unknown): unknown => withSteps([value]);

test('isRecipe refuses what a recipe cannot hold', () => {
	assert.equal(isRecipe(null), false);
	assert.equal(isRecipe('recipe'), false);
	assert.equal(isRecipe({ ...offerRecipe, steps: 'none' }), false);
	assert.equal(isRecipe({ ...offerRecipe, extra: 1 }), false);
	assert.equal(isRecipe({ ...offerRecipe, end: { path: '/', status: '200', heading: '' } }), false);
	assert.equal(isRecipe({ ...offerRecipe, language: 5 }), false);
	assert.equal(isRecipe({ ...offerRecipe, broken: undefined }), false);
	assert.equal(isRecipe({ ...offerRecipe, savedAt: undefined }), false);
});

test('isRecipe refuses an end on an error page', () => {
	for (const status of [0, 199, 400, 404, 503]) {
		assert.equal(isRecipe({ ...offerRecipe, end: { ...offerRecipe.end, status } }), false, String(status));
	}

	for (const status of [200, 204, 302, 399]) {
		assert.equal(isRecipe({ ...offerRecipe, end: { ...offerRecipe.end, status } }), true, String(status));
	}
});

test('isRecipe checks every step', () => {
	assert.equal(isRecipe(step({ do: 'teleport', value: '/x' })), false);
	assert.equal(isRecipe(step({ do: 'click', target: { id: 'x' } })), false);
	assert.equal(isRecipe(step({ do: 'click', target: { testId: 'x', text: 'y' } })), false);
	assert.equal(isRecipe(step({ do: 'click', target: { role: 'button' } })), false);
	assert.equal(isRecipe(step({ do: 'click', target: { testId: 'x', nth: -1 } })), false);
	assert.equal(isRecipe(step({ do: 'click' })), false);
	assert.equal(isRecipe(step({ do: 'click', target: { testId: 'x' }, extra: true })), false);
	assert.equal(isRecipe(step({ do: 'fill', target: { testId: 'x' } })), false);
	assert.equal(isRecipe(step({ do: 'press', value: 'F5' })), false);
	assert.equal(isRecipe(step({ do: 'wait' })), false);
	assert.equal(isRecipe(step({ do: 'wait', ms: 5001 })), false);
	assert.equal(isRecipe(step({ do: 'wait', ms: -1 })), false);
	// A path is on the test host: one slash, never a host or a scheme.
	assert.equal(isRecipe(step({ do: 'open', value: '//evil.example.com/x' })), false);
	assert.equal(isRecipe(step({ do: 'open', value: 'https://evil.example.com/x' })), false);
	assert.equal(isRecipe(step({ do: 'open', value: '/\\evil.example.com' })), false);
	assert.equal(isRecipe(step({ do: 'open', value: '/\t/evil.example.com/x' })), false);
	assert.equal(isRecipe(step({ do: 'open', value: '/\n/evil.example.com/x' })), false);
	assert.equal(isRecipe(step({ do: 'open', value: '/\r/evil.example.com/x' })), false);
	assert.equal(isRecipe(step({ do: 'open', value: '/offers\u0000' })), false);
	assert.equal(isRecipe(step({ do: 'open', value: '/offers?page=2' })), true);
	assert.equal(isRecipe(step({ do: 'open', value: '/offers' })), true);
});

test('isRecipe caps the size of values and of the recipe', () => {
	const fill = (value: string): RecipeStep => ({ do: 'fill', target: { testId: 'x' }, value });

	assert.equal(isRecipe(withSteps([fill('a'.repeat(2000))])), true);
	assert.equal(isRecipe(withSteps([fill('a'.repeat(2001))])), false);
	// The cap fits a flow of 100 screens at 40 actions each, so 201 steps, and the old 1000 + 1, are fine.
	const tabs = (length: number) => withSteps(Array.from({ length }, () => ({ do: 'press', value: 'Tab' })));

	assert.equal(isRecipe(tabs(201)), true);
	assert.equal(isRecipe(tabs(1001)), true);
	assert.equal(isRecipe(tabs(maxSteps)), true);
	assert.equal(isRecipe(tabs(maxSteps + 1)), false);
	assert.equal(isRecipe({ ...offerRecipe, end: { ...offerRecipe.end, heading: 'h'.repeat(2001) } }), false);
});

test('describeStep says a step in plain words', () => {
	const steps: [RecipeStep, string][] = [
		[{ do: 'open', value: '/offers' }, 'Open /offers'],
		[{ do: 'click', target: { testId: 'new-offer' } }, 'Click test id "new-offer"'],
		[{ do: 'click', target: { role: 'link', name: 'Offer 42' } }, 'Click "Offer 42"'],
		[{ do: 'click', target: { text: 'Edit', nth: 1 } }, 'Click "Edit" (number 2)'],
		[
			{ do: 'fill', target: { role: 'textbox', name: 'Company name' }, value: 'Test Company' },
			'Type "Test Company" into "Company name"',
		],
		[
			{ do: 'choose', target: { role: 'combobox', name: 'Country' }, value: 'Slovenia' },
			'Choose "Slovenia" in "Country"',
		],
		[{ do: 'press', value: 'Enter' }, 'Press Enter'],
		[{ do: 'wait', value: 'Ready' }, 'Wait for "Ready"'],
		[{ do: 'wait', ms: 2000 }, 'Wait 2 s'],
		[{ do: 'wait', ms: 500 }, 'Wait 0.5 s'],
	];

	for (const [input, text] of steps) assert.equal(describeStep(input), text);
});

const open = { do: 'open', value: '/entry/example' };
const click = { do: 'click', target: { role: 'button', name: 'Continue' } };
const hand = {
	do: 'hand',
	hand: {
		reason: 'The page asks for a code sent by SMS.',
		note: 'Typed the code.',
		end: { path: '/entry/{by-hand}', heading: 'your documents' },
	},
};

test('a recipe with a step by hand is valid', () => {
	assert.ok(isRecipe({ ...offerRecipe, steps: [open, hand, click] }));
});

test('a hand step with another key, no reason, a note with an address or a long note is not', () => {
	const kept = hand.hand;
	const bad = (value: unknown) => isRecipe({ ...offerRecipe, steps: [open, value, click] });

	assert.equal(bad({ ...hand, value: '/x' }), false);
	assert.equal(bad({ do: 'hand' }), false);
	assert.equal(bad({ ...hand, hand: { ...kept, extra: 1 } }), false);
	assert.equal(bad({ ...hand, hand: { ...kept, reason: '' } }), false);
	assert.equal(bad({ ...hand, hand: { ...kept, reason: 'r'.repeat(201) } }), false);
	assert.equal(bad({ ...hand, hand: { ...kept, note: 'Opened https://t.test/entry/abc' } }), false);
	assert.equal(bad({ ...hand, hand: { ...kept, note: 'n'.repeat(501) } }), false);
	assert.equal(bad({ ...hand, hand: { ...kept, end: { path: '/x' } } }), false);
	assert.equal(bad({ ...hand, hand: { ...kept, end: { path: '/x', heading: 'h', status: 200 } } }), false);
	// The limits themselves are fine, and the note may be empty.
	assert.equal(bad({ ...hand, hand: { ...kept, reason: 'r'.repeat(200), note: 'n'.repeat(500) } }), true);
	assert.equal(bad({ ...hand, hand: { ...kept, note: '' } }), true);
	// Another kind of step carries no hand.
	assert.equal(bad({ ...click, hand: kept }), false);
});

test('hasHandStep', () => {
	assert.equal(hasHandStep({ steps: [open, hand, click] as RecipeStep[] }), true);
	assert.equal(hasHandStep({ steps: [open, click] as RecipeStep[] }), false);
	assert.equal(hasHandStep({ steps: [] }), false);
});

test('an open step may carry a marker', () => {
	assert.ok(isRecipe({ ...offerRecipe, steps: [{ do: 'open', value: '/entry/{by-hand}/sign' }] }));
});

test('describeStep says a step by hand with what the designer did', () => {
	assert.equal(describeStep(hand as RecipeStep), 'You: Typed the code.');
	assert.equal(describeStep({ ...hand, hand: { ...hand.hand, note: '' } } as RecipeStep), 'A step you do by hand');
});

test('the reason of a hand step gets the check of a note: no address, no control character', () => {
	const kept = hand.hand;
	const bad = (reason: string) =>
		isRecipe({ ...offerRecipe, steps: [open, { ...hand, hand: { ...kept, reason } }, click] });

	assert.equal(bad('Follow the link at https://mail.example.org/inbox'), false);
	assert.equal(bad('Open www.example.org'), false);
	assert.equal(bad('Type the code\u0007'), false);
	assert.equal(bad('Type the code from the SMS.'), true);
});
