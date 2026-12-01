import { describe, expect, test } from 'vitest';
import type { ScreenChange } from '../../../shared/changes.ts';
import { bestEffort, changeLabel, outdatedTitle } from './changeText.ts';

const change = (overrides: Partial<ScreenChange>): ScreenChange => ({
	result: 'changed',
	variant: 'default',
	changedShare: null,
	sizeChanged: false,
	explanation: null,
	...overrides,
});

describe('changeLabel', () => {
	test.each([
		[change({ changedShare: 0.0423 }), 'Changed · 4%'],
		[change({ changedShare: 0.5 }), 'Changed · 50%'],
		[change({ changedShare: 0.003 }), 'Changed · 0.3%'],
		[change({ changedShare: 0.0001 }), 'Changed · 0.1%'],
		[change({ sizeChanged: true }), 'Changed · new size'],
		[change({ sizeChanged: true, changedShare: 0.2 }), 'Changed · new size'],
		[change({ changedShare: null }), 'Changed'],
	])('%j reads "%s"', (own, text) => {
		expect(changeLabel(own)).toBe(text);
	});
});

describe('outdatedTitle', () => {
	test('is the reason, a space and the best-effort sentence', () => {
		expect(outdatedTitle({ state: 'outdated', reason: 'src/pages/offers.tsx changed.' })).toBe(
			`src/pages/offers.tsx changed. ${bestEffort}`
		);
	});

	test('the best-effort sentence says Claude listed the files', () => {
		expect(bestEffort).toBe(
			'Claude listed the files behind each flow, so a change deep in an import chain can be missed.'
		);
	});

	test('a mark without a reason is the sentence alone', () => {
		expect(outdatedTitle({ state: 'outdated', reason: null })).toBe(bestEffort);
	});
});
