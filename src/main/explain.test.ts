import assert from 'node:assert/strict';
import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { RunClaude } from './claude.ts';
import { explainChanges, explainFailed, maxExplained, notExplained } from './explain.ts';
import type { ExplainItem } from './explain.ts';
import type { RunResult } from './run.ts';
import { testPng } from './testing/png.ts';

const denyFolders = ['/Users/someone/Library/Application Support/Flow Photographer', '/Users/someone/work/shop'];

/** A changed screen whose images differ by a square at `n` (so each item's bytes are its own), with those images. */
function item(n: number, options: Partial<ExplainItem> = {}): ExplainItem & { before: Buffer; after: Buffer } {
	const before = testPng(40, 40, { block: { x: n % 30, y: 0, size: 2 } });
	const after = testPng(40, 40, { block: { x: n % 30, y: 10, size: 2 } });

	return {
		ref: { flowId: `flow-${n}`, screenId: `screen-${n}` },
		variant: 'default',
		flowName: `Checkout ${n}`,
		screenName: `Summary ${n}`,
		changedShare: 0.1,
		sizeChanged: false,
		images: async () => ({ before, after }),
		before,
		after,
		...options,
	};
}

interface Call {
	args: string[];
	cwd: string;
	files: Record<string, Buffer>;
}

/** A `claude` that records what it was given and what its folder held, then answers `result` (or throws it). */
function fakeRun(result: RunResult | Error) {
	const calls: Call[] = [];
	const run: RunClaude = async (args, { cwd }) => {
		const files: Record<string, Buffer> = {};

		for (const name of await readdir(cwd)) files[name] = await readFile(path.join(cwd, name));
		calls.push({ args, cwd, files });
		if (result instanceof Error) throw result;

		return result;
	};

	return { calls, run };
}

const answer = (structured: unknown, extra: object = {}): RunResult => ({
	ok: true,
	code: 0,
	stderr: '',
	stdout: JSON.stringify({ type: 'result', is_error: false, structured_output: structured, ...extra }),
});

async function tmpRootOf(t: TestContext): Promise<string> {
	const root = await mkdtemp(path.join(tmpdir(), 'explain-test-'));

	t.after(() => rm(root, { recursive: true, force: true }));

	return root;
}

const gone = (folder: string) =>
	access(folder).then(
		() => false,
		() => true
	);

const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

test('Claude gets only a temp folder with the before and after images', async (t) => {
	const tmpRoot = await tmpRootOf(t);
	const first = item(1, { changedShare: 0.5 });
	const second = item(2, { changedShare: 0.2 });

	for (const result of [answer({ screens: [] }), new Error('claude crashed')]) {
		const fake = fakeRun(result);
		const explained = await explainChanges({
			items: [second, first],
			denyFolders,
			model: 'haiku',
			runClaude: fake.run,
			signal: new AbortController().signal,
			tmpRoot,
		});
		const call = fake.calls[0];

		assert.equal(fake.calls.length, 1);
		assert.ok(call?.cwd.startsWith(path.join(tmpRoot, 'flow-explain-')), call?.cwd);
		assert.deepEqual(Object.keys(call.files).sort(), ['1-after.png', '1-before.png', '2-after.png', '2-before.png']);
		assert.deepEqual(call.files['1-before.png'], first.before);
		assert.deepEqual(call.files['1-after.png'], first.after);
		assert.deepEqual(call.files['2-before.png'], second.before);
		assert.deepEqual(call.files['2-after.png'], second.after);
		assert.ok(await gone(call.cwd), 'the folder is removed afterwards');
		if (result instanceof Error) assert.deepEqual(explained, { ok: false, message: explainFailed });
	}
	assert.deepEqual(await readdir(tmpRoot), [], 'nothing is left behind');
});

test('the arguments stay read-only and name no folder in the prompt', async (t) => {
	const tmpRoot = await tmpRootOf(t);
	const fake = fakeRun(answer({ screens: [] }));

	await explainChanges({
		items: [item(1), item(2)],
		denyFolders,
		model: 'haiku',
		runClaude: fake.run,
		signal: new AbortController().signal,
		tmpRoot,
	});

	const { args, cwd } = fake.calls[0] as Call;
	const prompt = String(after(args, '-p'));
	const deny: string[] = JSON.parse(String(after(args, '--settings'))).permissions.deny;
	const schema = JSON.parse(String(after(args, '--json-schema')));

	assert.equal(after(args, '--tools'), 'Read,Grep,Glob');
	assert.equal(after(args, '--setting-sources'), 'user');
	assert.equal(after(args, '--permission-mode'), 'dontAsk');
	assert.ok(args.includes('--no-session-persistence'));
	assert.ok(args.includes('--strict-mcp-config'));
	assert.ok(!args.includes('--mcp-config'));
	for (const folder of denyFolders) assert.ok(deny.includes(`Read(/${folder}/**)`), folder);
	assert.ok(deny.includes('Read(**/.env)'));
	assert.deepEqual(schema.required, ['screens']);
	assert.deepEqual(schema.properties.screens.items.required, ['n', 'line']);

	for (const name of ['Checkout 1', 'Summary 1', 'Checkout 2', 'Summary 2', '1-before.png', '1-after.png']) {
		assert.ok(prompt.includes(name), name);
	}
	for (const folder of [...denyFolders, tmpRoot, cwd, tmpdir()]) assert.ok(!prompt.includes(folder), folder);
	assert.ok(!prompt.includes('/Users/'));
});

test('at most 20, the most changed first', async (t) => {
	const tmpRoot = await tmpRootOf(t);
	const shares = Array.from({ length: 22 }, (_, index) => item(index + 1, { changedShare: (index + 1) / 100 }));
	const resized = item(99, { changedShare: 0.05, sizeChanged: true });
	const fake = fakeRun(answer({ screens: [{ n: 1, line: 'The page got taller.' }] }));
	const explained = await explainChanges({
		items: [...shares, resized],
		denyFolders,
		model: 'haiku',
		runClaude: fake.run,
		signal: new AbortController().signal,
		tmpRoot,
	});
	const { files } = fake.calls[0] as Call;

	assert.equal(maxExplained, 20);
	assert.equal(Object.keys(files).length, 40);
	assert.deepEqual(files['1-before.png'], resized.before);
	assert.deepEqual(files['2-before.png'], shares[21]?.before, 'then the 0.22 one');
	assert.deepEqual(files['20-before.png'], shares[3]?.before, 'the 0.04 one is the last explained');
	assert.equal(files['21-before.png'], undefined);
	assert.deepEqual(explained, {
		ok: true,
		lines: [
			{ ref: resized.ref, variant: 'default', explanation: 'The page got taller.' },
			...[shares[2], shares[1], shares[0]].map((least) => ({
				ref: least?.ref,
				variant: 'default',
				explanation: notExplained,
			})),
		],
	});
});

test('images are read only for the screens Claude is asked about', async (t) => {
	const tmpRoot = await tmpRootOf(t);
	const read: number[] = [];
	const reading = (n: number, unreadable = false) => {
		const made = item(n, { changedShare: n / 100 });

		return {
			...made,
			images: async () => {
				read.push(n);

				return unreadable ? null : { before: made.before, after: made.after };
			},
		};
	};
	// 30 is the most changed but can't be read, so 29 down to 10 are asked about.
	const items = [...Array.from({ length: 29 }, (_, index) => reading(index + 1)), reading(30, true)];
	const fake = fakeRun(answer({ screens: [{ n: 1, line: 'A row is new.' }] }));
	const explained = await explainChanges({
		items,
		denyFolders,
		model: 'haiku',
		runClaude: fake.run,
		signal: new AbortController().signal,
		tmpRoot,
	});

	assert.deepEqual(read, [30, ...Array.from({ length: 20 }, (_, index) => 29 - index)]);
	assert.equal(Object.keys(fake.calls[0]?.files ?? {}).length, 40);
	assert.deepEqual(fake.calls[0]?.files['20-before.png'], items[9]?.before, 'the 0.10 one is the last explained');
	assert.ok(explained.ok);
	assert.deepEqual(explained.lines[0], { ref: items[28]?.ref, variant: 'default', explanation: 'A row is new.' });
	assert.deepEqual(
		explained.lines.slice(1).map(({ ref, explanation }) => [ref.flowId, explanation]),
		Array.from({ length: 9 }, (_, index) => [`flow-${9 - index}`, notExplained]),
		'the rest are not explained, and the unreadable one gets no line'
	);
});

test('an unknown share counts as most changed', async (t) => {
	const tmpRoot = await tmpRootOf(t);
	const unknown = item(1, { changedShare: null });
	const fake = fakeRun(answer({ screens: [] }));

	await explainChanges({
		items: [item(2, { changedShare: 0.9 }), unknown],
		denyFolders,
		model: 'haiku',
		runClaude: fake.run,
		signal: new AbortController().signal,
		tmpRoot,
	});
	assert.deepEqual(fake.calls[0]?.files['1-before.png'], unknown.before);
});

test('the answer becomes one line per screen', async (t) => {
	const tmpRoot = await tmpRootOf(t);
	const first = item(1, { changedShare: 0.5 });
	const second = item(2, { changedShare: 0.2 });
	const third = item(3, { changedShare: 0.1 });
	const fake = fakeRun(
		answer({
			screens: [
				{ n: 1, line: '  The total moved below the table. ' },
				{ n: 9, line: 'x' },
				{ n: 3, line: 'y'.repeat(300) },
				{ n: 2, line: '   ' },
			],
		})
	);
	const explained = await explainChanges({
		items: [first, second, third],
		denyFolders,
		model: 'haiku',
		runClaude: fake.run,
		signal: new AbortController().signal,
		tmpRoot,
	});

	assert.deepEqual(explained, {
		ok: true,
		lines: [
			{ ref: first.ref, variant: 'default', explanation: 'The total moved below the table.' },
			{ ref: third.ref, variant: 'default', explanation: 'y'.repeat(200) },
		],
	});
});

test('a failure says so and sets nothing', async (t) => {
	const tmpRoot = await tmpRootOf(t);
	const failures: RunResult[] = [
		{ ok: false, code: 1, stdout: '', stderr: 'boom' },
		{ ok: true, code: 0, stdout: '{ not json', stderr: '' },
		answer({ screens: [{ n: 1, line: 'x' }] }, { is_error: true, result: 'Out of credit' }),
		answer(null),
		// It parses, but holds no line the app can use.
		answer({ screens: [] }),
		answer({ screens: [{ n: 9, line: 'x' }] }),
		answer({ screens: [{ n: 1, line: '   ' }] }),
	];

	for (const result of failures) {
		const fake = fakeRun(result);
		const explained = await explainChanges({
			items: [item(1)],
			denyFolders,
			model: 'haiku',
			runClaude: fake.run,
			signal: new AbortController().signal,
			tmpRoot,
		});

		assert.deepEqual(explained, { ok: false, message: explainFailed }, result.stdout);
	}
	assert.equal(explainFailed, "Couldn't explain the changes.");
});

test('Claude gets the timeout and the signal', async (t) => {
	const tmpRoot = await tmpRootOf(t);
	const signal = new AbortController().signal;
	const seen: { signal: AbortSignal; timeoutMs?: number }[] = [];

	await explainChanges({
		items: [item(1)],
		denyFolders,
		model: 'haiku',
		runClaude: async (_args, options) => {
			seen.push(options);

			return answer({ screens: [] });
		},
		signal,
		tmpRoot,
	});
	assert.equal(seen[0]?.signal, signal);
	assert.equal(seen[0]?.timeoutMs, 5 * 60_000);
});

test('the explain run streams and names its model, with low effort', async (t) => {
	const tmpRoot = await tmpRootOf(t);
	const fake = fakeRun(answer({ screens: [] }));

	await explainChanges({
		items: [item(1)],
		denyFolders,
		model: 'sonnet',
		runClaude: fake.run,
		signal: new AbortController().signal,
		tmpRoot,
	});

	const { args } = fake.calls[0] as Call;

	assert.equal(after(args, '--output-format'), 'stream-json');
	assert.ok(args.includes('--verbose'));
	assert.ok(args.includes('--model'));
	assert.equal(after(args, '--model'), 'sonnet');
	assert.equal(after(args, '--effort'), 'low');
});
