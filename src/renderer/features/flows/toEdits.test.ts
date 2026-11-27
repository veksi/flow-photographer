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
	screens: screens.map((screenId) => ({
		id: screenId,
		name: `Screen ${screenId}`,
		kind: 'state',
		origin: 'scan',
		edited: true,
		missing: true,
	})),
});

describe('toEdits', () => {
	test('keeps what the editor sends and drops origin, edited, missing and accessFrom', () => {
		expect(toEdits([flow('a', ['one'])])).toEqual([
			{
				id: 'a',
				name: 'Flow a',
				start: '/a',
				access: 'logged-in',
				screens: [{ id: 'one', name: 'Screen one', kind: 'state' }],
			},
		]);
	});

	test('keeps the ids and the order of flows and screens', () => {
		const edits = toEdits([flow('b', ['y', 'x']), flow('a', [])]);

		expect(edits.map((edit) => edit.id)).toEqual(['b', 'a']);
		expect(edits[0]?.screens.map((screen) => screen.id)).toEqual(['y', 'x']);
	});
});
