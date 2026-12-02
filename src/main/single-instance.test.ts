import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimSingleInstance, showOrCreateWindow } from './single-instance.ts';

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
	const said: string[] = [];

	assert.equal(
		claimSingleInstance(
			app,
			() => focused++,
			(line) => said.push(line)
		),
		false
	);
	assert.deepEqual(calls, ['quit']);
	assert.deepEqual(said, ['Flow Photographer is already open, so this copy quit.']);
	assert.equal(listeners['second-instance'], undefined);
	assert.equal(focused, 0);
});

test('claimSingleInstance keeps running and focuses the window when a second copy starts', () => {
	const { app, calls, listeners } = fakeApp(true);
	let focused = 0;
	const said: string[] = [];

	assert.equal(
		claimSingleInstance(
			app,
			() => focused++,
			(line) => said.push(line)
		),
		true
	);
	assert.deepEqual(calls, []);
	assert.deepEqual(said, []);

	listeners['second-instance']?.();
	assert.equal(focused, 1);
});

function fakeWindow(minimized: boolean) {
	const calls: string[] = [];

	return {
		calls,
		window: {
			isMinimized: () => minimized,
			restore: () => void calls.push('restore'),
			focus: () => void calls.push('focus'),
		},
	};
}

test('showOrCreateWindow brings an existing window to the front, restoring it when minimized', () => {
	const open = fakeWindow(false);
	const minimized = fakeWindow(true);
	let created = 0;

	showOrCreateWindow([open.window], true, () => created++);
	showOrCreateWindow([minimized.window], true, () => created++);

	assert.deepEqual(open.calls, ['focus']);
	assert.deepEqual(minimized.calls, ['restore', 'focus']);
	assert.equal(created, 0);
});

test('showOrCreateWindow opens a window when none is open and windows are allowed', () => {
	let created = 0;

	showOrCreateWindow([], true, () => created++);

	assert.equal(created, 1);
});

test('showOrCreateWindow opens nothing while windows are not allowed', () => {
	let created = 0;

	showOrCreateWindow([], false, () => created++);

	assert.equal(created, 0);
});
