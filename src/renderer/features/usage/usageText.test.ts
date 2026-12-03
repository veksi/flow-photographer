import { expect, test } from 'vitest';
import { modelsText, percentText, priceText, tokensText } from './usageText.ts';

test.each([
	[0, '0'],
	[950, '950'],
	[1000, '1k'],
	[12_400, '12.4k'],
	[999_949, '999.9k'],
	[999_950, '1M'],
	[1_200_000, '1.2M'],
])('tokensText: %d reads %s', (tokens, text) => {
	expect(tokensText(tokens)).toBe(text);
});

test.each([
	[0.84, '≈ $0.84 at API prices'],
	[0.004, '≈ $0.00 at API prices'],
	[0, '≈ $0.00 at API prices'],
	[12.5, '≈ $12.50 at API prices'],
])('priceText: %d reads %s', (usd, text) => {
	expect(priceText(usd)).toBe(text);
});

test.each([
	[6, '6%'],
	[6.4, '6%'],
	[0, '0%'],
	[null, '—'],
])('percentText: %s reads %s', (share, text) => {
	expect(percentText(share)).toBe(text);
});

test('modelsText names the models in a fixed order, joined with a plus', () => {
	expect(modelsText(['opus', 'sonnet'])).toBe('Sonnet + Opus');
	expect(modelsText(['haiku'])).toBe('Haiku');
	expect(modelsText(['other', 'haiku'])).toBe('Haiku + Other');
	expect(modelsText([])).toBe('—');
});
