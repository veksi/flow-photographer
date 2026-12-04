import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { decide, recordReturned } from './figma-hook.ts';
import { deniedMessage, hookPath, hookPlanFile } from './figma-place-claude.ts';
import type { HookPlan } from './figma-place-claude.ts';
import type { ScriptData } from './figma-script.ts';
import { batchName } from './figma-work.ts';

const prefix = 'mcp__claude_ai_Figma__';
const createSession = `${prefix}create_session`;
const useFigma = `${prefix}use_figma`;
const uploadAssets = `${prefix}upload_assets`;

const dataOf = (screenId: string): ScriptData => ({
	pageId: null,
	appSections: [],
	appSectionNames: [],
	flows: [
		{
			id: 'f1',
			name: 'Onboarding',
			sectionId: null,
			screens: [
				{
					id: screenId,
					row: 1,
					frames: ['default', 'dark'].map((variant) => ({
						variant,
						name: `01 Home · ${variant}`,
						width: 1440,
						height: 900,
						knownId: null,
						designId: null,
					})),
				},
			],
		},
	],
});
const plan: HookPlan = {
	fileKey: 'AbC',
	tools: {
		create_session: [createSession],
		use_figma: [useFigma],
		upload_assets: [uploadAssets],
	},
	batches: [
		{ name: batchName(1), code: 'const data = 1; // one', data: dataOf('s1') },
		{ name: batchName(2), code: 'const data = 2; // two', data: dataOf('s2') },
	],
};

/** What the script of a batch returns for its screen: a section and two frames. */
const resultOf = (screenId: string, ids: [string, string, string]) =>
	JSON.stringify({
		sections: [{ flowId: 'f1', nodeId: ids[0], how: 'made' }],
		frames: [
			{ flowId: 'f1', screenId, variant: 'default', nodeId: ids[1] },
			{ flowId: 'f1', screenId, variant: 'dark', nodeId: ids[2] },
		],
	});
const returnedOne = { code: plan.batches[0].code, text: resultOf('s1', ['1:1', '1:2', '1:3']) };
const upload = (over: Record<string, unknown> = {}) => ({
	tool_name: uploadAssets,
	tool_input: { sessionId: 'sess', fileKey: 'AbC', count: 2, nodeIds: ['1:2', '1:3'], ...over },
});
const denied = { decision: 'deny', reason: deniedMessage };

test('hook: a batch name is swapped for its script, the rest of the input kept', () => {
	const answer = decide(
		plan,
		{ tool_name: useFigma, tool_input: { fileKey: 'AbC', code: batchName(1), description: 'x' } },
		null
	);

	assert.deepEqual(answer, {
		decision: 'allow',
		updatedInput: { fileKey: 'AbC', code: plan.batches[0].code, description: 'x' },
	});
});

test('hook: use_figma with any other code is denied', () => {
	for (const code of ['figma.root.remove()', plan.batches[0].code, batchName(3), '', 7, undefined]) {
		assert.deepEqual(
			decide(plan, { tool_name: useFigma, tool_input: { fileKey: 'AbC', code, description: 'x' } }, null),
			denied,
			String(code)
		);
	}
});

test('hook: create_session with the plan file key is allowed unchanged', () => {
	const toolInput = { fileKey: 'AbC', description: 'place' };

	assert.deepEqual(decide(plan, { tool_name: createSession, tool_input: toolInput }, null), { decision: 'allow' });
});

test('hook: another file key is denied', () => {
	assert.deepEqual(
		decide(plan, { tool_name: createSession, tool_input: { fileKey: 'Other', description: 'x' } }, null),
		denied
	);
	assert.deepEqual(
		decide(plan, { tool_name: useFigma, tool_input: { fileKey: 'Other', code: batchName(1) } }, null),
		denied
	);
	assert.deepEqual(decide(plan, upload({ fileKey: 'Other' }), returnedOne), denied);
	assert.deepEqual(decide(plan, upload({ fileKey: undefined }), returnedOne), denied);
});

test('hook: upload_assets with exactly the returned ids is allowed', () => {
	assert.deepEqual(decide(plan, upload(), returnedOne), { decision: 'allow' });
});

test('hook: upload_assets finds the batch by the name Claude sent too', () => {
	assert.deepEqual(decide(plan, upload(), { ...returnedOne, code: batchName(1) }), { decision: 'allow' });
});

test('hook: upload_assets follows the script that ran last', () => {
	const two = { code: plan.batches[1].code, text: resultOf('s2', ['2:1', '2:2', '2:3']) };

	assert.deepEqual(decide(plan, upload({ nodeIds: ['2:2', '2:3'] }), two), { decision: 'allow' });
	assert.deepEqual(decide(plan, upload(), two), denied);
});

test('hook: upload_assets with other, fewer, more or reordered ids is denied', () => {
	assert.deepEqual(decide(plan, upload({ nodeIds: ['9:9', '1:3'] }), returnedOne), denied);
	assert.deepEqual(decide(plan, upload({ nodeIds: ['1:2'], count: 1 }), returnedOne), denied);
	assert.deepEqual(decide(plan, upload({ nodeIds: ['1:2', '1:3', '1:1'], count: 3 }), returnedOne), denied);
	assert.deepEqual(decide(plan, upload({ nodeIds: ['1:3', '1:2'] }), returnedOne), denied);
	assert.deepEqual(decide(plan, upload({ nodeIds: '1:2' }), returnedOne), denied);
	// The section's id is not a frame's.
	assert.deepEqual(decide(plan, upload({ nodeIds: ['1:1', '1:2', '1:3'], count: 3 }), returnedOne), denied);
});

test('hook: upload_assets with a wrong count is denied', () => {
	assert.deepEqual(decide(plan, upload({ count: 3 }), returnedOne), denied);
	assert.deepEqual(decide(plan, upload({ count: '2' }), returnedOne), denied);
	assert.deepEqual(decide(plan, upload({ count: undefined }), returnedOne), denied);
});

test('hook: upload_assets before any script result is denied', () => {
	assert.deepEqual(decide(plan, upload(), null), denied);
});

test('hook: upload_assets after a result that is not the batch result is denied', () => {
	for (const returned of [
		{ code: plan.batches[0].code, text: 'Error: boom' },
		{ code: plan.batches[0].code, text: 'Code executed with no return value.' },
		{ code: plan.batches[0].code, text: resultOf('s2', ['1:1', '1:2', '1:3']) },
		{ code: 'figma.root.remove()', text: returnedOne.text },
	]) {
		assert.deepEqual(decide(plan, upload(), returned), denied, returned.text);
	}
});

test('hook: any other tool is denied', () => {
	for (const name of [
		`${prefix}get_screenshot`,
		'Bash',
		'mcp__other__use_figma',
		'mcp__other__x__use_figma',
		`${prefix}use_figma_more`,
	]) {
		assert.deepEqual(
			decide(plan, { tool_name: name, tool_input: { fileKey: 'AbC', code: batchName(1) } }, returnedOne),
			denied,
			name
		);
	}
});

test('hook: a tool of another server named like an allowed one is denied by its full name', () => {
	const input = { fileKey: 'AbC', code: batchName(1) };

	assert.equal(decide(plan, { tool_name: 'mcp__other__x__use_figma', tool_input: input }, null).decision, 'deny');
	assert.equal(decide(plan, { tool_name: useFigma, tool_input: input }, null).decision, 'allow');
});

test('recordReturned: a use_figma call gives the code it ran and the text it returned', () => {
	const input = { tool_input: { code: 'the script' } };

	assert.deepEqual(recordReturned({ ...input, tool_response: [{ type: 'text', text: '{"a":1}' }] }), {
		code: 'the script',
		text: '{"a":1}',
	});
	assert.deepEqual(recordReturned({ ...input, tool_response: '{"a":1}' }), { code: 'the script', text: '{"a":1}' });
	assert.deepEqual(
		recordReturned({
			...input,
			tool_response: [{ type: 'text', text: 'one' }, { type: 'image' }, { type: 'text', text: 'two' }],
		}),
		{ code: 'the script', text: 'one\ntwo' }
	);
});

test('recordReturned: no code or no readable response gives nothing', () => {
	assert.equal(recordReturned({ tool_input: {}, tool_response: 'x' }), null);
	assert.equal(recordReturned({ tool_input: { code: 3 }, tool_response: 'x' }), null);
	assert.equal(recordReturned({ tool_input: { code: 'c' } }), null);
	assert.equal(recordReturned({ tool_input: { code: 'c' }, tool_response: { a: 1 } }), null);
	assert.equal(recordReturned({ tool_response: 'x' }), null);
});

const runHook = (runDir: string, stdin: unknown) => {
	const result = spawnSync(process.execPath, [hookPath, runDir], {
		input: typeof stdin === 'string' ? stdin : JSON.stringify(stdin),
		encoding: 'utf8',
		timeout: 30_000,
	});

	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};
const preOutput = (permissionDecision: string, extra: Record<string, unknown> = {}) => ({
	hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, ...extra },
});

test('hook script: answers from stdin, records the result, and denies when the plan is missing', async (t) => {
	const dir = await mkdtemp(path.join(tmpdir(), 'flow-hook-'));

	t.after(() => rm(dir, { recursive: true, force: true }));

	// No plan: deny, exit 0.
	const none = runHook(dir, {
		hook_event_name: 'PreToolUse',
		tool_name: createSession,
		tool_input: { fileKey: 'AbC' },
	});

	assert.equal(none.status, 0);
	assert.deepEqual(JSON.parse(none.stdout), preOutput('deny', { permissionDecisionReason: deniedMessage }));

	await writeFile(path.join(dir, hookPlanFile), JSON.stringify(plan));

	const swap = runHook(dir, {
		hook_event_name: 'PreToolUse',
		tool_name: useFigma,
		tool_input: { sessionId: 'sess', fileKey: 'AbC', description: 'x', code: batchName(1) },
	});

	assert.equal(swap.status, 0);
	assert.deepEqual(
		JSON.parse(swap.stdout),
		preOutput('allow', {
			updatedInput: { sessionId: 'sess', fileKey: 'AbC', description: 'x', code: plan.batches[0].code },
		})
	);

	// Before the script's result is recorded, the upload is denied.
	const early = runHook(dir, { hook_event_name: 'PreToolUse', ...upload() });

	assert.equal(JSON.parse(early.stdout).hookSpecificOutput.permissionDecision, 'deny');

	// PostToolUse records what the script ran and returned; the hook prints nothing that decides.
	const post = runHook(dir, {
		hook_event_name: 'PostToolUse',
		tool_name: useFigma,
		tool_input: { sessionId: 'sess', fileKey: 'AbC', description: 'x', code: plan.batches[0].code },
		tool_response: [{ type: 'text', text: returnedOne.text }],
	});

	assert.equal(post.status, 0);
	assert.deepEqual(JSON.parse(post.stdout || '{}'), {});
	assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'returned.json'), 'utf8')), returnedOne);

	const ok = runHook(dir, { hook_event_name: 'PreToolUse', ...upload() });

	assert.equal(ok.status, 0);
	assert.deepEqual(JSON.parse(ok.stdout), preOutput('allow'));

	const other = runHook(dir, { hook_event_name: 'PreToolUse', ...upload({ nodeIds: ['1:3', '1:2'] }) });

	assert.equal(JSON.parse(other.stdout).hookSpecificOutput.permissionDecision, 'deny');

	// A PostToolUse for a tool the plan doesn't allow records nothing.
	const stranger = runHook(dir, {
		hook_event_name: 'PostToolUse',
		tool_name: 'mcp__other__x__use_figma',
		tool_input: { code: plan.batches[1].code },
		tool_response: resultOf('s2', ['2:1', '2:2', '2:3']),
	});

	assert.equal(stranger.status, 0);
	assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'returned.json'), 'utf8')), returnedOne);
});

test('hook script: garbage on stdin or a damaged plan denies', async (t) => {
	const dir = await mkdtemp(path.join(tmpdir(), 'flow-hook-'));

	t.after(() => rm(dir, { recursive: true, force: true }));
	await writeFile(path.join(dir, hookPlanFile), '{ not json');

	for (const stdin of ['not json', '', { hook_event_name: 'PreToolUse', tool_name: createSession, tool_input: {} }]) {
		const result = runHook(dir, stdin);

		assert.equal(result.status, 0);
		assert.equal(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision, 'deny');
	}
});
