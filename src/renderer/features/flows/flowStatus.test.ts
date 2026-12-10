import { describe, expect, test } from 'vitest';
import type { Flow } from '../../../shared/types.ts';
import { flowStatus, statusChoice, statusChoices, statusLabels } from './flowStatus.ts';

const flow = (overrides: Partial<Flow> = {}): Flow => ({
	id: 'a',
	name: 'Flow a',
	start: '/a',
	access: 'logged-out',
	accessFrom: 'scan',
	origin: 'scan',
	edited: false,
	missing: false,
	state: 'active',
	hiddenAt: null,
	addedAt: null,
	files: [],
	notes: '',
	screens: [],
	...overrides,
});

const scannedAt = '2026-11-01T10:00:00.000Z';

describe('flowStatus', () => {
	test('a deleted flow is Deleted, even when it is also missing', () => {
		expect(flowStatus(flow({ state: 'deleted', missing: true }), scannedAt)).toEqual({ label: 'Deleted', tone: 'bad' });
	});

	test('an ignored flow is Ignored, even when it is also missing or new', () => {
		expect(flowStatus(flow({ state: 'ignored', missing: true }), scannedAt)).toEqual({
			label: 'Ignored',
			tone: 'neutral',
		});
		expect(flowStatus(flow({ state: 'ignored', addedAt: scannedAt }), scannedAt).label).toBe('Ignored');
	});

	test('a flow the last scan did not find is "Not found in last scan", even when it is new', () => {
		expect(flowStatus(flow({ missing: true, addedAt: scannedAt }), scannedAt)).toEqual({
			label: 'Not found in last scan',
			tone: 'warn',
		});
	});

	test('a flow added by the last scan is New', () => {
		expect(flowStatus(flow({ addedAt: scannedAt }), scannedAt)).toEqual({ label: 'New', tone: 'info' });
	});

	test('a flow added by an earlier scan, or with no scan time, is Ready', () => {
		expect(flowStatus(flow({ addedAt: '2026-10-01T10:00:00.000Z' }), scannedAt)).toEqual({
			label: 'Ready',
			tone: 'ok',
		});
		expect(flowStatus(flow({ addedAt: null }), null)).toEqual({ label: 'Ready', tone: 'ok' });
		expect(flowStatus(flow({ addedAt: scannedAt }), null).label).toBe('Ready');
	});
});

test.each([
	[{ state: 'deleted' as const, missing: true }, 'deleted'],
	[{ state: 'ignored' as const }, 'ignored'],
	[{ missing: true }, 'missing'],
	[{ addedAt: '2026-11-01T10:00:00.000Z' }, 'new'],
	[{}, 'ready'],
])('statusChoice: %j is %s', (overrides, expected) => {
	expect(statusChoice(flow(overrides), '2026-11-01T10:00:00.000Z')).toBe(expected);
});

test('statusLabels: the labels the pill shows, in the order of statusChoices', () => {
	expect(statusChoices.map((choice) => statusLabels[choice])).toEqual([
		'Ready',
		'New',
		'Not found in last scan',
		'Ignored',
		'Deleted',
	]);
});
