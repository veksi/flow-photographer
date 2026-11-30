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

// jsdom has `HTMLDialogElement` but not `showModal()` or `close()`. These only set and remove `open`, which is all the
// tests need: there is no top layer and no Escape key, so a test fires the dialog's `cancel` event itself.
if (!HTMLDialogElement.prototype.showModal) {
	HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
		this.setAttribute('open', '');
	};
	HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
		this.removeAttribute('open');
	};
}
