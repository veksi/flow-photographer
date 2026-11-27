import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

// `pnpm test` runs from the repo root.
const css = readFileSync('src/renderer/styles.css', 'utf8');

/** The `--c-*` declarations of the block that starts with `opener`. */
function tokens(opener: string): Record<string, string> {
	const start = css.indexOf(opener);
	const end = css.indexOf('}', start);

	expect(start, `${opener} is in styles.css`).toBeGreaterThanOrEqual(0);

	return Object.fromEntries([...css.slice(start, end).matchAll(/(--c-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
}

const dark = tokens(":root,\n:root[data-theme='dark'] {");
const light = tokens(":root[data-theme='light'] {");
const osLight = tokens(':root:not([data-theme]) {');

/** WCAG contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
	const luminance = (hex: string) => {
		const [r, g, bl] = [1, 3, 5].map((at) => {
			const c = parseInt(hex.slice(at, at + 2), 16) / 255;

			return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		}) as [number, number, number];

		return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
	};
	const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];

	return (high + 0.05) / (low + 0.05);
}

describe('theme tokens', () => {
	test('the dark and light palettes define the same tokens', () => {
		expect(Object.keys(light).sort()).toEqual(Object.keys(dark).sort());
	});

	test('before data-theme is set, a Mac in light mode gets the light palette', () => {
		expect(osLight).toEqual(light);
	});

	test('the neutral focus colour reaches 3:1 on the panel and the input in both themes', () => {
		for (const palette of [dark, light]) {
			expect(contrast(palette['--c-focus'] as string, palette['--c-panel'] as string)).toBeGreaterThanOrEqual(3);
			expect(contrast(palette['--c-focus'] as string, palette['--c-input'] as string)).toBeGreaterThanOrEqual(3);
		}
	});

	test('the focus colour is not the red of errors', () => {
		expect(dark['--c-focus']).not.toBe(dark['--c-accent']);
		expect(light['--c-focus']).not.toBe(light['--c-accent']);
	});
});
