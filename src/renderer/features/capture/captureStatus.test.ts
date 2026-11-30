import { describe, expect, test } from 'vitest';
import type { CaptureRecord, ScreenAttempt } from '../../../shared/types.ts';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import { captureStatus } from './captureStatus.ts';

const now = Date.parse('2026-11-30T12:00:00.000Z');
const ref = { flowId: 'offers', screenId: 'new-offer' };

const recordWith = (last: Partial<ScreenAttempt>): CaptureRecord => ({
	version: 1,
	lastRun: null,
	screens: {
		[screenStoreKey(ref.flowId, ref.screenId)]: {
			captures: {},
			last: {
				at: '2026-11-30T11:57:00.000Z',
				outcome: 'taken',
				reason: null,
				tried: [],
				blockedWrites: false,
				...last,
			},
		},
	},
});

describe('captureStatus', () => {
	test('a screen with no entry was not tried', () => {
		expect(captureStatus(undefined, ref, now)).toEqual({ label: 'Not tried', tone: 'neutral', detail: null });
		expect(captureStatus({ version: 1, screens: {}, lastRun: null }, ref, now)).toEqual({
			label: 'Not tried',
			tone: 'neutral',
			detail: null,
		});
	});

	test('a screen with no last attempt was not tried', () => {
		const record = recordWith({});
		const entry = record.screens[screenStoreKey(ref.flowId, ref.screenId)];

		if (entry) entry.last = null;

		expect(captureStatus(record, ref, now).label).toBe('Not tried');
	});

	test('taken says how long ago', () => {
		expect(captureStatus(recordWith({ outcome: 'taken' }), ref, now)).toEqual({
			label: 'Taken · 3 min ago',
			tone: 'ok',
			detail: null,
		});
	});

	test("couldn't reach carries the reason", () => {
		expect(captureStatus(recordWith({ outcome: 'couldnt', reason: 'No link found.' }), ref, now)).toEqual({
			label: "Couldn't reach",
			tone: 'bad',
			detail: 'No link found.',
		});
	});

	test('a recipe Claude fixed is a warning', () => {
		expect(captureStatus(recordWith({ outcome: 'recipe-fixed' }), ref, now)).toEqual({
			label: 'Recipe broke · Claude fixed it',
			tone: 'warn',
			detail: null,
		});
	});

	test("a recipe Claude couldn't fix carries the reason", () => {
		expect(captureStatus(recordWith({ outcome: 'recipe-broke', reason: 'The button is gone.' }), ref, now)).toEqual({
			label: "Recipe broke · Claude couldn't fix it",
			tone: 'bad',
			detail: 'The button is gone.',
		});
	});

	test('another screen of the record does not count', () => {
		expect(captureStatus(recordWith({}), { flowId: 'offers', screenId: 'other' }, now).label).toBe('Not tried');
	});
});
