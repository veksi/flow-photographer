import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { FlowList, ScanEvent } from '../shared/types.ts';
import { createProjectStore } from './projects.ts';
import type { RunResult } from './run.ts';
import { accessValues, screenKinds } from '../shared/types.ts';
import { createFlowStore, maxFlows, maxScreens } from './flows.ts';
import type { ProbeResult } from './probe.ts';
import { accessFromProbe, createScanManager, scanArgs } from './scan.ts';

const answer = (flows: object[]): RunResult => ({
	ok: true,
	code: 0,
	stderr: '',
	stdout: JSON.stringify({ structured_output: { flows } }),
});

test('scanArgs runs Claude read-only, without env files, and passes the existing ids', () => {
	const args = scanArgs(
		{
			scannedAt: null,
			dismissed: ['old'],
			flows: [
				{
					id: 'log-in',
					name: 'Log in',
					start: '/login',
					access: 'logged-out',
					accessFrom: 'scan',
					origin: 'scan',
					edited: false,
					missing: false,
					state: 'active',
					hiddenAt: null,
					addedAt: null,
					screens: [
						{ id: 'form', name: 'Form', kind: 'page', origin: 'scan', edited: false, missing: false, deleted: false },
					],
				},
			],
		},
		[]
	);
	const after = (flag: string) => args[args.indexOf(flag) + 1];

	assert.equal(args[0], '-p');
	assert.equal(after('--tools'), 'Read,Grep,Glob');
	assert.equal(after('--permission-mode'), 'dontAsk');
	assert.equal(after('--output-format'), 'json');
	// Only the designer's own settings: hooks and settings in the scanned repo must not run.
	assert.equal(after('--setting-sources'), 'user');
	assert.ok(args.includes('--strict-mcp-config'));
	assert.ok(args.includes('--no-session-persistence'));

	const deny = JSON.parse(String(after('--settings'))).permissions.deny;

	for (const rule of ['Read(**/.env)', 'Read(**/.env.*)', 'Grep(**/.env)', 'Grep(**/.env.*)']) {
		assert.ok(deny.includes(rule), rule);
	}

	const flow = JSON.parse(String(after('--json-schema'))).properties.flows.items.properties;

	// The schema and the prompt state the same values and limits the store checks.
	assert.deepEqual(flow.access.enum, [...accessValues]);
	assert.deepEqual(flow.screens.items.properties.kind.enum, [...screenKinds]);
	assert.ok(String(args[1]).includes(`at most ${maxFlows} flows and ${maxScreens} screens per flow`));
	assert.match(String(args[1]), /"log-in"/);
	assert.match(String(args[1]), /"form"/);
	assert.match(String(args[1]), /Never open \.env files/);
});

const emptyList: FlowList = { scannedAt: null, dismissed: [], flows: [] };

test('scanArgs adds a hint for each stack and nothing for the others', () => {
	const prompt = (stacks: Parameters<typeof scanArgs>[1]) => String(scanArgs(emptyList, stacks)[1]);
	const others = /middleware\.ts|vue-router|createBrowserRouter|definePageMeta/;

	assert.match(prompt(['angular']), /This project uses Angular\./);
	assert.match(prompt(['angular']), /canActivate/);
	assert.doesNotMatch(prompt(['angular']), others);
	assert.match(prompt(['next', 'vue']), /middleware\.ts/);
	assert.match(prompt(['next', 'vue']), /vue-router/);
	assert.doesNotMatch(prompt([]), /^This project uses/m);
});

test('accessFromProbe tells a login flow from one behind the login', () => {
	const probe = (url: string, loginPage: boolean) => ({
		ok: true as const,
		loginPage,
		url,
		origin: new URL(url).origin,
		state: { cookies: [], origins: [] },
	});

	assert.equal(accessFromProbe('https://e.com/offers', probe('https://e.com/login?next=/offers', true)), 'logged-in');
	assert.equal(accessFromProbe('https://e.com/login', probe('https://e.com/login', true)), 'logged-out');
	assert.equal(accessFromProbe('https://e.com/about', probe('https://e.com/about', false)), 'logged-out');
	assert.equal(accessFromProbe('https://e.com/x', { ok: false, message: 'down' }), 'unknown');
});

async function setup(overrides: Partial<Parameters<typeof createScanManager>[0]> = {}) {
	const root = await mkdtemp(path.join(tmpdir(), 'flow-scan-'));
	const dataDir = path.join(root, 'data');
	const repo = path.join(root, 'repo');

	await mkdir(dataDir);
	await mkdir(repo);

	const projects = createProjectStore({ dataDir, picturesDir: root });
	const flows = createFlowStore({ dataDir });
	const saved = await projects.save({ name: 'Shop', testAddress: 'https://example.com', appRepo: repo });

	assert.ok(saved.ok);

	const events: ScanEvent[] = [];
	const calls: { command: string; args: string[]; cwd?: string }[] = [];
	/** One per access check: the addresses it looked at, and whether it was closed. */
	const probers: { probed: string[]; closed: boolean }[] = [];
	const manager = createScanManager({
		projects,
		flows,
		emit: (event) => events.push(event),
		runClaude: async (args, options) => {
			calls.push({ command: 'claude', args, cwd: options.cwd });

			return answer([
				{ id: 'log-in', name: 'Log in', start: '/login', access: 'unknown', screens: [] },
				{ id: 'offers', name: 'Offers', start: '/offers', access: 'logged-in', screens: [] },
			]);
		},
		detect: async () => [],
		createProber: () => {
			const prober = { probed: [] as string[], closed: false };

			probers.push(prober);

			return {
				probe: async ({ url }): Promise<ProbeResult> => {
					prober.probed.push(url);

					return { ok: true, loginPage: true, url, origin: new URL(url).origin, state: { cookies: [], origins: [] } };
				},
				close: async () => {
					prober.closed = true;
				},
			};
		},
		...overrides,
	});

	return { project: saved.project, projects, flows, events, calls, probers, manager };
}

test('a scan runs Claude in the app repo, saves the flows and checks unknown access', async () => {
	const { project, flows, events, calls, manager } = await setup();

	await manager.start(project.id);

	assert.equal(calls[0]?.cwd, project.appRepo);
	assert.deepEqual(
		events.map((e) => e.state),
		['detecting', 'scanning', 'checking', 'done']
	);
	assert.match(String(events.at(-1)?.message), /2 flows/);

	const list = await flows.get(project.id);
	const login = list.flows.find((f) => f.id === 'log-in');

	// The login page loads as itself, without a redirect: a flow for logged-out users.
	assert.equal(login?.access, 'logged-out');
	assert.equal(login?.accessFrom, 'check');
	assert.equal(list.flows.find((f) => f.id === 'offers')?.accessFrom, 'scan');
});

test('the access check looks at every unknown flow with one browser, and closes it', async () => {
	const { project, probers, manager } = await setup({
		runClaude: async () =>
			answer([
				{ id: 'log-in', name: 'Log in', start: '/login', access: 'unknown', screens: [] },
				{ id: 'offers', name: 'Offers', start: '/offers', access: 'unknown', screens: [] },
				{ id: 'about', name: 'About', start: '/about', access: 'logged-out', screens: [] },
			]),
	});

	await manager.start(project.id);

	assert.deepEqual(probers, [{ probed: ['https://example.com/login', 'https://example.com/offers'], closed: true }]);
});

test('cancelling during the access check closes its browser at once', async () => {
	let looking: () => void = () => undefined;
	const reachedCheck = new Promise<void>((resolve) => {
		looking = resolve;
	});
	let closed = false;
	let endLook: (result: ProbeResult) => void = () => undefined;
	const { project, events, manager } = await setup({
		createProber: () => ({
			// A look that only ends when the browser is closed under it.
			probe: () =>
				new Promise<ProbeResult>((resolve) => {
					endLook = resolve;
					looking();
				}),
			close: async () => {
				closed = true;
				endLook({ ok: false, message: 'Browser closed.' });
			},
		}),
	});
	const scan = manager.start(project.id);

	await reachedCheck;
	manager.cancel();
	await scan;

	assert.equal(closed, true);
	assert.equal(events.at(-1)?.state, 'cancelled');
});

test('a scan needs an app repo', async () => {
	const { project, projects, events, calls, manager } = await setup();
	const saved = await projects.save({
		id: project.id,
		name: 'Shop',
		testAddress: 'https://example.com',
		appRepo: null,
	});

	assert.ok(saved.ok);
	await manager.start(project.id);
	assert.equal(calls.length, 0);
	assert.equal(events.at(-1)?.state, 'failed');
	assert.match(String(events.at(-1)?.message), /app repo/);
});

test('a failed Claude run is reported and saves nothing', async () => {
	const { project, flows, events, manager } = await setup({
		runClaude: async () => ({ ok: false, code: 1, stdout: '', stderr: 'Error: not logged in\n' }),
	});

	await manager.start(project.id);
	assert.equal(events.at(-1)?.state, 'failed');
	assert.match(String(events.at(-1)?.message), /not logged in/);
	assert.equal((await flows.get(project.id)).scannedAt, null);
});

test('one scan at a time, and cancel stops it', async () => {
	let finish: (value: RunResult) => void = () => undefined;
	let seenSignal: AbortSignal | undefined;
	let reachedClaude: () => void = () => undefined;
	const claudeStarted = new Promise<true>((resolve) => {
		reachedClaude = () => resolve(true);
	});
	const { project, events, manager } = await setup({
		runClaude: (_args, options) => {
			seenSignal = options.signal;
			reachedClaude();

			return new Promise((resolve) => {
				finish = resolve;
				options.signal?.addEventListener('abort', () => resolve({ ok: false, code: null, stdout: '', stderr: '' }));
			});
		},
	});

	const first = manager.start(project.id);

	await manager.start(project.id);
	assert.match(String(events.find((e) => e.state === 'failed')?.message), /already running/);
	assert.equal(manager.runningProjectId(), project.id);
	// A scan that ends without reaching Claude fails the test here, instead of hanging it.
	assert.equal(await Promise.race([claudeStarted, first.then(() => false)]), true, 'the scan never reached Claude');
	manager.cancel();
	await first;
	assert.equal(seenSignal?.aborted, true);
	assert.equal(events.at(-1)?.state, 'cancelled');
	assert.equal(manager.runningProjectId(), null);
	finish({ ok: true, code: 0, stdout: '', stderr: '' });
});

test('a scan checks the stack first, saves it, and passes it to Claude', async () => {
	const { project, projects, events, calls, manager } = await setup({ detect: async () => ['nuxt'] });

	await manager.start(project.id);

	assert.deepEqual(
		events.map((e) => e.state),
		['detecting', 'scanning', 'checking', 'done']
	);
	assert.equal(events[0]?.message, 'Checking the stack…');
	assert.deepEqual((await projects.get(project.id))?.stacks, ['nuxt']);
	assert.match(String(calls[0]?.args[1]), /definePageMeta/);
});

test('a failed stack check counts as no stack and the scan goes on', async () => {
	const { project, projects, events, calls, manager } = await setup({
		detect: async () => {
			throw new Error('unreadable');
		},
	});

	await manager.start(project.id);

	assert.equal(events.at(-1)?.state, 'done');
	assert.equal(calls.length, 1);
	assert.deepEqual((await projects.get(project.id))?.stacks, []);
});

test('cancelling while the stack is checked stops before Claude runs', async () => {
	let release: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	let reachedDetect: () => void = () => undefined;
	const detectStarted = new Promise<true>((resolve) => {
		reachedDetect = () => resolve(true);
	});
	const { project, events, calls, manager } = await setup({
		detect: async () => {
			reachedDetect();
			await gate;

			return [];
		},
	});
	const scan = manager.start(project.id);

	// A scan that ends without reaching the stack check fails the test here, instead of hanging it.
	assert.equal(await Promise.race([detectStarted, scan.then(() => false)]), true, 'the scan never checked the stack');
	manager.cancel();
	release();
	await scan;

	assert.equal(events.at(-1)?.state, 'cancelled');
	assert.equal(calls.length, 0);
});
