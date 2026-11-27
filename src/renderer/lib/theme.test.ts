import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, readChoice, useTheme } from './theme.ts';

/** A stand-in for `matchMedia('(prefers-color-scheme: dark)')` that the test can flip. */
function mockMedia(dark: boolean) {
	const listeners = new Set<() => void>();
	const media = {
		matches: dark,
		addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
		removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
	};
	vi.stubGlobal(
		'matchMedia',
		vi.fn(() => media)
	);

	return {
		media: media as unknown as MediaQueryList,
		flip(next: boolean) {
			media.matches = next;
			listeners.forEach((listener) => listener());
		},
	};
}

beforeEach(() => {
	localStorage.clear();
	delete document.documentElement.dataset.theme;
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('readChoice', () => {
	it('returns the stored choice', () => {
		localStorage.setItem('flow-theme', 'light');

		expect(readChoice()).toBe('light');
	});

	it('uses the theme a snapshot run asks for over the stored one', () => {
		localStorage.setItem('flow-theme', 'dark');
		window.location.hash = '#theme=light';

		expect(readChoice()).toBe('light');

		window.location.hash = '';
	});

	it('falls back to system when nothing or something invalid is stored', () => {
		expect(readChoice()).toBe('system');

		localStorage.setItem('flow-theme', 'purple');

		expect(readChoice()).toBe('system');
	});

	it('falls back to system when storage throws', () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new Error('blocked');
		});

		expect(readChoice()).toBe('system');
	});
});

describe('applyTheme', () => {
	it('follows the system when the choice is system', () => {
		applyTheme('system', mockMedia(true).media);
		expect(document.documentElement.dataset.theme).toBe('dark');

		applyTheme('system', mockMedia(false).media);
		expect(document.documentElement.dataset.theme).toBe('light');
	});

	it('uses an explicit choice whatever the system says', () => {
		applyTheme('light', mockMedia(true).media);

		expect(document.documentElement.dataset.theme).toBe('light');
	});
});

describe('useTheme', () => {
	it('stores and applies a new choice', () => {
		mockMedia(true);
		const { result } = renderHook(() => useTheme());

		expect(result.current.choice).toBe('system');
		expect(document.documentElement.dataset.theme).toBe('dark');

		act(() => result.current.setChoice('light'));

		expect(result.current.choice).toBe('light');
		expect(document.documentElement.dataset.theme).toBe('light');
		expect(localStorage.getItem('flow-theme')).toBe('light');
	});

	it('still applies the choice when storage throws on write', () => {
		mockMedia(false);
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('full');
		});
		const { result } = renderHook(() => useTheme());

		act(() => result.current.setChoice('dark'));

		expect(document.documentElement.dataset.theme).toBe('dark');
	});

	it('follows the system while the choice is system, and stops once it is not', () => {
		const system = mockMedia(true);
		const { result } = renderHook(() => useTheme());

		act(() => system.flip(false));
		expect(document.documentElement.dataset.theme).toBe('light');

		act(() => result.current.setChoice('dark'));
		act(() => system.flip(false));
		expect(document.documentElement.dataset.theme).toBe('dark');
	});
});
