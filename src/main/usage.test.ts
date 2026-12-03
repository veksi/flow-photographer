import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppSettings, PlanUsage, RunJob, UsageLive, UsageWarning } from '../shared/types.ts';
import type { RunClaude } from './claude.ts';
import { defaultSettings } from './settings.ts';
import { assistantLine, fiveHourReset, planLine, rawPlanLine, resultLine, systemLine } from './testing/streams.ts';
import { createRunTracker, limitText, stopText } from './usage.ts';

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
			text: limitText(iso(fiveHourReset)),
		},
	]);
	assert.equal(tracker.limitResetsAt(), iso(fiveHourReset));
});

test('limitText gives the reset time in local hours and minutes, or none', () => {
	const at = new Date(2026, 11, 3, 9, 5);

	assert.equal(limitText(at.toISOString()), 'Your Claude limit is reached. It resets at 09:05.');
	assert.equal(limitText(null), 'Your Claude limit is reached.');
	assert.equal(limitText('soon'), 'Your Claude limit is reached.');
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
