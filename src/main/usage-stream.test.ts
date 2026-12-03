import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	assistantLine,
	fiveHourReset,
	hookLine,
	planLine,
	rawPlanLine,
	resultLine,
	sevenDayReset,
	systemLine,
} from './testing/streams.ts';
import { streamFact } from './usage-stream.ts';

const now = '2026-12-03T12:00:00.000Z';
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

test('reads a plan event', () => {
	assert.deepEqual(streamFact(planLine({ five: 0.25, seven: 0.6 }), now), {
		kind: 'plan',
		plan: {
			fiveHour: { utilization: 0.25, resetsAt: iso(fiveHourReset) },
			sevenDay: { utilization: 0.6, resetsAt: iso(sevenDayReset) },
			status: 'allowed',
			at: now,
		},
		resetsAt: iso(fiveHourReset),
	});
	assert.deepEqual(streamFact(planLine({ five: 1, status: 'rejected' }), now), {
		kind: 'plan',
		plan: { fiveHour: { utilization: 1, resetsAt: iso(fiveHourReset) }, sevenDay: null, status: 'rejected', at: now },
		resetsAt: iso(fiveHourReset),
	});
});

test('reads an assistant usage', () => {
	assert.deepEqual(streamFact(assistantLine({ input: 120, output: 30, cacheCreate: 400, cacheRead: 9000 }), now), {
		kind: 'tokens',
		tokens: { input: 120, output: 30, cacheCreate: 400, cacheRead: 9000 },
		messageId: null,
	});
	assert.deepEqual(streamFact(assistantLine({ input: 1, output: 2, id: 'msg_1' }), now), {
		kind: 'tokens',
		tokens: { input: 1, output: 2, cacheCreate: 0, cacheRead: 0 },
		messageId: 'msg_1',
	});
	assert.equal(streamFact(JSON.stringify({ type: 'assistant', message: { content: [] } }), now), null);
	assert.deepEqual(
		streamFact(
			JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: -5, output_tokens: 'x' } } }),
			now
		),
		{ kind: 'tokens', tokens: { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 }, messageId: null }
	);
});

test('reads a result with modelUsage and turns', () => {
	const line = resultLine({
		model: 'sonnet',
		input: 500,
		output: 200,
		cacheCreate: 50,
		cacheRead: 7000,
		costUsd: 0.12,
		turns: 9,
	});

	assert.deepEqual(streamFact(line, now), {
		kind: 'result',
		models: { sonnet: { input: 500, output: 200, cacheCreate: 50, cacheRead: 7000, costUsd: 0.12 } },
		turns: 9,
	});
	assert.deepEqual(streamFact(JSON.stringify({ type: 'result', is_error: true }), now), {
		kind: 'result',
		models: {},
		turns: 0,
	});
});

test('files a full model name under its family, and adds up two of the same family', () => {
	const line = JSON.stringify({
		type: 'result',
		num_turns: 3,
		modelUsage: {
			'claude-made-up-sonnet-9': { inputTokens: 10, outputTokens: 5, costUSD: 0.01 },
			'claude-sonnet-other': { inputTokens: 1, outputTokens: 1, costUSD: 0.01 },
			'claude-opus-x': { inputTokens: 7, outputTokens: 3, cacheReadInputTokens: 2, costUSD: 0.5 },
			'something else/with a path': { inputTokens: 4, outputTokens: 4, costUSD: 0 },
			broken: 'not usage',
		},
	});
	const fact = streamFact(line, now);

	assert.ok(fact?.kind === 'result');
	assert.deepEqual(fact.models, {
		sonnet: { input: 11, output: 6, cacheCreate: 0, cacheRead: 0, costUsd: 0.02 },
		opus: { input: 7, output: 3, cacheCreate: 0, cacheRead: 2, costUsd: 0.5 },
		other: { input: 4, output: 4, cacheCreate: 0, cacheRead: 0, costUsd: 0 },
	});
});

test('ignores system and hook lines', () => {
	assert.equal(streamFact(systemLine, now), null);
	assert.equal(streamFact(hookLine, now), null);
	assert.equal(streamFact(JSON.stringify({ type: 'user', message: { content: [] } }), now), null);
	assert.equal(streamFact('', now), null);
	assert.equal(streamFact('null', now), null);
	assert.equal(streamFact('[]', now), null);
});

test('drops a utilization that is negative, above 1 or not a number', () => {
	for (const utilization of [-0.1, 1.01, '0.5', null, undefined, Number.NaN, Infinity]) {
		const fact = streamFact(
			rawPlanLine({
				status: 'allowed',
				unifiedWindows: {
					five_hour: { utilization, resetsAt: fiveHourReset },
					seven_day: { utilization: 0.4, resetsAt: sevenDayReset },
				},
			}),
			now
		);

		assert.ok(fact?.kind === 'plan', String(utilization));
		assert.equal(fact.plan.fiveHour, null, String(utilization));
		assert.deepEqual(fact.plan.sevenDay, { utilization: 0.4, resetsAt: iso(sevenDayReset) });
	}
});

test('drops a window without a reset time, and reads a plan event with nothing else in it as no fact', () => {
	for (const resetsAt of [undefined, 'soon', -1, Number.NaN]) {
		const fact = streamFact(
			rawPlanLine({ status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.5, resetsAt } } }),
			now
		);

		assert.ok(fact?.kind === 'plan');
		assert.equal(fact.plan.fiveHour, null, String(resetsAt));
		assert.equal(fact.resetsAt, null);
	}
	assert.equal(streamFact(rawPlanLine({}), now), null);
	assert.equal(streamFact(rawPlanLine(null), now), null);
	assert.equal(streamFact(rawPlanLine({ unifiedWindows: 'none', status: 7 }), now), null);
	// A status is kept only when it is a plain word: nothing else from the line reaches the log.
	assert.equal(streamFact(rawPlanLine({ status: 'see /Users/someone/file' }), now), null);
});

test('returns null for broken JSON', () => {
	assert.equal(streamFact('{"type":"assistant"', now), null);
	assert.equal(streamFact('not json', now), null);
});
