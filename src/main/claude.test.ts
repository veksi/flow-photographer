import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	claudeFailure,
	claudeRunner,
	deniedFiles,
	denyRules,
	effortFor,
	isResultLine,
	readOnlyArgs,
} from './claude.ts';
import type { runStreaming } from './run.ts';

test('denyRules covers the secret files and each folder for Read, Grep and Glob', () => {
	const rules = denyRules(['/tmp/data']);

	for (const tool of ['Read', 'Grep', 'Glob']) {
		assert.ok(rules.includes(`${tool}(//tmp/data/**)`), tool);

		for (const pattern of deniedFiles) assert.ok(rules.includes(`${tool}(${pattern})`), `${tool} ${pattern}`);
	}
	assert.deepEqual(
		denyRules([]),
		denyRules([]).filter((rule) => !rule.includes('//'))
	);
});

test('denyRules takes a folder with a trailing slash the same way', () => {
	assert.deepEqual(denyRules(['/tmp/data/']), denyRules(['/tmp/data']));
});

test('readOnlyArgs keeps Claude read-only, on the designer settings only', () => {
	const args = readOnlyArgs({
		prompt: 'Hello',
		schema: { type: 'object' },
		denyFolders: ['/tmp/data'],
		model: 'sonnet',
		effort: 'medium',
	});
	const after = (flag: string) => args[args.indexOf(flag) + 1];

	assert.deepEqual(args.slice(0, 2), ['-p', 'Hello']);
	assert.equal(after('--output-format'), 'stream-json');
	assert.equal(after('--json-schema'), '{"type":"object"}');
	assert.equal(after('--tools'), 'Read,Grep,Glob');
	assert.equal(after('--permission-mode'), 'dontAsk');
	assert.equal(after('--setting-sources'), 'user');
	assert.ok(args.includes('--strict-mcp-config'));
	assert.ok(args.includes('--no-session-persistence'));
	assert.deepEqual(JSON.parse(String(after('--settings'))).permissions.deny, denyRules(['/tmp/data']));
});

test('claudeFailure gives the last line of what the command said', () => {
	assert.equal(
		claudeFailure({ ok: false, stdout: '', stderr: 'a\nlast line', code: 1 }, 'reach the screens'),
		"Claude couldn't reach the screens: last line"
	);
	assert.equal(
		claudeFailure({ ok: false, stdout: '', stderr: `\n${'x'.repeat(400)}\n`, code: 1 }, 'scan the repo'),
		`Claude couldn't scan the repo: ${'x'.repeat(300)}`
	);
	assert.equal(
		claudeFailure({ ok: false, stdout: '', stderr: '', code: null }, 'scan the repo'),
		"Claude couldn't scan the repo."
	);
});

/** A runner that plays the given stdout lines the way `runStreaming` does, and records how it was called. */
function fakeRunner(lines: string[]) {
	const calls: { command: string; args: string[]; timeoutMs: number | undefined }[] = [];
	const runner: typeof runStreaming = async (command, args, options) => {
		calls.push({ command, args, timeoutMs: options.timeoutMs });

		let kept = '';

		for (const line of lines) {
			options.onLine(line);

			if (options.keep(line)) kept = line;
		}

		return { ok: true, stdout: kept, stderr: '', code: 0 };
	};

	return Object.assign(runner, { calls });
}

const signal = new AbortController().signal;

test('runClaude returns the result line as stdout', async () => {
	const result = '{"type":"result","structured_output":{"screens":[]}}';
	const runner = fakeRunner(['{"type":"system"}', '{"type":"assistant","message":{}}', result, '']);
	const seen: string[] = [];
	const answer = await claudeRunner(runner)(['-p', 'Hello'], {
		cwd: '/tmp',
		signal,
		onLine: (line) => seen.push(line),
	});

	assert.equal(answer.stdout, result);
	assert.equal(seen.length, 4);
	assert.deepEqual(runner.calls, [{ command: 'claude', args: ['-p', 'Hello'], timeoutMs: 15 * 60_000 }]);
});

test('runClaude returns an empty stdout when the run has no result line', async () => {
	const runner = fakeRunner(['{"type":"system"}', 'not json', '{"type":"assistant","result":"result"}']);
	const answer = await claudeRunner(runner)(['-p', 'Hello'], { cwd: '/tmp', signal, timeoutMs: 1000 });

	assert.equal(answer.stdout, '');
	assert.equal(runner.calls[0]?.timeoutMs, 1000);
});

test('isResultLine knows the result line from the others', () => {
	assert.equal(isResultLine('{"type":"result","is_error":false}'), true);
	assert.equal(isResultLine('{"type":"assistant","message":{"content":"\\"type\\":\\"result\\""}}'), false);
	assert.equal(isResultLine('"result"'), false);
	assert.equal(isResultLine('null'), false);
	assert.equal(isResultLine('{"type":"result"'), false);
});

/** True when `values` appear in `args` in this order, one right after the other. */
const hasSequence = (args: string[], ...values: string[]) =>
	args.some((_, index) => values.every((value, offset) => args[index + offset] === value));

test('readOnlyArgs streams and names the model and effort', () => {
	const args = readOnlyArgs({
		prompt: 'Hello',
		schema: { type: 'object' },
		denyFolders: ['/tmp/data'],
		model: 'haiku',
		effort: 'low',
	});

	assert.ok(hasSequence(args, '--output-format', 'stream-json'));
	assert.ok(args.includes('--verbose'));
	assert.ok(hasSequence(args, '--model', 'haiku'));
	assert.ok(hasSequence(args, '--effort', 'low'));
	assert.ok(!hasSequence(args, '--output-format', 'json'));
	// Nothing of the read-only run is lost.
	assert.equal(args[args.indexOf('--setting-sources') + 1], 'user');
	assert.deepEqual(JSON.parse(String(args[args.indexOf('--settings') + 1])).permissions.deny, denyRules(['/tmp/data']));
});

test('effortFor gives low for explain and medium for the rest', () => {
	assert.equal(effortFor('explain'), 'low');

	for (const job of ['scan', 'capture', 'review'] as const) assert.equal(effortFor(job), 'medium');
});

test('effortFor: placing in Figma runs at low effort', () => {
	assert.equal(effortFor('figma'), 'low');
});
