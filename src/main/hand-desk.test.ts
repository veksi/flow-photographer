import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { RunWait } from '../shared/types.ts';
import { clearWait, takeAnswer, takePause, writeWait } from './capture-tools/wait-files.ts';
import type { WaitFile } from './capture-tools/wait-files.ts';
import { createHandDesk } from './hand-desk.ts';

const flow = {
	id: 'f1',
	name: 'Checkout',
	screens: [
		{ id: 's1', name: 'Cart' },
		{ id: 's2', name: 'Payment' },
	],
};

const waitOf = (id: string, extra: Partial<WaitFile> = {}): WaitFile => ({
	id,
	kind: 'asked',
	reason: 'Enter the code',
	screenId: 's2',
	lastNote: null,
	inexact: false,
	deadline: '2026-12-10T12:10:00.000Z',
	error: null,
	refused: 0,
	...extra,
});

async function setup(t: TestContext, options: { now?: () => number } = {}) {
	const runDir = await mkdtemp(path.join(tmpdir(), 'hand-desk-'));

	t.after(() => rm(runDir, { recursive: true, force: true }));

	const waits: (RunWait | null)[] = [];
	const asked: RunWait[] = [];
	const desk = createHandDesk({
		onWait: (wait) => waits.push(wait),
		onAsked: (wait) => asked.push(wait),
		pollMs: 5,
		...options,
	});

	return { runDir, waits, asked, desk };
}

const until = async (check: () => boolean) => {
	for (let tries = 0; !check(); tries += 1) {
		assert.ok(tries < 400, 'timed out');
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a wait in the watched folder is reported once, with the flow and the screen's name", async (t) => {
	const { runDir, waits, desk } = await setup(t);
	const stop = desk.watch(runDir, flow);

	t.after(stop);
	await writeWait(runDir, waitOf('w1'));
	await until(() => waits.length > 0);
	await pause(30);
	assert.deepEqual(waits, [
		{
			kind: 'asked',
			flowId: 'f1',
			flowName: 'Checkout',
			screenName: 'Payment',
			reason: 'Enter the code',
			lastNote: null,
			deadline: '2026-12-10T12:10:00.000Z',
			inexact: false,
			error: null,
		},
	]);
});

test('a wait that changes (an error added) is reported again, and one that goes away as null', async (t) => {
	const { runDir, waits, desk } = await setup(t);

	t.after(desk.watch(runDir, flow));
	await writeWait(runDir, waitOf('w1'));
	await until(() => waits.length === 1);
	await writeWait(runDir, waitOf('w1', { error: 'Stop on a page of the test app, then click Done.' }));
	await until(() => waits.length === 2);
	assert.equal(waits[1]?.error, 'Stop on a page of the test app, then click Done.');
	await clearWait(runDir);
	await until(() => waits.length === 3);
	assert.equal(waits[2], null);
});

test('onAsked fires once per asked wait and never for a pause', async (t) => {
	const { runDir, waits, asked, desk } = await setup(t);

	t.after(desk.watch(runDir, flow));
	await writeWait(runDir, waitOf('w1'));
	await until(() => waits.length === 1);
	await writeWait(runDir, waitOf('w1', { error: 'x' }));
	await until(() => waits.length === 2);
	assert.equal(asked.length, 1);
	await writeWait(runDir, waitOf('w2', { kind: 'paused', reason: '', deadline: null }));
	await until(() => waits.length === 3);
	assert.equal(asked.length, 1);
	await writeWait(runDir, waitOf('w3'));
	await until(() => waits.length === 4);
	assert.deepEqual(
		asked.map((wait) => wait.reason),
		['Enter the code', 'Enter the code']
	);
});

test('answer writes the answer for the current wait', async (t) => {
	const { runDir, waits, desk } = await setup(t);

	t.after(desk.watch(runDir, flow));
	await writeWait(runDir, waitOf('w1'));
	await until(() => waits.length === 1);
	assert.equal(await desk.answer({ how: 'done', note: ' typed the code ' }), null);
	assert.deepEqual(await takeAnswer(runDir, 'w1'), { id: 'w1', how: 'done', note: ' typed the code ' });
});

test('answer refuses a bad note, a skip of a pause, a continue of an asked wait, and when nothing waits', async (t) => {
	const { runDir, waits, desk } = await setup(t);

	t.after(desk.watch(runDir, flow));
	assert.equal(await desk.answer({ how: 'done', note: '' }), 'Nothing is waiting.');
	await writeWait(runDir, waitOf('w1'));
	await until(() => waits.length === 1);
	assert.equal(
		await desk.answer({ how: 'done', note: 'see https://x.test' }),
		'Leave addresses out: describe what you did instead.'
	);
	assert.equal(await desk.answer({ how: 'done', note: 'a'.repeat(501) }), 'Use at most 500 characters.');
	assert.notEqual(await desk.answer({ how: 'continue', note: '' }), null);
	assert.equal(await takeAnswer(runDir, 'w1'), null, 'nothing was written');

	await writeWait(runDir, waitOf('w2', { kind: 'paused', reason: '', deadline: null }));
	await until(() => waits.length === 2);
	assert.notEqual(await desk.answer({ how: 'skip', note: '' }), null);
	assert.equal(await takeAnswer(runDir, 'w2'), null, 'nothing was written');

	// An answer twice, and an answer once the wait is gone.
	assert.equal(await desk.answer({ how: 'continue', note: '' }), null);
	assert.equal(await desk.answer({ how: 'continue', note: '' }), 'Nothing is waiting.');
	assert.deepEqual(await takeAnswer(runDir, 'w2'), { id: 'w2', how: 'continue', note: '' });
	await clearWait(runDir);
	assert.equal(await desk.answer({ how: 'continue', note: '' }), 'Nothing is waiting.');
	assert.equal(await takeAnswer(runDir, 'w2'), null, 'nothing was written');
});

test('pause while watching writes the request to the folder', async (t) => {
	const { runDir, desk } = await setup(t);

	t.after(desk.watch(runDir, flow));
	await desk.pause();
	assert.equal(await takePause(runDir), true);
});

test('pause with no folder holds the next gate, reports a between wait, and Continue lets it go', async (t) => {
	const { waits, desk } = await setup(t);
	const signal = new AbortController().signal;

	await desk.gate(signal);
	await desk.pause();

	let through = false;
	const gate = desk.gate(signal).then(() => (through = true));

	await pause(20);
	assert.equal(through, false);
	assert.equal(waits.length, 1);
	assert.equal(waits[0]?.kind, 'between');
	assert.equal(waits[0]?.reason, 'Paused between screens.');
	assert.equal(await desk.answer({ how: 'skip', note: '' }), "Skip isn't possible here.");
	assert.equal(await desk.answer({ how: 'continue', note: '' }), null);
	await gate;
	assert.equal(waits.at(-1), null);
	assert.equal(await desk.answer({ how: 'continue', note: '' }), 'Nothing is waiting.');
	await desk.gate(signal);
});

test('a held gate lets go on abort', async (t) => {
	const { waits, desk } = await setup(t);
	const controller = new AbortController();

	await desk.pause();

	const gate = desk.gate(controller.signal);

	controller.abort();
	await gate;
	assert.equal(waits.at(-1), null);
});

test('waitedMs adds up the waits of the watched run and starts at 0 for the next', async (t) => {
	let clock = 1000;
	const { runDir, waits, desk } = await setup(t, { now: () => clock });
	const stop = desk.watch(runDir, flow);

	assert.equal(desk.waitedMs(), 0);
	await writeWait(runDir, waitOf('w1'));
	await until(() => waits.length === 1);
	clock += 4000;
	assert.equal(desk.waitedMs(), 4000);
	await clearWait(runDir);
	await until(() => waits.length === 2);
	clock += 9000;
	assert.equal(desk.waitedMs(), 4000);
	await writeWait(runDir, waitOf('w2'));
	await until(() => waits.length === 3);
	clock += 1000;
	assert.equal(desk.waitedMs(), 5000);
	stop();
	assert.equal(desk.waitedMs(), 5000);

	const next = desk.watch(runDir, flow);

	t.after(next);
	assert.equal(desk.waitedMs(), 0);
});

test('after the watch is stopped nothing more is reported', async (t) => {
	const { runDir, waits, desk } = await setup(t);
	const stop = desk.watch(runDir, flow);

	await writeWait(runDir, waitOf('w1'));
	await until(() => waits.length === 1);
	stop();

	const seen = waits.length;

	await writeWait(runDir, waitOf('w2'));
	await pause(40);
	assert.equal(waits.length, seen);
});

test('an answer that could not be written can be given again', async (t) => {
	const { runDir, waits, desk } = await setup(t);

	t.after(desk.watch(runDir, flow));
	await writeWait(runDir, waitOf('w1'));
	await until(() => waits.length === 1);
	// A folder where the answer file goes makes the write fail.
	await mkdir(path.join(runDir, 'answer.json'));
	await assert.rejects(desk.answer({ how: 'done', note: 'x' }));
	await rm(path.join(runDir, 'answer.json'), { recursive: true });
	assert.equal(await desk.answer({ how: 'done', note: 'x' }), null);
	assert.deepEqual(await takeAnswer(runDir, 'w1'), { id: 'w1', how: 'done', note: 'x' });
});

test('after a refused Done keeps the same wait with an error, Done and Skip are taken again', async (t) => {
	const { runDir, waits, desk } = await setup(t);

	t.after(desk.watch(runDir, flow));
	await writeWait(runDir, waitOf('w1'));
	await until(() => waits.length === 1);
	assert.equal(await desk.answer({ how: 'done', note: 'first' }), null);
	assert.equal(await desk.answer({ how: 'done', note: 'again' }), 'Nothing is waiting.');
	assert.deepEqual(await takeAnswer(runDir, 'w1'), { id: 'w1', how: 'done', note: 'first' });
	// The tool refused the Done: same id, with the error.
	await writeWait(runDir, waitOf('w1', { error: 'Stop on a page of the test app, then click Done.' }));
	await until(() => waits.length === 2);
	assert.equal(await desk.answer({ how: 'done', note: 'second' }), null);
	assert.deepEqual(await takeAnswer(runDir, 'w1'), { id: 'w1', how: 'done', note: 'second' });
	await writeWait(runDir, waitOf('w1', { error: 'Still not on the test app.' }));
	await until(() => waits.length === 3);
	assert.equal(await desk.answer({ how: 'skip', note: '' }), null);
	assert.deepEqual(await takeAnswer(runDir, 'w1'), { id: 'w1', how: 'skip', note: '' });
});

test('after two refusals with the same sentence, Done is taken again each time', async (t) => {
	const { runDir, waits, desk } = await setup(t);
	const error = 'Stop on a page of the test app, then click Done.';

	t.after(desk.watch(runDir, flow));
	await writeWait(runDir, waitOf('w1'));
	await until(() => waits.length === 1);
	assert.equal(await desk.answer({ how: 'done', note: 'first' }), null);
	assert.deepEqual(await takeAnswer(runDir, 'w1'), { id: 'w1', how: 'done', note: 'first' });
	await writeWait(runDir, waitOf('w1', { error, refused: 1 }));
	await until(() => waits.length === 2);
	assert.equal(await desk.answer({ how: 'done', note: 'second' }), null);
	assert.deepEqual(await takeAnswer(runDir, 'w1'), { id: 'w1', how: 'done', note: 'second' });
	await writeWait(runDir, waitOf('w1', { error, refused: 2 }));
	await until(() => waits.length === 3);
	assert.equal(await desk.answer({ how: 'done', note: 'third' }), null);
	assert.deepEqual(await takeAnswer(runDir, 'w1'), { id: 'w1', how: 'done', note: 'third' });
	// The count is not shown in the window.
	assert.ok(waits.every((wait) => wait === null || !('refused' in wait)));
});

test('a pause a stopped watch never took is held for the next gate', async (t) => {
	const { waits, desk } = await setup(t);
	const runDir = await mkdtemp(path.join(tmpdir(), 'hand-desk-'));

	t.after(() => rm(runDir, { recursive: true, force: true }));

	const stop = desk.watch(runDir, flow);

	await desk.pause();
	stop();

	let through = false;
	const gate = desk.gate(new AbortController().signal).then(() => (through = true));

	await pause(20);
	assert.equal(through, false);
	assert.equal(waits.at(-1)?.kind, 'between');
	assert.equal(await desk.answer({ how: 'continue', note: '' }), null);
	await gate;
});

test('a pause the run took is not held again when its watch stops', async (t) => {
	const { runDir, waits, desk } = await setup(t);
	const stop = desk.watch(runDir, flow);

	await desk.pause();
	await writeWait(runDir, waitOf('w1', { kind: 'paused', reason: '', deadline: null }));
	await until(() => waits.length === 1);
	stop();
	await desk.gate(new AbortController().signal);
});

test('a pause asked while no run is watched is written into the next run folder', async (t) => {
	const { runDir, desk } = await setup(t);

	await desk.pause();
	t.after(desk.watch(runDir, flow));

	let taken = false;

	await until(() => {
		void takePause(runDir).then((was) => (taken ||= was));

		return taken;
	});
	// The request moved into the run: the next gate does not hold as well.
	await desk.gate(new AbortController().signal);
});

test('asked tells whether an asked wait appeared in the run watched last, and not for a pause', async (t) => {
	const { runDir, waits, desk } = await setup(t);

	assert.equal(desk.asked(), false);

	const stop = desk.watch(runDir, flow);

	await writeWait(runDir, waitOf('w1', { kind: 'paused', reason: '', deadline: null }));
	await until(() => waits.length === 1);
	assert.equal(desk.asked(), false);
	await writeWait(runDir, waitOf('w2'));
	await until(() => waits.length === 2);
	stop();
	assert.equal(desk.asked(), true);

	t.after(desk.watch(runDir, flow));
	assert.equal(desk.asked(), false, 'the next run starts clean');
});
