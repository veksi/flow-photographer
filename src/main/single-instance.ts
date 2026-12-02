import type { App } from 'electron';

/**
 * Lets one copy of the app run at a time: two copies would share the projects folder and could rebuild
 * `dist/` under each other. Returns false when another copy is running, and this copy quits. When a second
 * copy is opened later, `focus` brings this one to the front.
 */
export function claimSingleInstance(
	app: Pick<App, 'requestSingleInstanceLock' | 'quit' | 'on'>,
	focus: () => void
): boolean {
	if (!app.requestSingleInstanceLock()) {
		app.quit();

		return false;
	}

	app.on('second-instance', focus);

	return true;
}
