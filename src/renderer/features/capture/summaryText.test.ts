import { describe, expect, test } from 'vitest';
import type { RunSummary } from '../../../shared/types.ts';
import { summaryLines } from './summaryText.ts';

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
