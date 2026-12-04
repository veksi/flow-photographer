import { describe, expect, test } from 'vitest';
import type { FigmaPlacementResult, RunSummary, RunUsage } from '../../../shared/types.ts';
import { figmaLine, summaryLines } from './summaryText.ts';

const summary = (overrides: Partial<RunSummary> = {}): RunSummary => ({
	finishedAt: '2026-11-30T12:00:00.000Z',
	taken: 14,
	couldnt: 2,
	recipeBroke: 0,
	images: 14,
	missedImages: [],
	blocked: [],
	unmatched: [],
	invalid: [],
	loginExpired: false,
	cancelled: false,
	changed: 0,
	newScreens: 0,
	explain: 'off',
	...overrides,
});

describe('summaryLines', () => {
	test('the first line says what was taken and what was not reached', () => {
		expect(summaryLines(summary())).toEqual(["14 screens taken: nothing changed. 2 couldn't be reached."]);
	});

	test('the first line counts the changed and new screens', () => {
		expect(summaryLines(summary({ couldnt: 0, changed: 3, newScreens: 1 }))).toEqual([
			'14 screens taken: 3 changed, 1 new.',
		]);
		expect(summaryLines(summary({ taken: 1, couldnt: 0, newScreens: 1 }))).toEqual(['1 screen taken: 1 new.']);
	});

	test('says so when nothing was taken', () => {
		expect(summaryLines(summary({ taken: 0, couldnt: 0 }))).toEqual(['No screens taken.']);
		expect(summaryLines(summary({ taken: 0, couldnt: 3 }))).toEqual(["No screens taken. 3 couldn't be reached."]);
	});

	test('says when the changes could not be explained, and nothing when they were or were not asked for', () => {
		expect(summaryLines(summary({ changed: 3, explain: 'failed' }))).toEqual([
			"14 screens taken: 3 changed. 2 couldn't be reached.",
			"Couldn't explain the changes.",
		]);
		expect(summaryLines(summary({ changed: 3, explain: 'done' }))).toHaveLength(1);
		expect(summaryLines(summary({ changed: 3, explain: 'off' }))).toHaveLength(1);
	});

	test('lists the blocked writes, with a count only past one', () => {
		expect(
			summaryLines(
				summary({
					blocked: [
						{ method: 'POST', path: '/api/offers', count: 2 },
						{ method: 'DELETE', path: '/api/drafts/12', count: 1 },
					],
				})
			)[1]
		).toBe('Blocked 3 write requests: POST /api/offers ×2, DELETE /api/drafts/12');
	});

	test('one blocked write is singular', () => {
		expect(summaryLines(summary({ blocked: [{ method: 'POST', path: '/api/offers', count: 1 }] }))[1]).toBe(
			'Blocked 1 write request: POST /api/offers'
		);
	});

	test('names a rule that matched nothing, and on how many screens', () => {
		expect(summaryLines(summary({ unmatched: [{ selector: '.client-name', screens: 3 }] }))[1]).toBe(
			"Rule '.client-name' matched nothing on 3 screens"
		);
		expect(summaryLines(summary({ unmatched: [{ selector: '.client-name', screens: 1 }] }))[1]).toBe(
			"Rule '.client-name' matched nothing on 1 screen"
		);
	});

	test('names a rule that is not valid CSS', () => {
		expect(summaryLines(summary({ invalid: ['.a['] }))[1]).toBe("Rule '.a[' isn't a valid CSS selector");
	});

	test('names the images not taken, the first three by name', () => {
		expect(summaryLines(summary({ missedImages: ['Offer summary at 390-dark'] }))[1]).toBe(
			"1 image couldn't be taken: Offer summary at 390-dark."
		);
		expect(
			summaryLines(summary({ missedImages: ['A at 390', 'B at 390', 'C at 390', 'D at 390', 'E at 390'] }))[1]
		).toBe("5 images couldn't be taken: A at 390, B at 390, C at 390 and 2 more.");
	});

	test('says when the login expired', () => {
		expect(summaryLines(summary({ loginExpired: true }))).toEqual([
			"14 screens taken: nothing changed. 2 couldn't be reached.",
			'Your login expired. Log in again, then take the rest.',
		]);
	});

	test('a cancelled run starts with Cancelled.', () => {
		expect(summaryLines(summary({ cancelled: true }))[0]).toBe(
			"Cancelled. 14 screens taken: nothing changed. 2 couldn't be reached."
		);
	});

	test('keeps the lines in order', () => {
		const lines = summaryLines(
			summary({
				missedImages: ['A at 390'],
				blocked: [{ method: 'POST', path: '/api/offers', count: 2 }],
				unmatched: [{ selector: '.x', screens: 2 }],
				invalid: ['.a['],
				loginExpired: true,
				explain: 'failed',
			})
		);

		expect(lines.map((line) => line.split(' ')[0])).toEqual(['14', "Couldn't", '1', 'Blocked', 'Rule', 'Rule', 'Your']);
	});
});

const usage = (overrides: Partial<RunUsage> = {}): RunUsage => ({
	models: {
		opus: { input: 150_000, output: 50_000, cacheCreate: 0, cacheRead: 0, costUsd: 0.29 },
		sonnet: { input: 900_000, output: 100_000, cacheCreate: 0, cacheRead: 400_000, costUsd: 0.55 },
	},
	turns: 38,
	tokens: 1_200_000,
	costUsd: 0.84,
	share: 6.2,
	stopped: null,
	...overrides,
});

test('adds the usage line', () => {
	expect(summaryLines(summary({ usage: usage() }))).toEqual([
		"14 screens taken: nothing changed. 2 couldn't be reached.",
		'Sonnet + Opus · 38 turns · 1.2M tokens · ≈ $0.84 at API prices',
	]);
	expect(
		summaryLines(
			summary({
				usage: usage({
					models: { sonnet: { input: 900, output: 50, cacheCreate: 0, cacheRead: 0, costUsd: 0.004 } },
					turns: 1,
					tokens: 950,
					costUsd: 0.004,
				}),
			})
		).at(-1)
	).toBe('Sonnet · 1 turn · 950 tokens · ≈ $0.00 at API prices');
});

test('adds the stopped note', () => {
	expect(summaryLines(summary({ cancelled: true, usage: usage({ share: 40.3, stopped: 'share' }) })).at(-1)).toBe(
		'Sonnet + Opus · 38 turns · 1.2M tokens · ≈ $0.84 at API prices · stopped at 40% of the 5-hour limit'
	);
	// A run the plan's limit ended has no share to name.
	expect(summaryLines(summary({ cancelled: true, usage: usage({ stopped: 'limit' }) })).at(-1)).toBe(
		'Sonnet + Opus · 38 turns · 1.2M tokens · ≈ $0.84 at API prices'
	);
});

test('no usage line for older runs without usage', () => {
	expect(summaryLines(summary())).toEqual(["14 screens taken: nothing changed. 2 couldn't be reached."]);
	expect(summaryLines(summary({ usage: usage({ models: {}, turns: 0, tokens: 0, costUsd: 0 }) }))).toHaveLength(1);
});

test('a run the app stopped starts with why it was stopped, not with Cancelled', () => {
	const why =
		'Your Claude use rose by 41% of the 5-hour limit during this run, so it was stopped. 14 screens taken: nothing changed.';
	const stopped = summary({ cancelled: true, couldnt: 0, usage: usage({ share: 41, stopped: 'share' }) });

	expect(summaryLines(stopped, why)[0]).toBe(why);
	expect(summaryLines(summary({ cancelled: true, usage: usage({ stopped: 'limit' }) }), 'The limit text.')[0]).toBe(
		'The limit text.'
	);
	// Without the event's message, and for a run the designer cancelled, it reads as before.
	expect(summaryLines(stopped)[0]).toBe('Cancelled. 14 screens taken: nothing changed.');
	expect(summaryLines(summary({ cancelled: true, usage: usage() }), 'Cancelled. Anything.')[0]).toBe(
		"Cancelled. 14 screens taken: nothing changed. 2 couldn't be reached."
	);
});

test('leaves out the turns and the price when a Claude process ended without reporting them', () => {
	expect(summaryLines(summary({ cancelled: true, usage: usage({ partial: true }) })).at(-1)).toBe(
		'Sonnet + Opus · 1.2M tokens'
	);
	expect(
		summaryLines(summary({ cancelled: true, usage: usage({ partial: true, share: 40.3, stopped: 'share' }) })).at(-1)
	).toBe('Sonnet + Opus · 1.2M tokens · stopped at 40% of the 5-hour limit');
});

const figma = (overrides: Partial<FigmaPlacementResult> = {}): FigmaPlacementResult => ({
	state: 'placed',
	placed: 12,
	total: 12,
	reason: null,
	linked: [],
	...overrides,
});

test('figmaLine: placed, partial and cancelled', () => {
	expect(figmaLine(figma())).toBe('Placed 12 screenshots in Figma.');
	expect(figmaLine(figma({ placed: 1, total: 1 }))).toBe('Placed 1 screenshot in Figma.');
	expect(figmaLine(figma({ state: 'partial', placed: 10, reason: "2 files couldn't be read" }))).toBe(
		"Placed 10 of 12 in Figma: 2 files couldn't be read."
	);
	expect(figmaLine(figma({ state: 'cancelled', placed: 4 }))).toBe('Placing in Figma cancelled: placed 4 of 12.');
});

test('figmaLine: skipped and failed keep the reason as it is, with no second full stop', () => {
	const skip = 'Not placed in Figma: connect Figma to Claude (claude.ai, Settings, Connectors).';
	const denied = "Claude tried a Figma call the app didn't plan; nothing more was placed.";

	expect(figmaLine(figma({ state: 'skipped', placed: 0, reason: skip }))).toBe(skip);
	expect(figmaLine(figma({ state: 'skipped', placed: 0, reason: 'The project has no Figma page.' }))).toBe(
		'The project has no Figma page.'
	);
	expect(figmaLine(figma({ state: 'failed', placed: 0, reason: denied }))).toBe(`Not placed in Figma: ${denied}`);
	expect(figmaLine(figma({ state: 'failed', placed: 2, reason: skip }))).toBe(skip);
});

test('summaryLines puts the Figma line right after the first line', () => {
	const lines = summaryLines(summary({ missedImages: ['Offer at 390-dark'], figma: figma() }));

	expect(lines.slice(0, 3)).toEqual([
		"14 screens taken: nothing changed. 2 couldn't be reached.",
		'Placed 12 screenshots in Figma.',
		"1 image couldn't be taken: Offer at 390-dark.",
	]);
	expect(summaryLines(summary())).toHaveLength(1);
});

test('figmaLine: every line ends with exactly one full stop, whatever the reason ends with', () => {
	const denied = "Claude tried a Figma call the app didn't plan; nothing more was placed.";

	expect(figmaLine(figma({ state: 'partial', placed: 3, reason: denied }))).toBe(`Placed 3 of 12 in Figma: ${denied}`);
	expect(figmaLine(figma({ state: 'partial', placed: 3, reason: 'the upload failed..' }))).toBe(
		'Placed 3 of 12 in Figma: the upload failed.'
	);
	expect(figmaLine(figma({ state: 'failed', placed: 0, reason: 'Figma said no' }))).toBe(
		'Not placed in Figma: Figma said no.'
	);
	expect(figmaLine(figma({ state: 'failed', placed: 0, reason: 'Figma said no.' }))).toBe(
		'Not placed in Figma: Figma said no.'
	);
	expect(figmaLine(figma({ state: 'failed', placed: 0, reason: 'Not placed in Figma: it broke' }))).toBe(
		'Not placed in Figma: it broke.'
	);
	expect(figmaLine(figma({ state: 'skipped', placed: 0, reason: 'The project has no Figma page' }))).toBe(
		'The project has no Figma page.'
	);
	expect(figmaLine(figma({ state: 'skipped', placed: 0, reason: 'Nothing to do..' }))).toBe('Nothing to do.');
});

test('figmaLine: a placement the app stopped shows why, with how far it got', () => {
	const stopped = 'Your Claude use rose by 40% of the 5-hour limit during this run, so it was stopped.';

	expect(figmaLine(figma({ state: 'cancelled', placed: 4, reason: stopped }))).toBe(
		`${stopped} Placed 4 of 12 in Figma.`
	);
	expect(figmaLine(figma({ state: 'cancelled', placed: 0, reason: null }))).toBe(
		'Placing in Figma cancelled: placed 0 of 12.'
	);
});
