import { describe, expect, test } from 'vitest';
import type { Flow } from '../../../shared/types.ts';
import { toEdits } from './toEdits.ts';

const flow = (id: string, screens: string[]): Flow => ({
	id,
	name: `Flow ${id}`,
	start: `/${id}`,
	access: 'logged-in',
	accessFrom: 'scan',
	origin: 'scan',
	edited: true,
	missing: true,
	state: 'ignored',
	hiddenAt: '2026-11-28T10:00:00.000Z',
	addedAt: '2026-11-27T10:00:00.000Z',
	files: [],
	notes: '',
	screens: screens.map((screenId) => ({
		id: screenId,
		name: `Screen ${screenId}`,
		kind: 'state',
		origin: 'scan',
		edited: true,
		missing: true,
		deleted: true,
	})),
});

describe('toEdits', () => {
	test('keeps what the editor sends, with the state and the deleted flags, and drops the rest, access included', () => {
		expect(toEdits([flow('a', ['one'])])).toEqual([
			{
				id: 'a',
				name: 'Flow a',
				start: '/a',
				state: 'ignored',
				screens: [{ id: 'one', name: 'Screen one', kind: 'state', deleted: true }],
			},
		]);
	});

	test('keeps the ids and the order of flows and screens', () => {
		const edits = toEdits([flow('b', ['y', 'x']), flow('a', [])]);

		expect(edits.map((edit) => edit.id)).toEqual(['b', 'a']);
		expect(edits[0]?.screens.map((screen) => screen.id)).toEqual(['y', 'x']);
	});
});
