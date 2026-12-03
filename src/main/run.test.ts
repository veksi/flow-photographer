import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run, runStreaming } from './run.ts';

test('run closes stdin, so a command that reads it does not wait', async () => {
	const result = await run('cat', [], { timeoutMs: 5000 });

	assert.equal(result.ok, true);
	assert.equal(result.stdout, '');
});

test('run stops a command when its signal aborts', async () => {
	const controller = new AbortController();
	const started = Date.now();
	const running = run('sleep', ['10'], { signal: controller.signal });

	setTimeout(() => controller.abort(), 100);

	const result = await running;

	assert.equal(result.ok, false);
	assert.ok(Date.now() - started < 3000);
});

const node = process.execPath;
const noLine = { onLine: () => {}, keep: () => false };

/** A node script that writes each chunk on its own, a moment apart, so they arrive as separate chunks. */
function writesChunks(chunks: string[]): string[] {
	const script = `
		const chunks = ${JSON.stringify(chunks)};
		const next = () => {
			const chunk = chunks.shift();
			if (chunk === undefined) return;
			process.stdout.write(chunk, () => setTimeout(next, 40));
		};
		next();
	`;

	return ['-e', script];
}

test('runStreaming delivers every line in order, including a last line without a newline', async () => {
	const lines: string[] = [];
	const result = await runStreaming(node, writesChunks(['a\nb', '\n', 'c']), {
		timeoutMs: 10_000,
		onLine: (line) => lines.push(line),
		keep: () => false,
	});

	assert.equal(result.ok, true);
	assert.deepEqual(lines, ['a', 'b', 'c']);
});

test('runStreaming returns only the last kept line as stdout', async () => {
	const result = await runStreaming(node, writesChunks(['x1\nkeep1\nx2\n', 'keep2\nx3\n']), {
		timeoutMs: 10_000,
		onLine: () => {},
		keep: (line) => line.startsWith('keep'),
	});

	assert.equal(result.ok, true);
	assert.equal(result.code, 0);
	assert.equal(result.stdout, 'keep2');
});

test('runStreaming keeps no line when none is kept', async () => {
	const result = await runStreaming(node, writesChunks(['x1\nx2\n']), { timeoutMs: 10_000, ...noLine });

	assert.equal(result.ok, true);
	assert.equal(result.stdout, '');
});

test('runStreaming behaves like run on timeout, signal and a missing command', async () => {
	const waits = ['-e', 'setTimeout(() => {}, 10_000)'];

	const timedOut = await runStreaming(node, waits, { timeoutMs: 150, ...noLine });

	assert.equal(timedOut.ok, false);
	assert.equal(timedOut.code, null);

	const controller = new AbortController();
	const started = Date.now();
	const running = runStreaming(node, waits, { signal: controller.signal, ...noLine });

	setTimeout(() => controller.abort(), 150);

	const aborted = await running;

	assert.equal(aborted.ok, false);
	assert.equal(aborted.code, null);
	assert.ok(Date.now() - started < 3000);

	const missing = await runStreaming('flow-photographer-no-such-command', [], noLine);

	assert.equal(missing.ok, false);
	assert.equal(missing.code, null);
});

test('runStreaming reports a failing command with its code and the end of what it said', async () => {
	const script = `process.stderr.write('e'.repeat(100_000) + ' the end'); process.exitCode = 3;`;
	const result = await runStreaming(node, ['-e', script], { timeoutMs: 10_000, ...noLine });

	assert.equal(result.ok, false);
	assert.equal(result.code, 3);
	assert.equal(result.stderr.length, 64 * 1024);
	assert.ok(result.stderr.endsWith(' the end'));
});

test('runStreaming does not hold every line', async () => {
	// 200 000 lines of 100 characters: twice what `run` would buffer before it gave up.
	const script = `
		const chunk = ('x'.repeat(100) + '\\n').repeat(1000);
		let sent = 0;
		const go = () => {
			while (sent < 200) {
				sent += 1;
				if (!process.stdout.write(chunk)) return process.stdout.once('drain', go);
			}
		};
		go();
	`;
	let count = 0;
	const result = await runStreaming(node, ['-e', script], {
		timeoutMs: 60_000,
		onLine: () => {
			count += 1;
		},
		keep: () => false,
	});

	assert.equal(result.ok, true);
	assert.equal(result.stdout, '');
	assert.equal(count, 200_000);
});
