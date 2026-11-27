import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';

// jsdom has no `matchMedia`. Every test gets a light Mac, so the theme switch can render; a test that needs to flip the
// preference stubs its own.
beforeEach(() => {
	vi.stubGlobal(
		'matchMedia',
		vi.fn(() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
	);
});

afterEach(() => {
	cleanup();
});
