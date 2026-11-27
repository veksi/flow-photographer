import { useCallback, useEffect, useState } from 'react';
import { readSnapshotHint } from './snapshotHint.ts';

export type ThemeChoice = 'system' | 'dark' | 'light';

const storageKey = 'flow-theme';
const choices: readonly string[] = ['system', 'dark', 'light'];

/** The media query that says whether the Mac is in dark mode. */
export const darkQuery = '(prefers-color-scheme: dark)';

/** The saved choice (or the theme a snapshot run asked for). System when nothing valid is saved, or when the storage can't be read. */
export function readChoice(): ThemeChoice {
	const asked = readSnapshotHint().theme;

	if (asked) return asked;

	try {
		const stored = localStorage.getItem(storageKey);
		return stored !== null && choices.includes(stored) ? (stored as ThemeChoice) : 'system';
	} catch {
		return 'system';
	}
}

/** Puts the choice on `<html data-theme>`. The system choice follows the media query. */
export function applyTheme(choice: ThemeChoice, media: MediaQueryList): void {
	const dark = choice === 'system' ? media.matches : choice === 'dark';
	document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

/** The theme choice, saved and applied. While it is System, it follows the Mac's appearance. */
export function useTheme(): { choice: ThemeChoice; setChoice: (choice: ThemeChoice) => void } {
	const [choice, setChoiceState] = useState<ThemeChoice>(readChoice);

	useEffect(() => {
		const media = window.matchMedia(darkQuery);
		applyTheme(choice, media);

		if (choice !== 'system') return;

		const onChange = () => applyTheme(choice, media);
		media.addEventListener('change', onChange);
		return () => media.removeEventListener('change', onChange);
	}, [choice]);

	const setChoice = useCallback((next: ThemeChoice) => {
		try {
			localStorage.setItem(storageKey, next);
		} catch {
			// The choice still applies for this session.
		}
		setChoiceState(next);
	}, []);

	return { choice, setChoice };
}
