import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hookPath, placeArgs, placePrompt, shellQuote } from './figma-place-claude.ts';
import { fallbackPrefix, figmaPlaceTools } from './figma-tools.ts';

const prefixes = [fallbackPrefix, 'mcp__plugin_figma_figma__'];
const tools = prefixes.flatMap((prefix) => figmaPlaceTools.map((tool) => prefix + tool));
const argsFor = (options: Partial<Parameters<typeof placeArgs>[0]> = {}) =>
	placeArgs({
		prompt: 'p',
		runDir: '/tmp/run x',
		execPath: '/usr/bin/node',
		tools,
		prefixes,
		allowRules: [],
		model: 'haiku',
		...options,
	});
const valueAfter = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
const settingsOf = (args: string[]) => JSON.parse(valueAfter(args, '--settings'));

test('placeArgs: only the three tools, no built-ins, user sources, the hook from the app folder', () => {
	const args = argsFor();
	const settings = settingsOf(args);
	const command = `ELECTRON_RUN_AS_NODE=1 '/usr/bin/node' ${shellQuote(hookPath)} '/tmp/run x'`;

	assert.deepEqual(args.slice(0, 2), ['-p', 'p']);
	assert.equal(valueAfter(args, '--model'), 'haiku');
	assert.equal(valueAfter(args, '--effort'), 'low');
	assert.equal(valueAfter(args, '--tools'), '');
	assert.equal(valueAfter(args, '--allowedTools'), tools.join(','));
	assert.equal(valueAfter(args, '--permission-mode'), 'dontAsk');
	assert.equal(valueAfter(args, '--setting-sources'), 'user');
	assert.ok(args.includes('--no-session-persistence'));
	assert.deepEqual(settings.hooks.PreToolUse, [{ matcher: '*', hooks: [{ type: 'command', command }] }]);
	assert.equal(settings.disableAllHooks, false);
	assert.match(hookPath, /\/src\/main\/figma-hook-entry\.ts$/);
});

test('placeArgs: the result of use_figma is recorded by a PostToolUse hook on its names only', () => {
	const settings = settingsOf(argsFor());
	const command = settings.hooks.PreToolUse[0].hooks[0].command;

	assert.deepEqual(settings.hooks.PostToolUse, [
		{
			matcher: 'mcp__claude_ai_Figma__use_figma|mcp__plugin_figma_figma__use_figma',
			hooks: [{ type: 'command', command }],
		},
	]);
});

test('placeArgs: no allowed tool is denied, every other Figma tool of the connector is, and none twice', () => {
	const deny: string[] = settingsOf(argsFor({ allowRules: ['mcp__claude_ai_Figma__use_figma'] })).permissions.deny;

	for (const tool of tools) assert.ok(!deny.includes(tool), tool);
	assert.ok(deny.includes(`${fallbackPrefix}get_screenshot`));
	assert.ok(deny.includes(`${fallbackPrefix}get_metadata`));
	assert.equal(new Set(deny).size, deny.length);
});

test('placeArgs: a designer rule for another server is denied whole', () => {
	const deny: string[] = settingsOf(argsFor({ allowRules: ['mcp__other__*'] })).permissions.deny;

	assert.ok(deny.includes('mcp__other'));
});

test('shellQuote: a single quote in a path stays inside the word', () => {
	assert.equal(shellQuote("a'b"), `'a'\\''b'`);
	assert.equal(shellQuote('/tmp/run x'), "'/tmp/run x'");
});

test('placePrompt: holds the file key, batch names and counts, never screen or flow names', () => {
	const prompt = placePrompt({
		fileKey: 'AbC123',
		batches: [
			{ name: 'flow-photographer batch 1', count: 4 },
			{ name: 'flow-photographer batch 2', count: 1 },
		],
	});

	for (const part of [
		'create_session',
		'use_figma',
		'upload_assets',
		'AbC123',
		'flow-photographer batch 1',
		'flow-photographer batch 2',
		'nodeIds',
		'done',
	]) {
		assert.ok(prompt.includes(part), part);
	}
	assert.match(prompt, /code set to exactly "flow-photographer batch 1"[^\n]*count 4,/);
	assert.match(prompt, /code set to exactly "flow-photographer batch 2"[^\n]*count 1,/);
	assert.doesNotMatch(prompt, /Home|Onboarding/);
});

test("placeArgs: the hook runs on the app's own runtime, with every part single-quoted", () => {
	const command = settingsOf(argsFor({ execPath: "/Apps/Flow Photographer's/Electron", runDir: "/tmp/it's here" }))
		.hooks.PreToolUse[0].hooks[0].command;

	assert.equal(
		command,
		`ELECTRON_RUN_AS_NODE=1 '/Apps/Flow Photographer'\\''s/Electron' ${shellQuote(hookPath)} '/tmp/it'\\''s here'`
	);
});
