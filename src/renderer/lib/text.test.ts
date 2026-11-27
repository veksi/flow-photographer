import { describe, expect, test } from 'vitest';
import { errorText, folderName, timeAgo } from './text.ts';

describe('errorText', () => {
	test("strips Electron's remote method prefix", () => {
		expect(errorText(new Error("Error invoking remote method 'x': Error: Boom"))).toBe('Boom');
	});

	test('leaves other messages alone and accepts non-errors', () => {
		expect(errorText(new Error('Plain'))).toBe('Plain');
		expect(errorText('Just text')).toBe('Just text');
	});
});

describe('timeAgo', () => {
	const now = Date.parse('2026-11-27T12:00:00Z');
	const ago = (ms: number) => new Date(now - ms).toISOString();
	const minute = 60_000;
	const hour = 60 * minute;
	const day = 24 * hour;

	test.each([
		['20 seconds', 20_000, 'just now'],
		['5 minutes', 5 * minute, '5 min ago'],
		['3 hours', 3 * hour, '3 h ago'],
		['1 day', day, 'yesterday'],
		['4 days', 4 * day, '4 days ago'],
	])('%s ago reads %s', (_label, ms, text) => {
		expect(timeAgo(ago(ms), now)).toBe(text);
	});
});

describe('folderName', () => {
	test('is the last folder of a path, with or without a trailing slash', () => {
		expect(folderName('/Users/me/work/app')).toBe('app');
		expect(folderName('/Users/me/work/app/')).toBe('app');
		expect(folderName('app')).toBe('app');
	});
});
