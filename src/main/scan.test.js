import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createFlowStore } from './flows.js';
import { createProjectStore } from './projects.ts';
import { accessFromProbe, createScanManager, scanArgs } from './scan.js';

/** @typedef {import('../shared/types.ts').ScanEvent} ScanEvent */
/** @typedef {import('./run.ts').RunResult} RunResult */

const answer = (/** @type {object[]} */ flows) =>
	/** @type {RunResult} */ ({
		ok: true,
		code: 0,
		stderr: '',
		stdout: JSON.stringify({ structured_output: { flows } }),
	});

test('scanArgs runs Claude read-only, without env files, and passes the existing ids', () => {
	const args = scanArgs({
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
				screens: [{ id: 'form', name: 'Form', kind: 'page', origin: 'scan', edited: false, missing: false }],
			},
		],
	});
	const after = (/** @type {string} */ flag) => args[args.indexOf(flag) + 1];

	assert.equal(args[0], '-p');
	assert.equal(after('--tools'), 'Read,Grep,Glob');
	assert.equal(after('--permission-mode'), 'dontAsk');
	assert.equal(after('--output-format'), 'json');
	assert.ok(args.includes('--strict-mcp-config'));
	assert.ok(args.includes('--no-session-persistence'));

	const deny = JSON.parse(String(after('--settings'))).permissions.deny;

	for (const rule of ['Read(**/.env)', 'Read(**/.env.*)', 'Grep(**/.env)', 'Grep(**/.env.*)']) {
		assert.ok(deny.includes(rule), rule);
	}
	assert.ok(JSON.parse(String(after('--json-schema'))).properties.flows);
	assert.match(String(args[1]), /"log-in"/);
	assert.match(String(args[1]), /"form"/);
	assert.match(String(args[1]), /Never open \.env files/);
});

test('accessFromProbe tells a login flow from one behind the login', () => {
	const probe = (/** @type {string} */ url, /** @type {boolean} */ loginPage) => ({
		ok: /** @type {const} */ (true),
		loginPage,
		url,
		origin: new URL(url).origin,
		state: {},
	});

	assert.equal(accessFromProbe('https://e.com/offers', probe('https://e.com/login?next=/offers', true)), 'logged-in');
	assert.equal(accessFromProbe('https://e.com/login', probe('https://e.com/login', true)), 'logged-out');
	assert.equal(accessFromProbe('https://e.com/about', probe('https://e.com/about', false)), 'logged-out');
	assert.equal(accessFromProbe('https://e.com/x', { ok: false, message: 'down' }), 'unknown');
});

async function setup(/** @type {Partial<Parameters<typeof createScanManager>[0]>} */ overrides = {}) {
	const root = await mkdtemp(path.join(tmpdir(), 'flow-scan-'));
	const dataDir = path.join(root, 'data');
	const repo = path.join(root, 'repo');

	await mkdir(dataDir);
	await mkdir(repo);

	const projects = createProjectStore({ dataDir, picturesDir: root });
	const flows = createFlowStore({ dataDir });
	const saved = await projects.save({ name: 'Shop', testAddress: 'https://example.com', appRepo: repo });

	assert.ok(saved.ok);

	/** @type {ScanEvent[]} */
	const events = [];
	/** @type {{ command: string, args: string[], cwd?: string }[]} */
	const calls = [];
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
		probe: async ({ url }) => ({ ok: true, loginPage: true, url, origin: new URL(url).origin, state: {} }),
		...overrides,
	});

	return { project: saved.project, projects, flows, events, calls, manager };
}

test('a scan runs Claude in the app repo, saves the flows and checks unknown access', async () => {
	const { project, flows, events, calls, manager } = await setup();

	await manager.start(project.id);

	assert.equal(calls[0]?.cwd, project.appRepo);
	assert.deepEqual(
		events.map((e) => e.state),
		['scanning', 'checking', 'done']
	);
	assert.match(String(events.at(-1)?.message), /2 flows/);

	const list = await flows.get(project.id);
	const login = list.flows.find((f) => f.id === 'log-in');

	// The login page loads as itself, without a redirect: a flow for logged-out users.
	assert.equal(login?.access, 'logged-out');
	assert.equal(login?.accessFrom, 'check');
	assert.equal(list.flows.find((f) => f.id === 'offers')?.accessFrom, 'scan');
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
	/** @type {(value: RunResult) => void} */
	let finish = () => undefined;
	/** @type {AbortSignal | undefined} */
	let seenSignal;
	const { project, events, manager } = await setup({
		runClaude: (_args, options) => {
			seenSignal = options.signal;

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
	while (!seenSignal) await new Promise((resolve) => setTimeout(resolve, 10));
	manager.cancel();
	await first;
	assert.equal(seenSignal?.aborted, true);
	assert.equal(events.at(-1)?.state, 'cancelled');
	assert.equal(manager.runningProjectId(), null);
	finish({ ok: true, code: 0, stdout: '', stderr: '' });
});
