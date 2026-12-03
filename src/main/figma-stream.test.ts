import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bareTool, toolResults, toolUses } from './figma-stream.ts';
import { planLine, resultLine, systemLine, toolResultLine, toolUseLine } from './testing/streams.ts';

test('toolResults: a tool result line gives its text', () => {
	assert.deepEqual(toolResults(toolResultLine({ toolUseId: 'toolu_1', text: '{"a":1}' })), [
		{ toolUseId: 'toolu_1', text: '{"a":1}', isError: false },
	]);
});

test('toolResults: a plain string content counts as one text, and an error is flagged', () => {
	assert.deepEqual(
		toolResults(toolResultLine({ toolUseId: 'toolu_2', text: 'Error: boom', isError: true, asString: true })),
		[{ toolUseId: 'toolu_2', text: 'Error: boom', isError: true }]
	);
});

test('toolResults: the text blocks of one result are joined', () => {
	const line = JSON.stringify({
		type: 'user',
		message: {
			content: [
				{
					type: 'tool_result',
					tool_use_id: 'toolu_3',
					content: [
						{ type: 'text', text: 'one' },
						{ type: 'image', source: {} },
						{ type: 'text', text: 'two' },
					],
				},
			],
		},
	});

	assert.deepEqual(toolResults(line), [{ toolUseId: 'toolu_3', text: 'one\ntwo', isError: false }]);
});

test('toolUses: an assistant line gives its tool calls', () => {
	const input = { sessionId: 's', count: 1 };

	assert.deepEqual(toolUses(toolUseLine({ id: 'toolu_4', name: 'mcp__claude_ai_Figma__upload_assets', input })), [
		{ id: 'toolu_4', name: 'mcp__claude_ai_Figma__upload_assets', input },
	]);
});

test('toolUses and toolResults: other lines give nothing', () => {
	for (const line of [
		planLine({ five: 0.1 }),
		systemLine,
		resultLine({ model: 'm', input: 1, output: 1, costUsd: 0, turns: 1 }),
		'not json',
		'',
		'[]',
		'{"type":"user","message":{"content":"hi"}}',
	]) {
		assert.deepEqual(toolResults(line), []);
		assert.deepEqual(toolUses(line), []);
	}
	// A call is no result, and a result is no call.
	assert.deepEqual(toolResults(toolUseLine({ id: 'toolu_5', name: 'x', input: {} })), []);
	assert.deepEqual(toolUses(toolResultLine({ toolUseId: 'toolu_5', text: 'x' })), []);
});

test('bareTool: strips any server prefix', () => {
	assert.equal(bareTool('mcp__claude_ai_Figma__use_figma'), 'use_figma');
	assert.equal(bareTool('mcp__figma__upload_assets'), 'upload_assets');
	assert.equal(bareTool('use_figma'), 'use_figma');
});
