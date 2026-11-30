import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeFailure, deniedFiles, denyRules, readOnlyArgs } from './claude.ts';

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
	const args = readOnlyArgs({ prompt: 'Hello', schema: { type: 'object' }, denyFolders: ['/tmp/data'] });
	const after = (flag: string) => args[args.indexOf(flag) + 1];

	assert.deepEqual(args.slice(0, 2), ['-p', 'Hello']);
	assert.equal(after('--output-format'), 'json');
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
