import { describe, expect, test } from 'vitest';
import { filterScreens } from './filterScreens.ts';

const rows = [
	{ key: 'a', name: 'Offer list', kind: 'page' as const },
	{ key: 'b', name: 'Empty list', kind: 'state' as const },
	{ key: 'c', name: 'Vehicle', kind: 'page' as const },
	{ key: 'd', name: '', kind: 'state' as const },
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
});
