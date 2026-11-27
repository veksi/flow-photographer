import { describe, expect, test } from 'vitest';
import type { FlowEdit } from '../../../shared/types.ts';
import { mergeEdit } from './mergeEdit.ts';

const edit = (id: string | undefined, name: string): FlowEdit => ({
	...(id && { id }),
	name,
	start: '/',
	access: 'unknown',
	state: 'active',
	screens: [],
});

describe('mergeEdit', () => {
	const list = [edit('a', 'A'), edit('b', 'B'), edit('c', 'C')];

	test('replaces the flow being edited where it stands in the live list', () => {
		const edited = edit('b', 'B2');

		expect(mergeEdit(list, 'b', edited)).toEqual({ edits: [list[0], edited, list[2]], index: 1 });
	});

	test('appends a new flow', () => {
		const added = edit(undefined, 'New');

		expect(mergeEdit(list, undefined, added)).toEqual({ edits: [...list, added], index: 3 });
	});

	test('appends the flow when it vanished from the live list meanwhile', () => {
		const edited = edit('gone', 'Gone');

		expect(mergeEdit(list, 'gone', edited)).toEqual({ edits: [...list, edited], index: 3 });
	});

	test('does not change the list it was given', () => {
		mergeEdit(list, 'a', edit('a', 'A2'));

		expect(list.map((item) => item.name)).toEqual(['A', 'B', 'C']);
	});
});
