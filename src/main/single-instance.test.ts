import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimSingleInstance } from './single-instance.ts';

type ElectronApp = Parameters<typeof claimSingleInstance>[0];

function fakeApp(lock: boolean) {
	const calls: string[] = [];
	const listeners: Record<string, () => void> = {};

	return {
		calls,
		listeners,
		// Electron's `on` has an overload per event; the fake keeps only the one the code uses.
		app: {
			requestSingleInstanceLock: () => lock,
			quit: () => void calls.push('quit'),
			on: (event: string, listener: () => void) => {
				listeners[event] = listener;
			},
		} as unknown as ElectronApp,
	};
}

test('claimSingleInstance quits this copy when another one holds the lock', () => {
	const { app, calls, listeners } = fakeApp(false);
	let focused = 0;

	assert.equal(
		claimSingleInstance(app, () => focused++),
		false
	);
	assert.deepEqual(calls, ['quit']);
	assert.equal(listeners['second-instance'], undefined);
	assert.equal(focused, 0);
});

test('claimSingleInstance keeps running and focuses the window when a second copy starts', () => {
	const { app, calls, listeners } = fakeApp(true);
	let focused = 0;

	assert.equal(
		claimSingleInstance(app, () => focused++),
		true
	);
	assert.deepEqual(calls, []);

	listeners['second-instance']?.();
	assert.equal(focused, 1);
});
