import { describe, expect, test } from 'vitest';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type { OutdatedReport } from '../../../shared/types.ts';
import { outdatedRefs } from './outdated.ts';

describe('outdatedRefs', () => {
	test('lists the outdated and maybe-outdated screens in report order', () => {
		const report: OutdatedReport = {
			commit: 'abc1234',
			notice: null,
			screens: {
				[screenStoreKey('a', 'one')]: { state: 'outdated', reason: 'x' },
				[screenStoreKey('a', 'two')]: { state: 'cant-tell', reason: 'y' },
				[screenStoreKey('b', 'three')]: { state: 'maybe-outdated', reason: 'z' },
				[screenStoreKey('b', 'four')]: { state: 'fresh', reason: null },
			},
		};

		expect(outdatedRefs(report)).toEqual([
			{ flowId: 'a', screenId: 'one' },
			{ flowId: 'b', screenId: 'three' },
		]);
	});

	test('is empty without a report, and skips a key that names no screen', () => {
		expect(outdatedRefs(undefined)).toEqual([]);
		expect(
			outdatedRefs({ commit: null, notice: null, screens: { 'not a key': { state: 'outdated', reason: null } } })
		).toEqual([]);
	});
});
