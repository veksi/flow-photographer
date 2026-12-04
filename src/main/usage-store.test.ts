import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { ModelTokens, PlanUsage, UsageLine } from '../shared/types.ts';
import type { RunClaude } from './claude.ts';
import { defaultSettings } from '../shared/settings-defaults.ts';
import { assistantLine, planLine, resultLine } from './testing/streams.ts';
import { createUsageHub } from './usage.ts';
import { createUsageStore } from './usage-store.ts';

const today = '2026-12-03T12:00:00.000Z';
const daysAgo = (days: number, from = today) => new Date(Date.parse(from) - days * 24 * 3600_000).toISOString();

async function setup(now = today) {
	const dataDir = await mkdtemp(path.join(tmpdir(), 'flow-usage-'));
	const clock = { now };
	const store = createUsageStore({ dataDir, now: () => clock.now });

	return { dataDir, file: path.join(dataDir, 'usage.jsonl'), clock, store };
}

const used = (input: number, output: number, costUsd: number, cache = 0): ModelTokens => ({
	input,
	output,
	cacheCreate: cache,
	cacheRead: cache * 10,
	costUsd,
});

const plan = (five: number, at: string, resetsAt = '2026-12-03T15:00:00.000Z'): PlanUsage => ({
	fiveHour: { utilization: five, resetsAt },
	sevenDay: { utilization: 0.5, resetsAt: '2026-12-07T08:00:00.000Z' },
	status: 'allowed',
	at,
});

const line = (overrides: Partial<UsageLine> = {}): UsageLine => ({
	at: today,
	job: 'capture',
	projectId: 'project-a',
	models: { sonnet: used(1000, 200, 0.5) },
	turns: 10,
	durationMs: 60_000,
	planStart: null,
	planEnd: null,
	outcome: 'done',
	...overrides,
});

test('append then report totals by job, project and model', async () => {
	const { store, file } = await setup();

	await store.append(line({ models: { sonnet: used(1000, 200, 0.5, 100), opus: used(300, 50, 1.25) } }));
	await store.append(line({ job: 'scan', projectId: 'project-b', models: { sonnet: used(2000, 100, 0.25) } }));
	await store.append(line({ job: 'scan', models: { haiku: used(10, 5, 0.01) }, outcome: 'failed' }));

	const report = await store.report(7);

	assert.equal(report.days, 7);
	assert.deepEqual(report.byJob, {
		scan: { runs: 2, tokens: 2115, costUsd: 0.26 },
		capture: { runs: 1, tokens: 1650, costUsd: 1.75 },
		review: { runs: 0, tokens: 0, costUsd: 0 },
		figma: { runs: 0, tokens: 0, costUsd: 0 },
	});
	assert.deepEqual(report.byProject, [
		{ projectId: 'project-b', totals: { runs: 1, tokens: 2100, costUsd: 0.25 } },
		{ projectId: 'project-a', totals: { runs: 2, tokens: 1665, costUsd: 1.76 } },
	]);
	assert.deepEqual(report.byModel, {
		sonnet: { runs: 2, tokens: 3400, costUsd: 0.75 },
		opus: { runs: 1, tokens: 350, costUsd: 1.25 },
		haiku: { runs: 1, tokens: 15, costUsd: 0.01 },
	});
	assert.equal(report.runs.length, 3);
	assert.equal(report.plan, null);
	assert.equal((await stat(file)).mode & 0o777, 0o600);
});

test('report counts only the last 7 days', async () => {
	const { store } = await setup();

	await store.append(line({ at: daysAgo(8), job: 'review' }));
	await store.append(line({ at: daysAgo(6) }));
	await store.append(line({ at: daysAgo(29), job: 'scan' }));
	await store.append(line({ at: daysAgo(31), job: 'scan' }));

	const week = await store.report(7);
	const month = await store.report(30);

	assert.deepEqual([week.byJob.capture.runs, week.byJob.review.runs, week.byJob.scan.runs], [1, 0, 0]);
	assert.equal(week.runs.length, 1);
	assert.deepEqual([month.byJob.capture.runs, month.byJob.review.runs, month.byJob.scan.runs], [1, 1, 1]);
	assert.equal(month.days, 30);
});

test('append drops lines older than 90 days', async () => {
	const { store, file, clock } = await setup();

	await store.append(line({ at: daysAgo(91), projectId: 'old' }));
	await store.append(line({ at: daysAgo(89), projectId: 'kept' }));
	await store.append(line({ projectId: 'new' }));

	const kept = (await readFile(file, 'utf8'))
		.trim()
		.split('\n')
		.map((text) => JSON.parse(text).projectId);

	assert.deepEqual(kept, ['kept', 'new']);

	// Time passes: the next write drops what has aged out since.
	clock.now = new Date(Date.parse(today) + 2 * 24 * 3600_000).toISOString();
	await store.append(line({ at: clock.now, projectId: 'newest' }));
	assert.deepEqual(
		(await readFile(file, 'utf8'))
			.trim()
			.split('\n')
			.map((text) => JSON.parse(text).projectId),
		['new', 'newest']
	);
});

test('report skips a broken line', async () => {
	const { store, file } = await setup();

	await store.append(line({ projectId: 'first' }));
	await appendFile(
		file,
		[
			'{"at":"2026-12-03T11:00:00.000Z","job":"capt',
			'not json at all',
			JSON.stringify({ ...line(), job: 'chat' }),
			JSON.stringify({ ...line(), at: 'yesterday' }),
			JSON.stringify({ ...line(), outcome: 'great' }),
			JSON.stringify({ ...line(), models: { sonnet: { input: 'many' } } }),
			JSON.stringify({ ...line(), projectId: 7 }),
			'null',
			'',
		].join('\n')
	);
	await appendFile(file, `${JSON.stringify(line({ projectId: 'second', planEnd: plan(0.3, today) }))}\n`);

	const report = await store.report(7);

	assert.deepEqual(report.runs.map((run) => run.projectId).sort(), ['first', 'second']);
	assert.equal(report.byJob.capture.runs, 2);

	// The next write keeps the good lines and leaves the broken ones behind.
	await store.append(line({ projectId: 'third' }));
	assert.equal((await readFile(file, 'utf8')).trim().split('\n').length, 3);
});

test('a line with odd plan values is read without them', async () => {
	const { store, file } = await setup();

	await writeFile(
		file,
		`${JSON.stringify({ ...line(), planStart: { fiveHour: { utilization: 7 } }, planEnd: 'full' })}\n`
	);

	const [run] = (await store.report(7)).runs;

	assert.deepEqual([run?.planStart, run?.planEnd, run?.share], [null, null, null]);
});

test('report gives runs newest first, at most 200', async () => {
	const { store, file } = await setup();
	const lines = Array.from({ length: 205 }, (_, index) =>
		line({ at: new Date(Date.parse(daysAgo(1)) + index * 1000).toISOString(), turns: index })
	);

	await writeFile(file, `${lines.map((item) => JSON.stringify(item)).join('\n')}\n`);

	const report = await store.report(7);

	assert.equal(report.runs.length, 200);
	assert.equal(report.runs[0]?.turns, 204);
	assert.equal(report.runs.at(-1)?.turns, 5);
	// The totals still count every run.
	assert.equal(report.byJob.capture.runs, 205);
});

test("a run's share comes from its first and last plan values", async () => {
	const { store } = await setup();

	await store.append(line({ at: daysAgo(0.3), planStart: plan(0.1, today), planEnd: plan(0.163, today) }));
	await store.append(line({ at: daysAgo(0.2), planStart: plan(0.3, today), planEnd: plan(0.2, today) }));
	await store.append(
		line({ at: daysAgo(0.1), planStart: plan(0.9, today), planEnd: plan(0.1, today, '2026-12-03T20:00:00.000Z') })
	);
	await store.append(line({ planStart: plan(0.1, today), planEnd: null }));

	assert.deepEqual(
		(await store.report(7)).runs.map((run) => run.share),
		[null, null, 0, 6.3]
	);
});

test("a line's own share wins over the one worked out from its plan values", async () => {
	const { store } = await setup();

	// The window reset mid-run: the first and last values say nothing, but the tracker kept the share so far.
	await store.append(
		line({
			at: daysAgo(0.2),
			planStart: plan(0.9, today),
			planEnd: plan(0.1, today, '2026-12-03T20:00:00.000Z'),
			share: 11.5,
		})
	);
	await store.append(line({ at: daysAgo(0.1), planStart: plan(0.1, today), planEnd: plan(0.163, today), share: null }));

	assert.deepEqual(
		(await store.report(7)).runs.map((run) => run.share),
		[null, 11.5]
	);
});

test('a share that is not a number is ignored, and the plan values decide', async () => {
	const { store, file } = await setup();

	await writeFile(
		file,
		`${JSON.stringify({ ...line({ planStart: plan(0.1, today), planEnd: plan(0.2, today) }), share: 'lots' })}\n`
	);
	assert.deepEqual(
		(await store.report(7)).runs.map((run) => run.share),
		[10]
	);
});

test('latestPlan is the newest plan value in the log', async () => {
	const { store } = await setup();

	assert.equal(await store.latestPlan(), null);
	await store.append(line({ at: daysAgo(2), planEnd: plan(0.2, daysAgo(2)) }));
	await store.append(line({ at: daysAgo(1), planEnd: plan(0.6, daysAgo(1)) }));
	await store.append(line({ planEnd: null }));

	assert.equal((await store.latestPlan())?.fiveHour?.utilization, 0.6);
	assert.equal((await store.report(7)).plan?.fiveHour?.utilization, 0.6);
});

test('the log holds no prompt text', async () => {
	const { store, file } = await setup();
	const hub = createUsageHub({
		settings: async () => defaultSettings,
		store,
		emitLive: () => {},
		emitWarning: () => {},
		notify: () => {},
		now: () => today,
	});
	const run = await hub.start({ job: 'scan', projectId: 'project-a', projectName: 'SECRET-NAME', cancel: () => {} });
	const claude: RunClaude = async (_args, options) => {
		const result = resultLine({
			model: 'sonnet',
			input: 100,
			output: 20,
			costUsd: 0.05,
			turns: 2,
			structured: { answer: 'SECRET-ANSWER' },
		});

		options.onLine?.(planLine({ five: 0.2 }));
		options.onLine?.(JSON.stringify({ type: 'user', message: { content: 'SECRET-PROMPT in /Users/someone/repo' } }));
		options.onLine?.(assistantLine({ input: 100, output: 20 }));
		options.onLine?.(result);

		return { ok: true, code: 0, stderr: '', stdout: result };
	};

	await run.wrap(claude)(['-p', 'SECRET-PROMPT', '--model', 'sonnet'], {
		cwd: '/Users/someone/SECRET-REPO',
		signal: new AbortController().signal,
	});
	await run.finish('done');

	const text = await readFile(file, 'utf8');

	assert.ok(!text.includes('SECRET'), text);
	assert.ok(!text.includes('/Users/'), text);
	assert.deepEqual(Object.keys(JSON.parse(text.trim())).sort(), [
		'at',
		'durationMs',
		'job',
		'models',
		'outcome',
		'planEnd',
		'planStart',
		'projectId',
		'share',
		'turns',
	]);
});

test("a log that can't be read is never written over, and the report says so", async () => {
	const { file, store } = await setup();

	// A folder where the file should be: reading it fails with something other than "no such file".
	await mkdir(file);

	await assert.rejects(store.append(line()));
	await assert.rejects(store.report(7));
	await assert.rejects(store.latestPlan());
	assert.equal((await stat(file)).isDirectory(), true);
});

test('usage store: a log line for the figma job is kept', async () => {
	const { store } = await setup();

	await store.append(line({ job: 'figma', models: { haiku: used(500, 100, 0.02) } }));

	const report = await store.report(7);

	assert.deepEqual(report.byJob.figma, { runs: 1, tokens: 600, costUsd: 0.02 });
	assert.equal(report.runs[0]?.job, 'figma');
});
