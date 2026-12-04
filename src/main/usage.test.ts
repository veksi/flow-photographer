import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppSettings, PlanUsage, RunJob, UsageLine, UsageLive, UsageWarning } from '../shared/types.ts';
import type { RunClaude } from './claude.ts';
import { defaultSettings } from '../shared/settings-defaults.ts';
import {
	assistantLine,
	fiveHourReset,
	planLine,
	rawPlanLine,
	resultLine,
	sevenDayReset,
	systemLine,
} from './testing/streams.ts';
import { createRunTracker, createUsageHub, limitText, stopText } from './usage.ts';
import type { UsageStore } from './usage-store.ts';

const signal = new AbortController().signal;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

/** A tracker with everything it reports kept in lists, and a clock the test moves. */
function tracked(options: { settings?: Partial<AppSettings>; job?: RunJob } = {}) {
	const seen = {
		live: [] as UsageLive[],
		warnings: [] as UsageWarning[],
		stops: [] as string[],
		plans: [] as PlanUsage[],
	};
	const clock = { ms: Date.parse('2026-12-03T12:00:00.000Z') };
	const tracker = createRunTracker({
		runId: 'run-1',
		job: options.job ?? 'capture',
		projectId: 'project-1',
		projectName: 'Shop',
		settings: { ...defaultSettings, ...options.settings },
		onLive: (live) => seen.live.push(live),
		onWarning: (warning) => seen.warnings.push(warning),
		onStop: (reason) => seen.stops.push(reason),
		onPlan: (plan) => seen.plans.push(plan),
		now: () => new Date(clock.ms).toISOString(),
	});

	return { tracker, clock, ...seen };
}

/** A `claude` that writes these lines, then answers with the last one. */
const playing =
	(lines: string[]): RunClaude =>
	async (_args, options) => {
		for (const line of lines) options.onLine?.(line);

		return { ok: true, code: 0, stderr: '', stdout: lines.at(-1) ?? '' };
	};

test('share is the rise of the 5-hour window since the first value', () => {
	const { tracker } = tracked();

	assert.equal(tracker.usage().share, null);
	tracker.line(planLine({ five: 0.1 }));
	assert.equal(tracker.usage().share, 0);
	tracker.line(planLine({ five: 0.16 }));
	assert.equal(tracker.usage().share, 6);
	tracker.line(planLine({ five: 0.1234 }));
	assert.equal(tracker.usage().share, 2.3);
});

test('share is null and no warning fires without plan values', () => {
	const { tracker, warnings, stops, plans } = tracked();

	tracker.line(systemLine);
	tracker.line(assistantLine({ input: 900_000, output: 900_000 }));
	tracker.line(resultLine({ model: 'sonnet', input: 900_000, output: 900_000, costUsd: 30, turns: 80 }));

	assert.equal(tracker.usage().share, null);
	assert.deepEqual(tracker.plan(), { start: null, end: null });
	assert.deepEqual([warnings, stops, plans], [[], [], []]);
	assert.equal(tracker.stopped(), null);
});

test('odd plan numbers bring no share, warning or stop', () => {
	const { tracker, warnings, stops } = tracked();
	const window = (utilization: unknown, resetsAt: unknown = fiveHourReset) =>
		rawPlanLine({ status: 'allowed', unifiedWindows: { five_hour: { utilization, resetsAt } } });

	for (const line of [
		window(undefined),
		window('0.9'),
		window(-1),
		window(7),
		window(0.9, null),
		window(0.9, 'soon'),
		'not json',
	]) {
		tracker.line(line);
	}

	assert.equal(tracker.usage().share, null);
	assert.deepEqual([warnings, stops], [[], []]);

	// Good values around the bad ones still count.
	tracker.line(window(0.2));
	tracker.line(window(99));
	tracker.line(window(0.25));
	assert.equal(tracker.usage().share, 5);
});

test('a window reset keeps the share so far', () => {
	const { tracker } = tracked({ settings: { stopEnabled: false } });
	const later = fiveHourReset + 5 * 3600;

	tracker.line(planLine({ five: 0.3 }));
	tracker.line(planLine({ five: 0.35 }));
	tracker.line(planLine({ five: 0.02, resetsAt: later }));
	assert.equal(tracker.usage().share, 5);
	tracker.line(planLine({ five: 0.04, resetsAt: later }));
	assert.equal(tracker.usage().share, 7);
	assert.equal(tracker.plan().start?.fiveHour?.utilization, 0.3);
	assert.equal(tracker.plan().end?.fiveHour?.utilization, 0.04);
});

test('a falling value counts as 0', () => {
	const { tracker } = tracked();

	tracker.line(planLine({ five: 0.3 }));
	tracker.line(planLine({ five: 0.25 }));
	assert.equal(tracker.usage().share, 0);
});

test('warns once when the run passes the run warning', () => {
	const { tracker, warnings, stops } = tracked({ job: 'scan' });

	tracker.line(planLine({ five: 0 }));
	tracker.line(planLine({ five: 0.09 }));
	assert.deepEqual(warnings, []);
	tracker.line(planLine({ five: 0.1 }));
	tracker.line(planLine({ five: 0.12 }));

	assert.deepEqual(warnings, [
		{
			id: 'run-1:run',
			kind: 'run',
			job: 'scan',
			projectId: 'project-1',
			text: 'Scan for Shop has used 10% of your 5-hour limit.',
		},
	]);
	assert.deepEqual(stops, []);
});

test('the run warning names the job in the words of the window', () => {
	for (const [job, word] of [
		['capture', 'Screenshots'],
		['review', 'Comparison'],
	] as const) {
		const { tracker, warnings } = tracked({ job });

		tracker.line(planLine({ five: 0.5 }));
		tracker.line(planLine({ five: 0.625 }));
		assert.equal(warnings[0]?.text, `${word} for Shop has used 13% of your 5-hour limit.`);
	}
});

test('stops once at the stop percent', () => {
	const { tracker, warnings, stops } = tracked();

	tracker.line(planLine({ five: 0 }));
	tracker.line(planLine({ five: 0.4 }));
	tracker.line(planLine({ five: 0.45 }));

	assert.deepEqual(stops, ['share']);
	assert.equal(tracker.stopped(), 'share');
	assert.equal(tracker.usage().stopped, 'share');
	// One notice, saying it was stopped: not a warning with Cancel for a run that is already ending.
	assert.deepEqual(warnings, [
		{ id: 'run-1:stopped', kind: 'stopped', job: 'capture', projectId: 'project-1', text: stopText(40) },
	]);
	assert.equal(stopText(40), 'Your Claude use rose by 40% of the 5-hour limit during this run, so it was stopped.');
	assert.equal(stopText(41.4), 'Your Claude use rose by 41% of the 5-hour limit during this run, so it was stopped.');
});

test('does not stop when the stop is off', () => {
	const { tracker, warnings, stops } = tracked({ settings: { stopEnabled: false } });

	tracker.line(planLine({ five: 0 }));
	tracker.line(planLine({ five: 0.4 }));
	tracker.line(planLine({ five: 0.9 }));

	assert.deepEqual(stops, []);
	assert.equal(tracker.stopped(), null);
	assert.deepEqual(
		warnings.map((warning) => warning.kind),
		['run']
	);
});

test('the stop and the warning follow the settings', () => {
	const { tracker, warnings, stops } = tracked({ settings: { warnRunPercent: 2, stopRunPercent: 5 } });

	tracker.line(planLine({ five: 0.5 }));
	tracker.line(planLine({ five: 0.52 }));
	assert.deepEqual([warnings.map((warning) => warning.kind), stops], [['run'], []]);
	tracker.line(planLine({ five: 0.55 }));
	assert.deepEqual([warnings.map((warning) => warning.kind), stops], [['run', 'stopped'], ['share']]);
});

test('a rejected status stops with limit', () => {
	const { tracker, warnings, stops } = tracked();

	tracker.line(planLine({ five: 0.97 }));
	tracker.line(planLine({ five: 1, status: 'rejected' }));
	tracker.line(planLine({ five: 1, status: 'rejected' }));

	assert.deepEqual(stops, ['limit']);
	assert.equal(tracker.stopped(), 'limit');
	assert.deepEqual(warnings, [
		{
			id: 'run-1:limit',
			kind: 'limit',
			job: 'capture',
			projectId: 'project-1',
			text: limitText(iso(fiveHourReset), new Date('2026-12-03T12:00:00.000Z')),
		},
	]);
	assert.equal(tracker.limitResetsAt(), iso(fiveHourReset));
});

test('limitText gives the reset time in local hours and minutes, or none', () => {
	const at = new Date(2026, 11, 3, 9, 5);
	const now = new Date(2026, 11, 3, 7, 30);

	assert.equal(limitText(at.toISOString(), now), 'Your Claude limit is reached. It resets at 09:05.');
	assert.equal(limitText(null, now), 'Your Claude limit is reached.');
	assert.equal(limitText('soon', now), 'Your Claude limit is reached.');
});

test('limitText names the weekday when the reset is not today', () => {
	const now = new Date(2026, 11, 3, 22, 30);

	// 2026-12-04 is a Friday, 2026-12-07 a Monday.
	assert.equal(
		limitText(new Date(2026, 11, 4, 1, 0).toISOString(), now),
		'Your Claude limit is reached. It resets at Fri 01:00.'
	);
	assert.equal(
		limitText(new Date(2026, 11, 7, 14, 0).toISOString(), now),
		'Your Claude limit is reached. It resets at Mon 14:00.'
	);
	assert.equal(
		limitText(new Date(2026, 11, 3, 23, 59).toISOString(), now),
		'Your Claude limit is reached. It resets at 23:59.'
	);
});

test('a rejected weekly window stops with limit and the reset time of that window', () => {
	const { tracker, warnings, stops } = tracked();

	tracker.line(
		rawPlanLine({
			status: 'allowed',
			resetsAt: fiveHourReset,
			unifiedWindows: {
				five_hour: { utilization: 0.3, resetsAt: fiveHourReset, status: 'allowed' },
				seven_day: { utilization: 1, resetsAt: sevenDayReset, status: 'rejected' },
			},
		})
	);

	assert.deepEqual(stops, ['limit']);
	assert.equal(tracker.limitResetsAt(), iso(sevenDayReset));
	assert.deepEqual(
		warnings.map((warning) => [warning.kind, warning.text]),
		[['limit', limitText(iso(sevenDayReset), new Date('2026-12-03T12:00:00.000Z'))]]
	);
});

test('a rejected 5-hour window stops with limit even when the top-level status says allowed', () => {
	const { tracker, stops } = tracked();

	tracker.line(
		rawPlanLine({
			status: 'allowed',
			unifiedWindows: { five_hour: { resetsAt: fiveHourReset, status: 'rejected' } },
		})
	);

	assert.deepEqual(stops, ['limit']);
	assert.equal(tracker.limitResetsAt(), iso(fiveHourReset));
});

test('a rejected status without windows still stops, with no reset time', () => {
	const { tracker, warnings, stops } = tracked();

	tracker.line(rawPlanLine({ status: 'rejected' }));

	assert.deepEqual(stops, ['limit']);
	assert.equal(warnings[0]?.text, 'Your Claude limit is reached.');
	assert.equal(tracker.limitResetsAt(), null);
});

test('a warning status from Claude is passed on to onPlan', () => {
	const { tracker, plans, warnings } = tracked();

	tracker.line(planLine({ five: 0.5, seven: 0.9, status: 'allowed_warning' }));

	assert.equal(plans.length, 1);
	assert.equal(plans[0]?.status, 'allowed_warning');
	assert.equal(plans[0]?.sevenDay?.utilization, 0.9);
	assert.equal(plans[0]?.at, '2026-12-03T12:00:00.000Z');
	// Whether to warn about the plan is the hub's call: it knows what other runs already showed.
	assert.deepEqual(warnings, []);
});

test('tokens add up across two processes and results replace running sums', async () => {
	const { tracker } = tracked();
	const args = (model: string) => ['-p', 'Go', '--model', model];

	await tracker.wrap(
		playing([
			assistantLine({ input: 100, output: 10 }),
			assistantLine({ input: 100, output: 10 }),
			resultLine({ model: 'sonnet', input: 150, output: 25, cacheRead: 4000, costUsd: 0.2, turns: 2 }),
		])
	)(args('sonnet'), { cwd: '/tmp', signal });

	assert.deepEqual(tracker.usage().models, {
		sonnet: { input: 150, output: 25, cacheCreate: 0, cacheRead: 4000, costUsd: 0.2 },
	});

	await tracker.wrap(
		playing([
			assistantLine({ input: 7, output: 7 }),
			resultLine({ model: 'sonnet', input: 50, output: 5, cacheCreate: 20, costUsd: 0.1, turns: 3 }),
		])
	)(args('sonnet'), { cwd: '/tmp', signal });

	assert.equal(tracker.usage().models.sonnet?.input, 200);

	// A process that was stopped has no result: what it used so far is kept, under the model it ran on.
	await tracker.wrap(
		playing([
			assistantLine({ input: 30, output: 3, cacheCreate: 5, cacheRead: 100 }),
			assistantLine({ input: 30, output: 3 }),
		])
	)(args('opus'), { cwd: '/tmp', signal });

	const usage = tracker.usage();

	assert.deepEqual(usage.models, {
		sonnet: { input: 200, output: 30, cacheCreate: 20, cacheRead: 4000, costUsd: 0.30000000000000004 },
		opus: { input: 60, output: 6, cacheCreate: 5, cacheRead: 100, costUsd: 0 },
	});
	assert.equal(usage.turns, 5);
	// Cache reads cost far less, so they are not in the total.
	assert.equal(usage.tokens, 200 + 30 + 20 + 60 + 6 + 5);
	assert.equal(usage.costUsd, 0.30000000000000004);
});

test('a reply that comes as several lines is counted once', () => {
	const { tracker } = tracked();

	tracker.line(assistantLine({ input: 100, output: 5, id: 'msg_1' }));
	tracker.line(assistantLine({ input: 100, output: 20, id: 'msg_1' }));
	tracker.line(assistantLine({ input: 10, output: 1, id: 'msg_2' }));

	assert.equal(tracker.usage().tokens, 131);
	assert.deepEqual(Object.keys(tracker.usage().models), ['other']);
});

test('wrap passes each line on to the caller too, and leaves the answer alone', async () => {
	const { tracker } = tracked();
	const lines = [
		assistantLine({ input: 1, output: 1 }),
		resultLine({ model: 'haiku', input: 2, output: 2, costUsd: 0, turns: 1 }),
	];
	const heard: string[] = [];
	const result = await tracker.wrap(playing(lines))(['-p', 'Go'], {
		cwd: '/tmp',
		signal,
		onLine: (line) => heard.push(line),
	});

	assert.deepEqual(heard, lines);
	assert.equal(result.stdout, lines[1]);
	assert.equal(tracker.usage().tokens, 4);
});

test('onLive fires at most once a second', () => {
	const { tracker, clock, live } = tracked();

	for (let count = 0; count < 10; count++) tracker.line(assistantLine({ input: 10, output: 1 }));

	assert.equal(live.length, 1);
	assert.deepEqual(live[0], {
		runId: 'run-1',
		job: 'capture',
		projectId: 'project-1',
		tokens: 11,
		share: null,
		plan: null,
		done: false,
	});

	clock.ms += 999;
	tracker.line(planLine({ five: 0.2 }));
	assert.equal(live.length, 1);

	clock.ms += 1;
	tracker.line(planLine({ five: 0.23 }));
	assert.equal(live.length, 2);
	assert.deepEqual(
		[live[1]?.tokens, live[1]?.share, live[1]?.plan?.fiveHour?.utilization, live[1]?.done],
		[110, 3, 0.23, false]
	);

	// A line the tracker has no use for brings no event.
	clock.ms += 5000;
	tracker.line(systemLine);
	assert.equal(live.length, 2);
});

/** A hub over a store that keeps its lines in memory, with everything it sends kept in lists. */
function hubSetup(options: { settings?: Partial<AppSettings>; stored?: PlanUsage | null } = {}) {
	const lines: UsageLine[] = [];
	const live: UsageLive[] = [];
	const warnings: UsageWarning[] = [];
	const notified: string[] = [];
	const clock = { ms: Date.parse('2026-12-03T12:00:00.000Z') };
	const store: UsageStore = {
		append: async (line) => void lines.push(line),
		report: async () => {
			throw new Error('Not used here.');
		},
		latestPlan: async () => options.stored ?? null,
	};
	const hub = createUsageHub({
		settings: async () => ({ ...defaultSettings, ...options.settings }),
		store,
		emitLive: (event) => live.push(event),
		emitWarning: (warning) => warnings.push(warning),
		notify: (text) => notified.push(text),
		now: () => new Date(clock.ms).toISOString(),
	});

	return { hub, lines, live, warnings, notified, clock };
}

const startRun = (hub: ReturnType<typeof createUsageHub>, job: RunJob = 'capture', cancel = () => {}) =>
	hub.start({ job, projectId: 'project-1', projectName: 'Shop', cancel });

test('finish writes one log line for a run with three processes', async () => {
	const { hub, lines, live, clock } = hubSetup();
	const run = await startRun(hub);
	const go = (model: string, written: string[]) =>
		run.wrap(playing(written))(['-p', 'Go', '--model', model], { cwd: '/tmp', signal });

	await go('sonnet', [
		planLine({ five: 0.1, seven: 0.3 }),
		resultLine({ model: 'sonnet', input: 1000, output: 100, costUsd: 0.4, turns: 12 }),
	]);
	await go('opus', [resultLine({ model: 'opus', input: 500, output: 50, costUsd: 1.5, turns: 6 })]);
	clock.ms += 90_000;
	await go('haiku', [
		planLine({ five: 0.13, seven: 0.31 }),
		resultLine({ model: 'haiku', input: 50, output: 5, costUsd: 0.01, turns: 1 }),
	]);

	const usage = await run.finish('done');

	assert.equal(lines.length, 1);
	assert.deepEqual(lines[0], {
		at: '2026-12-03T12:01:30.000Z',
		job: 'capture',
		projectId: 'project-1',
		models: {
			sonnet: { input: 1000, output: 100, cacheCreate: 0, cacheRead: 0, costUsd: 0.4 },
			opus: { input: 500, output: 50, cacheCreate: 0, cacheRead: 0, costUsd: 1.5 },
			haiku: { input: 50, output: 5, cacheCreate: 0, cacheRead: 0, costUsd: 0.01 },
		},
		turns: 19,
		durationMs: 90_000,
		planStart: lines[0]?.planStart,
		planEnd: lines[0]?.planEnd,
		share: 3,
		outcome: 'done',
	});
	assert.equal(lines[0]?.planStart?.fiveHour?.utilization, 0.1);
	assert.equal(lines[0]?.planEnd?.fiveHour?.utilization, 0.13);
	assert.deepEqual([usage.tokens, usage.turns, usage.share, usage.stopped], [1705, 19, 3, null]);

	// The last live event says the run is over.
	assert.deepEqual(live.at(-1) && [live.at(-1)?.done, live.at(-1)?.tokens, live.at(-1)?.share, live.at(-1)?.job], [
		true,
		1705,
		3,
		'capture',
	]);
	assert.ok(live.slice(0, -1).every((event) => !event.done && event.runId === live.at(-1)?.runId));
});

test('a run that never ran Claude writes no log line', async () => {
	const { hub, lines, live } = hubSetup();
	const run = await startRun(hub);

	await run.finish('failed');

	assert.deepEqual([lines, live], [[], []]);
});

test('finish keeps the outcome the manager gives, and a failing log does not fail the run', async () => {
	for (const outcome of ['failed', 'cancelled'] as const) {
		const { hub, lines } = hubSetup();
		const run = await startRun(hub);

		run.line(assistantLine({ input: 5, output: 5 }));
		await run.finish(outcome);
		assert.equal(lines[0]?.outcome, outcome);
	}

	const hub = createUsageHub({
		settings: async () => defaultSettings,
		store: {
			append: async () => {
				throw new Error('The disk is full.');
			},
			report: async () => {
				throw new Error('Not used here.');
			},
			latestPlan: async () => null,
		},
		emitLive: () => {},
		emitWarning: () => {},
		notify: () => {},
		now: () => '2026-12-03T12:00:00.000Z',
	});
	const run = await startRun(hub);

	run.line(assistantLine({ input: 5, output: 5 }));
	assert.equal((await run.finish('done')).tokens, 10);
});

test('a plan warning shows once across two runs', async () => {
	const { hub, warnings } = hubSetup({ settings: { warnRunPercent: 98, stopRunPercent: 99 } });
	const scan = await startRun(hub, 'scan');
	const review = await startRun(hub, 'review');

	scan.line(planLine({ five: 0.5, seven: 0.2 }));
	review.line(planLine({ five: 0.79, seven: 0.2 }));
	assert.equal(warnings.length, 0);

	scan.line(planLine({ five: 0.8, seven: 0.2 }));
	review.line(planLine({ five: 0.82, seven: 0.2 }));
	scan.line(planLine({ five: 0.83, seven: 0.2 }));

	assert.deepEqual(warnings, [
		{
			id: `plan:five:${new Date(fiveHourReset * 1000).toISOString()}`,
			kind: 'plan',
			job: null,
			projectId: null,
			text: 'Your Claude 5-hour limit is 80% used.',
		},
	]);

	// Each run still has its own share: the scan's rose by 33 points, the comparison's by 3.
	assert.deepEqual([scan.usage().share, review.usage().share], [33, 3]);

	// The weekly window has its own warning, also once.
	review.line(planLine({ five: 0.83, seven: 0.914 }));
	scan.line(planLine({ five: 0.83, seven: 0.92 }));
	assert.deepEqual(
		warnings.map((warning) => warning.text),
		['Your Claude 5-hour limit is 80% used.', 'Your Claude weekly limit is 91% used.']
	);
});

test('a plan warning shows again after the window resets', async () => {
	const { hub, warnings } = hubSetup({ settings: { stopEnabled: false, warnRunPercent: 99, stopRunPercent: 100 } });
	const run = await startRun(hub);

	run.line(planLine({ five: 0.85 }));
	run.line(planLine({ five: 0.9 }));
	run.line(planLine({ five: 0.1, resetsAt: fiveHourReset + 5 * 3600 }));
	assert.equal(warnings.length, 1);
	run.line(planLine({ five: 0.81, resetsAt: fiveHourReset + 5 * 3600 }));
	run.line(planLine({ five: 0.85, resetsAt: fiveHourReset + 5 * 3600 }));

	assert.deepEqual(
		warnings.map((warning) => [warning.kind, warning.text]),
		[
			['plan', 'Your Claude 5-hour limit is 85% used.'],
			['plan', 'Your Claude 5-hour limit is 81% used.'],
		]
	);
	assert.notEqual(warnings[0]?.id, warnings[1]?.id);
});

test('the plan warning follows the setting', async () => {
	const { hub, warnings } = hubSetup({ settings: { warnPlanPercent: 50 } });
	const run = await startRun(hub);

	run.line(planLine({ five: 0.49 }));
	assert.equal(warnings.length, 0);
	run.line(planLine({ five: 0.5 }));
	assert.equal(warnings[0]?.text, 'Your Claude 5-hour limit is 50% used.');
});

test("Claude's own warning status shows once per reset period, across runs", async () => {
	const { hub, warnings } = hubSetup();
	const first = await startRun(hub, 'scan');
	const second = await startRun(hub, 'review');

	first.line(planLine({ five: 0.3, status: 'allowed' }));
	first.line(planLine({ five: 0.3, status: 'allowed_warning' }));
	second.line(planLine({ five: 0.3, status: 'allowed_warning' }));
	assert.deepEqual(
		warnings.map((warning) => [warning.kind, warning.job, warning.projectId, warning.text]),
		[['claude', null, null, 'Claude says your plan is close to its limit.']]
	);

	second.line(planLine({ five: 0.01, status: 'allowed_warning', resetsAt: fiveHourReset + 5 * 3600 }));
	assert.equal(warnings.length, 2);
});

test('a stop cancels the run and finishes as stopped', async () => {
	const { hub, lines, warnings, live } = hubSetup();
	let cancelled = 0;
	const run = await startRun(hub, 'capture', () => (cancelled += 1));

	run.line(planLine({ five: 0.2 }));
	run.line(planLine({ five: 0.61 }));
	run.line(planLine({ five: 0.7 }));

	assert.equal(cancelled, 1);
	assert.equal(run.stopped(), 'share');
	assert.deepEqual(
		warnings.map((warning) => [warning.kind, warning.text]),
		[['stopped', stopText(41)]]
	);

	// The manager saw its signal abort and reports a cancel; the log says why it really ended.
	const usage = await run.finish('cancelled');

	assert.equal(lines[0]?.outcome, 'stopped');
	assert.equal(usage.stopped, 'share');
	assert.equal(live.at(-1)?.done, true);
});

test('a rejected status finishes as limit', async () => {
	const { hub, lines, warnings } = hubSetup();
	let cancelled = 0;
	const run = await startRun(hub, 'review', () => (cancelled += 1));

	run.line(planLine({ five: 1, status: 'rejected' }));

	assert.equal(cancelled, 1);
	assert.deepEqual(
		warnings.map((warning) => [warning.kind, warning.text]),
		[
			['plan', 'Your Claude 5-hour limit is 100% used.'],
			['limit', limitText(iso(fiveHourReset), new Date('2026-12-03T12:00:00.000Z'))],
		]
	);
	await run.finish('failed');
	assert.equal(lines[0]?.outcome, 'limit');
});

test('notify gets the texts of the warnings the spec names, not the stop or the limit', async () => {
	const { hub, warnings, notified } = hubSetup();
	const run = await startRun(hub, 'scan');

	run.line(planLine({ five: 0.7, seven: 0.95, status: 'allowed_warning' }));
	run.line(planLine({ five: 0.82, seven: 0.95, status: 'allowed_warning' }));
	run.line(planLine({ five: 1, seven: 0.95, status: 'rejected' }));

	// The window shows all of them.
	assert.deepEqual(
		warnings.map((warning) => warning.kind),
		['plan', 'claude', 'plan', 'run', 'limit']
	);
	// A notification is for the run warning, the plan passing its percent and Claude's own warning.
	assert.deepEqual(notified, [
		'Your Claude weekly limit is 95% used.',
		'Claude says your plan is close to its limit.',
		'Your Claude 5-hour limit is 82% used.',
		'Scan for Shop has used 12% of your 5-hour limit.',
	]);
});

test('a stop is shown in the window but sends no notification', async () => {
	const { hub, warnings, notified } = hubSetup();
	const run = await startRun(hub, 'scan');

	run.line(planLine({ five: 0.2 }));
	run.line(planLine({ five: 0.65 }));

	assert.deepEqual(
		warnings.map((warning) => warning.kind),
		['stopped']
	);
	assert.deepEqual(notified, []);
});

test('latestPlan is the newest value any run saw, else the last one in the log', async () => {
	const stored: PlanUsage = { fiveHour: null, sevenDay: null, status: 'allowed', at: '2026-12-02T09:00:00.000Z' };
	const { hub } = hubSetup({ stored });

	assert.deepEqual(await hub.latestPlan(), stored);

	const run = await startRun(hub);

	run.line(planLine({ five: 0.42 }));
	assert.equal((await hub.latestPlan())?.fiveHour?.utilization, 0.42);
});

test('each run reads the settings once, when it starts', async () => {
	let reads = 0;
	let percent = 10;
	const warnings: UsageWarning[] = [];
	const hub = createUsageHub({
		settings: async () => {
			reads += 1;

			return { ...defaultSettings, warnRunPercent: percent };
		},
		store: {
			append: async () => {},
			report: async () => Promise.reject(new Error('unused')),
			latestPlan: async () => null,
		},
		emitLive: () => {},
		emitWarning: (warning) => warnings.push(warning),
		notify: () => {},
		now: () => '2026-12-03T12:00:00.000Z',
	});
	const run = await startRun(hub);

	percent = 30;
	run.line(planLine({ five: 0 }));
	run.line(planLine({ five: 0.2 }));

	assert.equal(reads, 1);
	assert.equal(warnings[0]?.kind, 'run');
});

test('a process that ended without its result marks the usage as partial: its turns and price are unknown', async () => {
	const { tracker } = tracked();
	const killed: RunClaude = async (_args, options) => {
		options.onLine?.(assistantLine({ input: 2000, output: 100, id: 'reply-1' }));

		return { ok: false, code: null, stderr: '', stdout: '' };
	};

	await tracker.wrap(
		playing([resultLine({ model: 'claude-sonnet-4-5', input: 1000, output: 50, costUsd: 0.2, turns: 3 })])
	)(['--model', 'sonnet'], { cwd: '/tmp', signal });
	assert.equal(tracker.usage().partial, undefined);

	await tracker.wrap(killed)(['--model', 'sonnet'], { cwd: '/tmp', signal });

	const usage = tracker.usage();

	assert.equal(usage.partial, true);
	assert.equal(usage.tokens, 3150);
	assert.equal(usage.turns, 3);
});

test("the log line keeps the run's share across a 5-hour reset, as the meter showed it", async () => {
	const { hub, lines } = hubSetup({ settings: { stopEnabled: false } });
	const run = await startRun(hub);

	run.line(planLine({ five: 0.3 }));
	run.line(planLine({ five: 0.35 }));
	run.line(planLine({ five: 0.02, resetsAt: fiveHourReset + 5 * 3600 }));
	run.line(planLine({ five: 0.04, resetsAt: fiveHourReset + 5 * 3600 }));
	run.line(assistantLine({ input: 5, output: 5 }));

	const usage = await run.finish('done');

	assert.equal(usage.share, 7);
	assert.equal(lines[0]?.share, 7);
});

test('a run with no plan numbers logs a null share', async () => {
	const { hub, lines } = hubSetup();
	const run = await startRun(hub);

	run.line(assistantLine({ input: 5, output: 5 }));
	await run.finish('done');
	assert.equal(lines[0]?.share, null);
});

test('a discarded run closes its meter, writes no log line, and a later finish adds none', async () => {
	const { hub, lines, live } = hubSetup();
	const run = await startRun(hub, 'figma');

	await run.wrap(playing([planLine({ five: 0.1 })]))(['-p', 'Go'], { cwd: '/tmp', signal });
	run.discard();
	await run.finish('failed');
	run.discard();

	assert.deepEqual(lines, []);
	assert.equal(live.at(-1)?.done, true);
	assert.equal(live.filter((event) => event.done).length, 1);
});
