import { describe, expect, test } from 'vitest';
import { filterScreens } from './filterScreens.ts';

const rows = [
	{ key: 'a', name: 'Offer list', kind: 'page' as const, deleted: false },
	{ key: 'b', name: 'Empty list', kind: 'state' as const, deleted: false },
	{ key: 'c', name: 'Vehicle', kind: 'page' as const, deleted: false },
	{ key: 'd', name: '', kind: 'state' as const, deleted: false },
];

describe('filterScreens', () => {
	test('shows every row with no text and all kinds', () => {
		expect([...filterScreens(rows, '', 'all')]).toEqual(['a', 'b', 'c', 'd']);
	});

	test('filters by text, ignoring case and surrounding spaces', () => {
		expect([...filterScreens(rows, '  LIST ', 'all')]).toEqual(['a', 'b']);
	});

	test('filters by kind', () => {
		expect([...filterScreens(rows, '', 'page')]).toEqual(['a', 'c']);
		expect([...filterScreens(rows, '', 'state')]).toEqual(['b', 'd']);
	});

	test('filters by text and kind together', () => {
		expect([...filterScreens(rows, 'list', 'state')]).toEqual(['b']);
		expect([...filterScreens(rows, 'vehicle', 'state')]).toEqual([]);
	});

	describe('with deleted rows', () => {
		const withDeleted = [
			...rows,
			{ key: 'e', name: 'Old list', kind: 'page' as const, deleted: true },
			{ key: 'f', name: 'Old state', kind: 'state' as const, deleted: true },
		];

		test('all, page and state never return a deleted row', () => {
			expect([...filterScreens(withDeleted, '', 'all')]).toEqual(['a', 'b', 'c', 'd']);
			expect([...filterScreens(withDeleted, '', 'page')]).toEqual(['a', 'c']);
			expect([...filterScreens(withDeleted, '', 'state')]).toEqual(['b', 'd']);
			expect([...filterScreens(withDeleted, 'old', 'all')]).toEqual([]);
		});

		test('deleted returns only deleted rows, and the text still applies', () => {
			expect([...filterScreens(withDeleted, '', 'deleted')]).toEqual(['e', 'f']);
			expect([...filterScreens(withDeleted, 'LIST', 'deleted')]).toEqual(['e']);
		});
	});
});
