import { vi } from 'vitest';

/** jsdom has no `matchMedia`: stands in for it (a light Mac) so the theme switch can render. Undo with `vi.unstubAllGlobals()`. */
export function stubMatchMedia() {
	vi.stubGlobal(
		'matchMedia',
		vi.fn(() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
	);
}
