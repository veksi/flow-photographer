import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from './run.js';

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
