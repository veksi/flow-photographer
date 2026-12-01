import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countChanges, screenChange } from '../shared/changes.ts';
import { screenStoreKey } from '../shared/screen-key.ts';
import type {
	CaptureCompare,
	CaptureEntry,
	CaptureRecord,
	CompareResult,
	ScreenCaptures,
	Variants,
} from '../shared/types.ts';

const compare = (result: CompareResult, overrides: Partial<CaptureCompare> = {}): CaptureCompare => ({
	result,
	changedShare: result === 'same' ? 0 : null,
	sizeChanged: false,
	explanation: null,
	...overrides,
});
/** Named `390` and `1440`. */
const twoWidths: Variants = { widths: [390, 1440], themes: ['light'], languages: [] };
const entry = (cmp: CaptureCompare | null, takenAt = '2026-11-30T10:00:00.000Z'): CaptureEntry => ({
	file: '/tmp/shots/a.png',
	takenAt,
	commit: null,
	sha256: 'hash',
	width: 10,
	height: 10,
	masked: { counts: { email: 0, iban: 0, phone: 0, card: 0, secret: 0 }, selectors: {}, invalid: [], areas: [] },
	previous: null,
	compare: cmp,
	diff: null,
});

test('screenChange picks the most changed of the latest captures', () => {
	assert.deepEqual(
		screenChange(
			{
				'1440': entry(compare('same')),
				'390': entry(compare('changed', { changedShare: 0.02 })),
			},
			twoWidths
		),
		{ result: 'changed', variant: '390', changedShare: 0.02, sizeChanged: false, explanation: null }
	);
});

test('screenChange counts a size change as the most changed and keeps the explanation it finds', () => {
	const change = screenChange(
		{
			'1440': entry(compare('changed', { changedShare: 0.01, explanation: 'A row is new.' })),
			'390': entry(compare('changed', { sizeChanged: true })),
		},
		twoWidths
	);

	assert.equal(change?.variant, '390');
	assert.equal(change?.sizeChanged, true);
	assert.equal(change?.explanation, 'A row is new.');
});

test('screenChange counts an unknown share as more changed than a known one', () => {
	const change = screenChange(
		{
			'1440': entry(compare('changed', { changedShare: 0.5 })),
			'390': entry(compare('changed', { changedShare: null })),
		},
		twoWidths
	);

	assert.equal(change?.variant, '390');
});

test('screenChange shows New over Same', () => {
	const change = screenChange({ '1440': entry(compare('new')), '390': entry(compare('same')) }, twoWidths);

	assert.equal(change?.result, 'new');
	assert.equal(change?.variant, '1440');
});

test('screenChange is null when nothing has a comparison', () => {
	assert.equal(screenChange({}, twoWidths), null);
	assert.equal(screenChange({ '1440': entry(null), '390': entry(null) }, twoWidths), null);
});

test('screenChange leaves out variants the project no longer has', () => {
	const themes: Variants = { widths: [1440], themes: ['light', 'dark'], languages: [] };
	const change = screenChange(
		{
			default: entry(compare('changed', { changedShare: 0.4, explanation: 'An old line.' })),
			light: entry(compare('same')),
			dark: entry(compare('same')),
		},
		themes
	);

	assert.deepEqual(change, {
		result: 'same',
		variant: 'light',
		changedShare: 0,
		sizeChanged: false,
		explanation: null,
	});
});

test('screenChange weighs every variant when the screen has none of the current ones', () => {
	const themes: Variants = { widths: [1440], themes: ['light', 'dark'], languages: [] };
	const change = screenChange({ default: entry(compare('changed', { changedShare: 0.4 })) }, themes);

	assert.equal(change?.result, 'changed');
	assert.equal(change?.variant, 'default');
});

test('countChanges counts screens with a capture at or after the time', () => {
	const t1 = '2026-11-30T12:00:00.000Z';
	const before = '2026-11-30T11:00:00.000Z';
	const screen = (captures: Record<string, CaptureEntry>): ScreenCaptures => ({ captures, last: null });
	const record: CaptureRecord = {
		version: 1,
		lastRun: null,
		screens: {
			[screenStoreKey('f', 'a')]: screen({ default: entry(compare('changed', { changedShare: 0.1 }), t1) }),
			[screenStoreKey('f', 'b')]: screen({ default: entry(compare('new'), t1) }),
			[screenStoreKey('f', 'c')]: screen({ default: entry(compare('same'), t1) }),
			[screenStoreKey('f', 'd')]: screen({ default: entry(compare('changed', { changedShare: 0.1 }), before) }),
			[screenStoreKey('f', 'e')]: screen({
				'1440': entry(compare('same'), t1),
				'390': entry(compare('changed', { changedShare: 0.1 }), t1),
			}),
		},
	};

	assert.deepEqual(countChanges(record, t1), { changed: 2, newScreens: 1 });
});
