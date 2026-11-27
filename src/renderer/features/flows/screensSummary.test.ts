import { describe, expect, test } from 'vitest';
import type { Screen } from '../../../shared/types.ts';
import { screensSummary } from './screensSummary.ts';

const screens = (pages: number, states: number): Screen[] =>
	[
		...Array.from({ length: pages }, (_, index) => ({ id: `p${index}`, kind: 'page' as const })),
		...Array.from({ length: states }, (_, index) => ({ id: `s${index}`, kind: 'state' as const })),
	].map(({ id, kind }) => ({ id, name: id, kind, origin: 'scan', edited: false, missing: false }));

describe('screensSummary', () => {
	test('an empty flow has zero screens and empty bars, not NaN', () => {
		expect(screensSummary([], 10)).toEqual({
			total: '0 screens',
			split: '0 pages · 0 states',
			pagePct: 0,
			statePct: 0,
		});
		expect(screensSummary([], 0)).toEqual({ total: '0 screens', split: '0 pages · 0 states', pagePct: 0, statePct: 0 });
	});

	test('a flow of only states has no page bar', () => {
		expect(screensSummary(screens(0, 3), 6)).toEqual({
			total: '3 screens',
			split: '0 pages · 3 states',
			pagePct: 0,
			statePct: 50,
		});
	});

	test('uses the singular for one screen, one page and one state', () => {
		expect(screensSummary(screens(1, 0), 1)).toMatchObject({ total: '1 screen', split: '1 page · 0 states' });
		expect(screensSummary(screens(0, 1), 1)).toMatchObject({ total: '1 screen', split: '0 pages · 1 state' });
		expect(screensSummary(screens(1, 1), 2)).toMatchObject({ total: '2 screens', split: '1 page · 1 state' });
	});

	test('scales the bars to the largest flow, so the longest one is full width', () => {
		const largest = screensSummary(screens(3, 1), 4);
		const half = screensSummary(screens(1, 1), 4);

		expect(largest.pagePct + largest.statePct).toBe(100);
		expect(half).toMatchObject({ pagePct: 25, statePct: 25 });
	});
});
