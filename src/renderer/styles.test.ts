import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

// `pnpm test` runs from the repo root.
const css = readFileSync('src/renderer/styles.css', 'utf8');

/** Every `--c-*` token with its light and dark colour, from `light-dark(<light>, <dark>)`. */
const tokens = [...css.matchAll(/(--c-[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => {
	const pair = /^light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)$/.exec(value as string);

	return { name: name as string, value: value as string, light: pair?.[1], dark: pair?.[2] };
});
const token = (name: string) => tokens.find((entry) => entry.name === name) as { light: string; dark: string };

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
	test('every token is written once, with its light and its dark value side by side', () => {
		expect(tokens.length).toBeGreaterThan(40);
		expect(new Set(tokens.map((entry) => entry.name)).size).toBe(tokens.length);

		// The one token that is not a single colour: the switch's shadow, which only shows in light.
		const shadow = tokens.filter((entry) => !entry.light);

		expect(shadow.map((entry) => entry.name)).toEqual(['--c-seg-shadow']);
		expect(shadow[0]?.value).toContain('light-dark(');
	});

	test('the page follows the Mac until a theme is chosen, then the choice', () => {
		expect(css).toMatch(/:root \{\n\tcolor-scheme: light dark;/);
		expect(css).toMatch(/:root\[data-theme='dark'\] \{\n\tcolor-scheme: dark;\n\}/);
		expect(css).toMatch(/:root\[data-theme='light'\] \{\n\tcolor-scheme: light;\n\}/);
	});

	test('every token is a Tailwind colour or shadow', () => {
		for (const { name } of tokens) expect(css, name).toContain(`var(${name})`);
	});

	test('the neutral focus colour reaches 3:1 on the panel and the input in both themes', () => {
		for (const theme of ['light', 'dark'] as const) {
			expect(contrast(token('--c-focus')[theme], token('--c-panel')[theme])).toBeGreaterThanOrEqual(3);
			expect(contrast(token('--c-focus')[theme], token('--c-input')[theme])).toBeGreaterThanOrEqual(3);
		}
	});

	test('the focus colour is not the red of errors', () => {
		expect(token('--c-focus').dark).not.toBe(token('--c-accent').dark);
		expect(token('--c-focus').light).not.toBe(token('--c-accent').light);
	});
});
