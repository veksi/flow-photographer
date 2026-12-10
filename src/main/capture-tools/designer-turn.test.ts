import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Page } from 'playwright-core';
import { handSentences } from '../../shared/by-hand.ts';
import { designerTurn } from './designer-turn.ts';
import type { TurnEnd } from './designer-turn.ts';
import type { Guard } from './guards.ts';
import { readWait, writeAnswer } from './wait-files.ts';
import type { AnswerFile, WaitFile } from './wait-files.ts';

const base = 'http://127.0.0.1:3000/';
const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function runFolder(t: TestContext): Promise<string> {
	const runDir = await mkdtemp(path.join(tmpdir(), 'designer-turn-test-'));

	t.after(() => rm(runDir, { recursive: true, force: true }));

	return runDir;
}

/** A page that records every call made on it, and the tabs of its context. */
function stubPage() {
	const calls: string[] = [];
	const state = {
		closed: false,
		url: `${base}offers`,
		tabs: [] as { closed: boolean; address: string; close: () => Promise<void> }[],
	};
	const tab = (address = 'about:blank') => {
		const other = {
			closed: false,
			address,
			url: () => other.address,
			close: async () => {
				calls.push('closeTab');
				other.closed = true;
			},
		};

		state.tabs.push(other);

		return other;
	};
	const page = {
		isClosed: () => {
			calls.push('isClosed');

			return state.closed;
		},
		bringToFront: async () => {
			calls.push('bringToFront');
		},
		url: () => {
			calls.push('url');

			return state.url;
		},
		goto: async (address: string) => {
			calls.push(`goto ${address}`);
			state.url = address;
		},
		context: () => {
			calls.push('context');

			return { pages: () => [page, ...state.tabs.filter((other) => !other.closed)] };
		},
	};

	return { page: page as unknown as Page, calls, state, tab };
}

/** A guard that records every `setOpen`, also into the list of calls of a page when one is given. */
function stubGuard(calls: string[] = []) {
	const opened: boolean[] = [];
	const guard = {
		setOpen: (open: boolean) => {
			opened.push(open);
			calls.push(`setOpen ${open}`);
		},
	};

	return { guard: guard as unknown as Guard, opened };
}

/** Waits until the wait file is there (and, when `check` is given, until it passes). */
async function waitFor(runDir: string, check: (wait: WaitFile) => boolean = () => true): Promise<WaitFile> {
	for (let attempt = 0; attempt < 400; attempt++) {
		const wait = await readWait(runDir);

		if (wait && check(wait)) return wait;

		await delay(5);
	}

	assert.fail('The wait did not show up');
}

async function answerWhenWaiting(runDir: string, answer: Omit<AnswerFile, 'id'>): Promise<WaitFile> {
	const wait = await waitFor(runDir);

	await writeAnswer(runDir, { id: wait.id, ...answer });

	return wait;
}

function turn(
	runDir: string,
	page: Page,
	guard: Guard,
	options: {
		kind?: 'asked' | 'paused';
		waitMs?: number | null;
		now?: () => number;
		seen?: (url: string) => void;
	} = {}
): Promise<TurnEnd> {
	return designerTurn({
		runDir,
		page,
		guard,
		base,
		kind: options.kind ?? 'asked',
		reason: 'Needs the code from the SMS',
		screenId: 'new-offer',
		lastNote: 'Typed the code.',
		inexact: false,
		waitMs: options.waitMs === undefined ? null : options.waitMs,
		pollMs: 5,
		...(options.now ? { now: options.now } : {}),
		...(options.seen ? { seen: options.seen } : {}),
	});
}

const waitIsGone = (runDir: string) => assert.rejects(stat(path.join(runDir, 'wait.json')), { code: 'ENOENT' });

test('Done on the test address ends the turn with the note', async (t) => {
	const runDir = await runFolder(t);
	const { page } = stubPage();
	const { guard, opened } = stubGuard();
	const ended = turn(runDir, page, guard);
	const wait = await answerWhenWaiting(runDir, { how: 'done', note: 'Typed the code.' });

	assert.deepEqual(await ended, { how: 'done', note: 'Typed the code.' });
	assert.deepEqual(opened, [true, false]);
	assert.equal(wait.kind, 'asked');
	assert.equal(wait.reason, 'Needs the code from the SMS');
	assert.equal(wait.screenId, 'new-offer');
	assert.equal(wait.lastNote, 'Typed the code.');
	assert.equal(wait.error, null);
	await waitIsGone(runDir);
});

test('Done on another host is refused and the turn goes on', async (t) => {
	const runDir = await runFolder(t);
	const { page, state } = stubPage();
	const { guard, opened } = stubGuard();
	let settled = false;
	const ended = turn(runDir, page, guard).finally(() => {
		settled = true;
	});

	state.url = 'https://login.example.org/code';

	const first = await answerWhenWaiting(runDir, { how: 'done', note: 'Too early.' });
	const refused = await waitFor(runDir, (wait) => wait.error !== null);

	assert.equal(refused.error, 'Stop on a page of the test app, then click Done.');
	assert.equal(refused.error, handSentences.offHost);
	assert.equal(refused.id, first.id);
	assert.equal(settled, false);
	assert.deepEqual(opened, [true]);

	state.url = `${base}dashboard`;
	await writeAnswer(runDir, { id: first.id, how: 'done', note: 'Back on the app.' });

	assert.deepEqual(await ended, { how: 'done', note: 'Back on the app.' });
	assert.deepEqual(opened, [true, false]);
	await waitIsGone(runDir);
});

test('two refusals in one turn write different waits: the count goes up', async (t) => {
	const runDir = await runFolder(t);
	const { page, state } = stubPage();
	const ended = turn(runDir, page, stubGuard().guard);

	state.url = 'https://login.example.org/code';

	const first = await answerWhenWaiting(runDir, { how: 'done', note: 'Too early.' });

	assert.equal(first.refused, 0);

	const once = await waitFor(runDir, (wait) => wait.refused === 1);

	await writeAnswer(runDir, { id: first.id, how: 'done', note: 'Still too early.' });

	const twice = await waitFor(runDir, (wait) => wait.refused === 2);

	assert.equal(once.error, handSentences.offHost);
	assert.equal(twice.error, handSentences.offHost);
	assert.equal(twice.id, first.id);
	assert.notDeepEqual(twice, once);

	state.url = `${base}dashboard`;
	await writeAnswer(runDir, { id: first.id, how: 'done', note: 'Back on the app.' });
	assert.deepEqual(await ended, { how: 'done', note: 'Back on the app.' });
});

test('Skip ends an asked turn, and is dropped in a paused one', async (t) => {
	const asked = await runFolder(t);
	const first = stubGuard();
	const askedEnd = turn(asked, stubPage().page, first.guard);

	await answerWhenWaiting(asked, { how: 'skip', note: '' });

	assert.deepEqual(await askedEnd, { how: 'skip', why: 'skipped' });
	assert.deepEqual(first.opened, [true, false]);

	const paused = await runFolder(t);
	const second = stubGuard();
	let settled = false;
	const pausedEnd = turn(paused, stubPage().page, second.guard, { kind: 'paused' }).finally(() => {
		settled = true;
	});
	const wait = await answerWhenWaiting(paused, { how: 'skip', note: '' });

	// The dropped answer is gone, and the turn still waits.
	for (let attempt = 0; attempt < 200 && (await stat(path.join(paused, 'answer.json')).catch(() => null)); attempt++) {
		await delay(5);
	}

	await delay(30);
	assert.equal(settled, false);
	assert.deepEqual(second.opened, [true]);

	await writeAnswer(paused, { id: wait.id, how: 'continue', note: '' });
	assert.deepEqual(await pausedEnd, { how: 'continue', note: '' });
});

test('Continue ends a paused turn, and is dropped in an asked one', async (t) => {
	const paused = await runFolder(t);
	const first = stubGuard();
	const pausedEnd = turn(paused, stubPage().page, first.guard, { kind: 'paused' });

	await answerWhenWaiting(paused, { how: 'continue', note: '' });

	assert.deepEqual(await pausedEnd, { how: 'continue', note: '' });
	assert.deepEqual(first.opened, [true, false]);

	const asked = await runFolder(t);
	const second = stubGuard();
	let settled = false;
	const askedEnd = turn(asked, stubPage().page, second.guard).finally(() => {
		settled = true;
	});
	const wait = await answerWhenWaiting(asked, { how: 'continue', note: '' });

	// The dropped answer is gone, and the turn still waits.
	for (let attempt = 0; attempt < 200 && (await stat(path.join(asked, 'answer.json')).catch(() => null)); attempt++) {
		await delay(5);
	}

	await delay(30);
	assert.equal(settled, false);

	await writeAnswer(asked, { id: wait.id, how: 'skip', note: '' });
	assert.deepEqual(await askedEnd, { how: 'skip', why: 'skipped' });
});

test('Done also ends a paused turn', async (t) => {
	const runDir = await runFolder(t);
	const ended = turn(runDir, stubPage().page, stubGuard().guard, { kind: 'paused' });

	await answerWhenWaiting(runDir, { how: 'done', note: 'Pressed the link.' });

	assert.deepEqual(await ended, { how: 'done', note: 'Pressed the link.' });
});

test('the deadline ends an asked turn as a timeout', async (t) => {
	const runDir = await runFolder(t);
	const { guard, opened } = stubGuard();
	let clock = 1_000;
	const ended = turn(runDir, stubPage().page, guard, { waitMs: 50, now: () => clock });
	const wait = await waitFor(runDir);

	assert.equal(wait.deadline, new Date(1_050).toISOString());

	clock = 1_049;
	await delay(30);
	assert.deepEqual(opened, [true]);

	clock = 1_050;

	assert.deepEqual(await ended, { how: 'skip', why: 'timeout' });
	assert.deepEqual(opened, [true, false]);
	await waitIsGone(runDir);
});

test('a paused turn has no deadline', async (t) => {
	const runDir = await runFolder(t);
	const ended = turn(runDir, stubPage().page, stubGuard().guard, { kind: 'paused', waitMs: null });
	const wait = await answerWhenWaiting(runDir, { how: 'continue', note: '' });

	await ended;

	assert.equal(wait.kind, 'paused');
	assert.equal(wait.reason, '');
	assert.equal(wait.deadline, null);
});

test('a closed page ends the turn as closed and the guard is not touched again', async (t) => {
	const runDir = await runFolder(t);
	const { page, state } = stubPage();
	const { guard, opened } = stubGuard();
	const ended = turn(runDir, page, guard);

	await waitFor(runDir);
	state.closed = true;

	assert.deepEqual(await ended, { how: 'skip', why: 'closed' });
	assert.deepEqual(opened, [true]);
	await waitIsGone(runDir);
});

test('an answer for an earlier wait is ignored', async (t) => {
	const runDir = await runFolder(t);
	let settled = false;

	await writeAnswer(runDir, { id: 'an-earlier-wait', how: 'done', note: 'Old.' });

	const ended = turn(runDir, stubPage().page, stubGuard().guard).finally(() => {
		settled = true;
	});
	const wait = await waitFor(runDir);

	for (let attempt = 0; attempt < 200 && (await stat(path.join(runDir, 'answer.json')).catch(() => null)); attempt++) {
		await delay(5);
	}

	await delay(30);
	assert.equal(settled, false);

	await writeAnswer(runDir, { id: wait.id, how: 'done', note: 'New.' });
	assert.deepEqual(await ended, { how: 'done', note: 'New.' });
});

test('an answer that arrives late does not answer the next wait', async (t) => {
	const runDir = await runFolder(t);
	let clock = 0;
	const first = turn(runDir, stubPage().page, stubGuard().guard, { waitMs: 10, now: () => clock });
	const firstWait = await waitFor(runDir);

	clock = 10;
	assert.deepEqual(await first, { how: 'skip', why: 'timeout' });

	// The designer clicked after the turn ended, twice.
	await writeAnswer(runDir, { id: firstWait.id, how: 'done', note: 'Late.' });

	let settled = false;
	const second = turn(runDir, stubPage().page, stubGuard().guard).finally(() => {
		settled = true;
	});
	const secondWait = await waitFor(runDir, (wait) => wait.id !== firstWait.id);

	await delay(30);
	await writeAnswer(runDir, { id: firstWait.id, how: 'done', note: 'Late again.' });
	await delay(30);
	assert.equal(settled, false);

	await writeAnswer(runDir, { id: secondWait.id, how: 'skip', note: '' });
	assert.deepEqual(await second, { how: 'skip', why: 'skipped' });
});

test('nothing is called on the page while the designer has it', async (t) => {
	const runDir = await runFolder(t);
	const { page, calls } = stubPage();
	const ended = turn(runDir, page, stubGuard().guard);

	await waitFor(runDir);
	await delay(40);
	calls.push('answer');
	await writeAnswer(runDir, { id: (await readWait(runDir))?.id ?? '', how: 'done', note: '' });
	await ended;

	const front = calls.indexOf('bringToFront');
	const answered = calls.indexOf('answer');

	assert.ok(front >= 0 && answered > front);
	assert.ok(calls.slice(front + 1, answered).length > 0);
	assert.ok(calls.slice(front + 1, answered).every((call) => call === 'isClosed'));
	// Before the page is brought forward, the app has not touched it either.
	assert.deepEqual(calls.slice(0, front), []);
});

test('other tabs are closed at Done', async (t) => {
	const runDir = await runFolder(t);
	const { page, state, tab } = stubPage();
	const one = tab();
	const two = tab();
	const ended = turn(runDir, page, stubGuard().guard);

	await answerWhenWaiting(runDir, { how: 'done', note: '' });
	await ended;

	assert.equal(one.closed, true);
	assert.equal(two.closed, true);
	assert.equal(state.closed, false);
});

test('a wait file never holds the address of the page', async (t) => {
	const runDir = await runFolder(t);
	const { page, state } = stubPage();

	state.url = 'https://login.example.org/code?token=secret-token';

	const ended = turn(runDir, page, stubGuard().guard);

	await answerWhenWaiting(runDir, { how: 'done', note: '' });
	await waitFor(runDir, (wait) => wait.error !== null);

	const text = await readFile(path.join(runDir, 'wait.json'), 'utf8');

	assert.doesNotMatch(text, /secret-token|login\.example\.org/);

	state.closed = true;
	await ended;
});

/** What the app does to the page after the designer's turn, up to and including the guard closing. */
const afterTurn = (calls: string[]) =>
	calls.slice(calls.indexOf('setOpen true') + 1).filter((call) => call === 'closeTab' || /^(goto|setOpen)/.test(call));

test('Skip with the page on another host leaves it on about:blank and closes the other tabs', async (t) => {
	const runDir = await runFolder(t);
	const { page, calls, state, tab } = stubPage();
	const one = tab();
	const two = tab();
	const ended = turn(runDir, page, stubGuard(calls).guard);

	state.url = 'https://login.example.org/code';
	await answerWhenWaiting(runDir, { how: 'skip', note: '' });

	assert.deepEqual(await ended, { how: 'skip', why: 'skipped' });
	assert.equal(state.url, 'about:blank');
	assert.equal(one.closed && two.closed, true);
	assert.deepEqual(afterTurn(calls), ['closeTab', 'closeTab', 'goto about:blank', 'setOpen false']);
});

test('the time limit does the same', async (t) => {
	const runDir = await runFolder(t);
	const { page, calls, state, tab } = stubPage();
	const other = tab();
	let clock = 0;
	const ended = turn(runDir, page, stubGuard(calls).guard, { waitMs: 50, now: () => clock });

	state.url = 'https://login.example.org/code';
	await waitFor(runDir);
	clock = 50;

	assert.deepEqual(await ended, { how: 'skip', why: 'timeout' });
	assert.equal(state.url, 'about:blank');
	assert.equal(other.closed, true);
	assert.deepEqual(afterTurn(calls), ['closeTab', 'goto about:blank', 'setOpen false']);
});

test('Continue with the page on another host leaves it on about:blank', async (t) => {
	const runDir = await runFolder(t);
	const { page, calls, state, tab } = stubPage();
	const other = tab();
	const ended = turn(runDir, page, stubGuard(calls).guard, { kind: 'paused' });

	state.url = 'https://login.example.org/code';
	await answerWhenWaiting(runDir, { how: 'continue', note: '' });

	assert.deepEqual(await ended, { how: 'continue', note: '' });
	assert.equal(state.url, 'about:blank');
	assert.equal(other.closed, true);
	assert.deepEqual(afterTurn(calls), ['closeTab', 'goto about:blank', 'setOpen false']);
});

test('Skip with the page on the test address leaves the page where it is', async (t) => {
	const runDir = await runFolder(t);
	const { page, calls, state, tab } = stubPage();
	const other = tab();
	const ended = turn(runDir, page, stubGuard(calls).guard);

	await answerWhenWaiting(runDir, { how: 'skip', note: '' });
	await ended;

	assert.equal(state.url, `${base}offers`);
	assert.equal(other.closed, true);
	assert.equal(
		calls.some((call) => call.startsWith('goto')),
		false
	);
	assert.equal(calls.at(-1), 'setOpen false');
});

test('a closed page is not sent anywhere and its tabs are left alone', async (t) => {
	const runDir = await runFolder(t);
	const { page, calls, state, tab } = stubPage();
	const other = tab();
	const ended = turn(runDir, page, stubGuard(calls).guard);

	await waitFor(runDir);
	state.closed = true;
	await ended;

	assert.equal(other.closed, false);
	assert.deepEqual(
		calls.filter((call) => call.startsWith('goto') || call === 'closeTab' || call === 'setOpen false'),
		[]
	);
});

test('Done with a step ended in another tab is refused, no tab is closed, and Done goes through once it is the only tab', async (t) => {
	const runDir = await runFolder(t);
	const { page, state, tab } = stubPage();
	const one = tab(`${base}entry/token-in-the-address`);
	const two = tab('https://mail.example.org/inbox');
	const seen: string[] = [];
	const ended = turn(runDir, page, stubGuard().guard, { seen: (url) => seen.push(url) });
	const first = await answerWhenWaiting(runDir, { how: 'done', note: 'Opened it in a new tab.' });
	const refused = await waitFor(runDir, (wait) => wait.error !== null);

	assert.equal(refused.error, handSentences.otherTab);
	assert.equal(
		refused.error,
		'Your step ended in another tab. Open that page in the first tab, close the other tabs, then click Done.'
	);
	assert.equal(refused.id, first.id);
	assert.equal(one.closed, false);
	assert.equal(two.closed, false);
	// The address of every tab is given to the caller, so the token in it is learned.
	assert.ok(seen.includes(`${base}entry/token-in-the-address`));

	// The designer closes that tab; the mail tab can stay until Done is accepted.
	one.closed = true;
	await writeAnswer(runDir, { id: first.id, how: 'done', note: 'Now in the first tab.' });

	assert.deepEqual(await ended, { how: 'done', note: 'Now in the first tab.' });
	assert.equal(two.closed, true);
	assert.equal(state.closed, false);
});

test('Skip closes the other tabs even when one is on the test address', async (t) => {
	const runDir = await runFolder(t);
	const { page, tab } = stubPage();
	const one = tab(`${base}dashboard`);
	const ended = turn(runDir, page, stubGuard().guard);

	await answerWhenWaiting(runDir, { how: 'skip', note: '' });

	assert.deepEqual(await ended, { how: 'skip', why: 'skipped' });
	assert.equal(one.closed, true);
});
