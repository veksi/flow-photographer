import type { App } from 'electron';

/**
 * Lets one copy of the app run at a time: two copies would share the projects folder and could rebuild
 * `dist/` under each other. Returns false when another copy is running, and this copy quits. When a second
 * copy is opened later, `focus` brings this one to the front. The quitting copy says why on stderr, so a run
 * started while the designer's copy is open isn't silent.
 */
export function claimSingleInstance(
	app: Pick<App, 'requestSingleInstanceLock' | 'quit' | 'on'>,
	focus: () => void,
	say: (line: string) => void = console.error
): boolean {
	if (!app.requestSingleInstanceLock()) {
		say('Flow Photographer is already open, so this copy quit.');
		app.quit();

		return false;
	}

	app.on('second-instance', focus);

	return true;
}

interface FocusableWindow {
	isMinimized: () => boolean;
	restore: () => void;
	focus: () => void;
}

/**
 * What opening the app again does in the running copy: bring its window to the front, or, on a Mac where the
 * last window was closed but the app kept running, open a new one. Nothing opens while `canCreate` is false
 * (the app is still building, or the build failed).
 */
export function showOrCreateWindow(windows: FocusableWindow[], canCreate: boolean, create: () => void): void {
	const window = windows[0];

	if (window) {
		if (window.isMinimized()) window.restore();
		window.focus();
	} else if (canCreate) {
		create();
	}
}
