import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { FlowList, ScanEvent } from '../shared/types.ts';
import { createProjectStore } from './projects.ts';
import type { RunResult } from './run.ts';
import { accessValues, screenKinds } from '../shared/types.ts';
import { createFlowStore } from './flows.ts';
import { maxStoredFlows, maxStoredScreens } from './merge-scan.ts';
import type { ProbeResult } from './probe.ts';
import { flowKey, screenKey } from './merge-scan.ts';
import { accessFromProbe, createScanManager, doneMessage, scanArgs } from './scan.ts';
import { defaultSettings } from '../shared/settings-defaults.ts';
import { assistantLine, fiveHourReset, planLine, resultLine } from './testing/streams.ts';
import { memoryHub, noUsage } from './testing/usage.ts';
import { limitText, stopText } from './usage.ts';

const answer = (flows: object[], sharedFiles?: string[]): RunResult => ({
	ok: true,
	code: 0,
	stderr: '',
	stdout: JSON.stringify({ structured_output: { flows, sharedFiles } }),
});

/** The folders every scan denies in these tests. */
const dataFolders = ['/tmp/data'];

test('scanArgs runs Claude read-only, without env files, and passes the existing ids', () => {
	const args = scanArgs(
		{
			scannedAt: null,
			dismissed: ['old'],
			conflicts: [],
			resolved: [],
			sharedFiles: [],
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
					files: [],
					notes: '',
					screens: [
						{ id: 'form', name: 'Form', kind: 'page', origin: 'scan', edited: false, missing: false, deleted: false },
					],
				},
			],
		},
		[],
		dataFolders,
		'sonnet'
	);
	const after = (flag: string) => args[args.indexOf(flag) + 1];

	assert.equal(args[0], '-p');
	assert.equal(after('--tools'), 'Read,Grep,Glob');
	assert.equal(after('--permission-mode'), 'dontAsk');
	assert.equal(after('--output-format'), 'stream-json');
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
	assert.ok(String(args[1]).includes(`at most ${maxStoredFlows} flows and ${maxStoredScreens} screens per flow`));
	assert.match(String(args[1]), /"log-in"/);
	assert.match(String(args[1]), /"form"/);
	assert.match(String(args[1]), /Never open \.env files/);

	// A flow or screen may name the hidden item it duplicates; the answer needs both parts of it.
	const similar = { type: 'object', properties: { id: { type: 'string' }, reason: { type: 'string' } } };
	const schemaFlow = JSON.parse(String(after('--json-schema'))).properties.flows.items;

	assert.deepEqual(flow.similarTo, { ...similar, required: ['id', 'reason'] });
	assert.deepEqual(flow.screens.items.properties.similarTo, { ...similar, required: ['id', 'reason'] });
	assert.ok(!schemaFlow.required.includes('similarTo'));
	assert.ok(!flow.screens.items.required.includes('similarTo'));
	assert.match(String(args[1]), /similarTo/);
});

const emptyList: FlowList = {
	scannedAt: null,
	dismissed: [],
	flows: [],
	conflicts: [],
	resolved: [],
	sharedFiles: [],
};

test('the scan asks for files per flow and for sharedFiles', () => {
	const args = scanArgs(emptyList, [], dataFolders, 'sonnet');
	const schema = JSON.parse(String(args[args.indexOf('--json-schema') + 1]));
	const paths = { type: 'array', items: { type: 'string' }, maxItems: 30 };
	const prompt = String(args[1]);

	assert.deepEqual(schema.properties.flows.items.properties.files, paths);
	assert.ok(schema.properties.flows.items.required.includes('files'));
	assert.deepEqual(schema.properties.sharedFiles, paths);
	assert.ok(schema.required.includes('sharedFiles'));
	assert.ok(schema.required.includes('flows'));
	assert.match(prompt, /files/);
	assert.match(prompt, /sharedFiles/);
	assert.match(prompt, /route config/);
	assert.match(prompt, /package\.json/);
});

test('a scan saves the files of each flow and the shared files', async () => {
	const { project, flows, manager } = await setup({
		runClaude: async () =>
			answer(
				[
					{
						id: 'offers',
						name: 'Offers',
						start: '/offers',
						access: 'logged-in',
						files: ['src/offers.tsx'],
						screens: [],
					},
				],
				['src/theme.ts', 'package.json']
			),
	});

	await manager.start(project.id);

	const list = await flows.get(project.id);

	assert.deepEqual(list.flows[0]?.files, ['src/offers.tsx']);
	assert.deepEqual(list.sharedFiles, ['src/theme.ts', 'package.json']);
});

test('a failed scan keeps files and sharedFiles', async () => {
	const { project, flows, manager } = await setup({
		runClaude: async () => ({ ok: false, code: 1, stdout: '', stderr: 'Error: not logged in\n' }),
	});

	await flows.applyScan(
		project.id,
		[{ id: 'offers', name: 'Offers', start: '/offers', access: 'logged-in', files: ['src/offers.tsx'], screens: [] }],
		'2026-11-27T10:00:00.000Z',
		['src/theme.ts']
	);

	const before = await flows.get(project.id);

	await manager.start(project.id);
	assert.deepEqual(await flows.get(project.id), before);
	assert.deepEqual(before.sharedFiles, ['src/theme.ts']);
	assert.deepEqual(before.flows[0]?.files, ['src/offers.tsx']);
});

test('the prompt lists hidden flows and deleted screens, and says not to return them', () => {
	const screen = { origin: 'scan', edited: false, missing: false } as const;
	const flow = {
		start: '/x',
		access: 'unknown',
		accessFrom: 'scan',
		origin: 'scan',
		edited: false,
		missing: false,
		hiddenAt: null,
		addedAt: null,
		files: [] as string[],
		notes: '',
	} as const;
	const prompt = String(
		scanArgs(
			{
				scannedAt: null,
				dismissed: ['old'],
				conflicts: [],
				resolved: [],
				sharedFiles: [],
				flows: [
					{
						...flow,
						id: 'kept',
						name: 'Kept',
						state: 'ignored',
						screens: [
							{ ...screen, id: 'a', name: 'A', kind: 'page', deleted: false },
							{ ...screen, id: 'b', name: 'B', kind: 'page', deleted: true },
						],
					},
					{ ...flow, id: 'gone', name: 'Gone', state: 'deleted', screens: [] },
				],
			},
			[],
			dataFolders,
			'sonnet'
		)[1]
	);
	const existing = JSON.parse(prompt.split('Existing list (JSON):\n')[1]?.split('\n')[0] ?? 'null');

	assert.deepEqual(
		existing.map((f: { id: string; state: string }) => [f.id, f.state]),
		[
			['kept', 'ignored'],
			['gone', 'deleted'],
		]
	);
	assert.deepEqual(
		existing[0].screens.map((s: { id: string; deleted: boolean }) => [s.id, s.deleted]),
		[
			['a', false],
			['b', true],
		]
	);
	assert.match(prompt, /ignored or deleted/);
	assert.match(prompt, /\["old"\]/);
});

test('the prompt lists refused and pending items with their ids, and says to reuse them', () => {
	const pending: FlowList['conflicts'][number] = {
		id: flowKey('pay-2', '/pay/new/'),
		kind: 'flow',
		item: { id: 'pay-2', name: 'Pay', start: '/pay/new/', access: 'unknown', screens: [] },
		hiddenId: 'pay',
		reason: 'Same flow.',
		from: 'claude',
	};
	const list: FlowList = {
		...emptyList,
		conflicts: [pending],
		resolved: [flowKey('sign-2', '/sign/new'), screenKey('checkout', 'no-items', ' Empty Cart ')],
	};
	const args = scanArgs(list, [], dataFolders, 'sonnet');
	const prompt = String(args[1]);
	const remembered = JSON.parse(prompt.split('Remembered items (JSON):\n')[1]?.split('\n')[0] ?? 'null');

	assert.deepEqual(remembered, {
		refused: [
			{ kind: 'flow', id: 'sign-2', start: '/sign/new' },
			{ kind: 'screen', flowId: 'checkout', id: 'no-items', name: 'empty cart' },
		],
		pending: [{ kind: 'flow', id: 'pay-2', start: '/pay/new' }],
	});
	assert.match(prompt, /return it with exactly the id listed below/);

	// The arguments that keep the scan read-only are the same as for an empty list.
	const plain = scanArgs(emptyList, [], dataFolders, 'sonnet');

	assert.deepEqual(
		args.filter((_, i) => i !== 1),
		plain.filter((_, i) => i !== 1)
	);
	assert.doesNotMatch(String(plain[1]), /Remembered items/);
});

test('doneMessage says what the scan added', () => {
	const message = (flows: number, screens: number, leftOut: number, conflicts: number, firstScan: boolean) =>
		doneMessage({ flows, screens, leftOut, conflicts }, firstScan);

	assert.equal(message(6, 0, 0, 0, true), 'Found 6 flows.');
	assert.equal(message(1, 0, 0, 0, true), 'Found 1 flow.');
	assert.equal(message(2, 3, 0, 0, false), 'Found 2 new flows and 3 new screens.');
	assert.equal(message(1, 0, 0, 0, false), 'Found 1 new flow.');
	assert.equal(message(0, 1, 0, 0, false), 'Found 1 new screen.');
	assert.equal(message(0, 0, 0, 0, false), 'Nothing new.');
	assert.equal(message(1, 0, 3, 0, false), 'Found 1 new flow. The list is full, so 3 flows were left out.');
	assert.equal(message(0, 0, 1, 0, false), 'Nothing new. The list is full, so 1 flow was left out.');
	assert.equal(message(0, 0, 0, 2, false), 'Nothing new. 2 possible duplicates to review.');
	assert.equal(message(1, 0, 0, 1, false), 'Found 1 new flow. 1 possible duplicate to review.');
});

test('scanArgs adds a hint for each stack and nothing for the others', () => {
	const prompt = (stacks: Parameters<typeof scanArgs>[1]) =>
		String(scanArgs(emptyList, stacks, dataFolders, 'sonnet')[1]);
	const others = /middleware\.ts|vue-router|createBrowserRouter|definePageMeta/;

	assert.match(prompt(['angular']), /This project uses Angular\./);
	assert.match(prompt(['angular']), /canActivate/);
	assert.doesNotMatch(prompt(['angular']), others);
	assert.match(prompt(['next', 'vue']), /middleware\.ts/);
	assert.match(prompt(['next', 'vue']), /vue-router/);
	assert.doesNotMatch(prompt([]), /^This project uses/m);
});

const probe = (url: string, loginPage: boolean) => ({
	ok: true as const,
	loginPage,
	url,
	origin: new URL(url).origin,
	state: { cookies: [], origins: [] },
});

test('accessFromProbe tells a login flow from one behind the login', () => {
	assert.equal(accessFromProbe('https://e.com/offers', probe('https://e.com/login?next=/offers', true)), 'logged-in');
	assert.equal(accessFromProbe('https://e.com/login', probe('https://e.com/login', true)), 'logged-out');
	assert.equal(accessFromProbe('https://e.com/about', probe('https://e.com/about', false)), 'logged-out');
	assert.equal(accessFromProbe('https://e.com/x', { ok: false, message: 'down' }), 'unknown');
});

test('a login page reached from http://example.com/login at https://www.example.com/login/ is the login itself', () => {
	assert.equal(
		accessFromProbe('http://example.com/login', probe('https://www.example.com/login/', true)),
		'logged-out'
	);
});

test('a redirect from /offers to /login on www is behind the login', () => {
	assert.equal(accessFromProbe('http://example.com/offers', probe('https://www.example.com/login', true)), 'logged-in');
});

test('a login page on another host is behind the login', () => {
	assert.equal(accessFromProbe('https://example.com/offers', probe('https://other.example/offers', true)), 'logged-in');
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
		dataDir,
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
		settings: async () => defaultSettings,
		usage: noUsage,
		...overrides,
	});

	return { project: saved.project, projects, flows, dataDir, events, calls, probers, manager };
}

test('a scan runs Claude in the app repo, saves the flows and checks unknown access', async () => {
	const { project, flows, events, calls, manager } = await setup();

	await manager.start(project.id);

	assert.equal(calls[0]?.cwd, project.appRepo);
	assert.deepEqual(
		events.map((e) => e.state),
		['detecting', 'scanning', 'checking', 'done']
	);
	assert.equal(events.at(-1)?.message, 'Found 2 flows.');

	const list = await flows.get(project.id);
	const login = list.flows.find((f) => f.id === 'log-in');

	// The login page loads as itself, without a redirect: a flow for logged-out users.
	assert.equal(login?.access, 'logged-out');
	assert.equal(login?.accessFrom, 'check');
	assert.equal(list.flows.find((f) => f.id === 'offers')?.accessFrom, 'scan');
});

test('the access check stores a flow whose id is a name from Object.prototype under its own id', async () => {
	const { project, flows, manager } = await setup({
		runClaude: async () =>
			answer([
				{ id: 'constructor', name: 'Constructor', start: '/login', access: 'unknown', screens: [] },
				{ id: 'offers', name: 'Offers', start: '/offers', access: 'logged-in', screens: [] },
			]),
	});

	await manager.start(project.id);

	const list = await flows.get(project.id);

	// Made ids never take such a name, so the flow is stored as constructor-2.
	assert.deepEqual(
		list.flows.map((flow) => [flow.id, flow.access, flow.accessFrom]),
		[
			['constructor-2', 'logged-out', 'check'],
			['offers', 'logged-in', 'scan'],
		]
	);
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

test('checkAccess opens no page for a flow whose stored start is //other.example/x', async () => {
	const { project, dataDir, probers, manager } = await setup({
		runClaude: async () => answer([{ id: 'about', name: 'About', start: '/about', access: 'unknown', screens: [] }]),
	});
	const away = {
		id: 'away',
		name: 'Away',
		start: '//other.example/x',
		access: 'unknown',
		accessFrom: 'scan',
		origin: 'designer',
		edited: false,
		missing: false,
		state: 'active',
		hiddenAt: null,
		addedAt: null,
		files: [],
		screens: [],
	};

	// A list from before the start was checked: the designer's own flow, so a scan does not mark it missing.
	await mkdir(path.join(dataDir, 'flows'));
	await writeFile(path.join(dataDir, 'flows', `${project.id}.json`), JSON.stringify({ ...emptyList, flows: [away] }));
	await manager.start(project.id);

	assert.deepEqual(
		probers.map((p) => p.probed),
		[['https://example.com/about']]
	);
});

test('the access check skips ignored and deleted flows', async () => {
	const { project, flows, probers, manager } = await setup({
		runClaude: async () =>
			answer([
				{ id: 'help', name: 'Help', start: '/help', access: 'unknown', screens: [] },
				{ id: 'terms', name: 'Terms', start: '/terms', access: 'unknown', screens: [] },
				{ id: 'about', name: 'About', start: '/about', access: 'unknown', screens: [] },
			]),
	});
	const unknown = (id: string) => ({ id, name: id, start: `/${id}`, access: 'unknown' as const, screens: [] });
	const { list } = await flows.applyScan(project.id, [unknown('help'), unknown('terms')], '2026-11-27T10:00:00.000Z');
	const [help, terms] = list.flows;

	assert.ok(help && terms);

	const edit = (flow: typeof help, state: 'ignored' | 'deleted') => ({
		id: flow.id,
		name: flow.name,
		start: flow.start,
		access: flow.access,
		state,
		screens: [],
	});

	assert.ok((await flows.saveEdits(project.id, [edit(help, 'ignored'), edit(terms, 'deleted')])).ok);
	await manager.start(project.id);

	assert.deepEqual(
		probers.map((p) => p.probed),
		[['https://example.com/about']]
	);
});

test('a second scan with nothing new says so', async () => {
	const { project, events, manager } = await setup();

	await manager.start(project.id);
	assert.equal(events.at(-1)?.message, 'Found 2 flows.');
	await manager.start(project.id);
	assert.equal(events.at(-1)?.message, 'Nothing new.');
});

test('a scan with a suspected duplicate says so', async () => {
	const logIn = { id: 'log-in', name: 'Log in', start: '/login', access: 'unknown', screens: [] };
	const answers = [
		[logIn],
		[
			logIn,
			{
				id: 'sign-in',
				name: 'Sign in',
				start: '/sign-in',
				access: 'unknown',
				screens: [],
				similarTo: { id: 'log-in', reason: 'The same page.' },
			},
		],
	];
	const { project, flows, events, manager } = await setup({ runClaude: async () => answer(answers.shift() ?? []) });

	await manager.start(project.id);

	const [first] = (await flows.get(project.id)).flows;

	assert.ok(first);
	assert.ok(
		(
			await flows.saveEdits(project.id, [
				{ id: first.id, name: first.name, start: first.start, access: first.access, state: 'deleted', screens: [] },
			])
		).ok
	);
	await manager.start(project.id);
	assert.equal(events.at(-1)?.message, 'Nothing new. 1 possible duplicate to review.');
	assert.equal((await flows.get(project.id)).conflicts.length, 1);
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

test("the scan also denies the app's data folder", () => {
	const args = scanArgs(emptyList, [], dataFolders, 'sonnet');
	const deny: string[] = JSON.parse(String(args[args.indexOf('--settings') + 1])).permissions.deny;

	assert.ok(deny.includes('Read(//tmp/data/**)'));
	assert.ok(deny.includes('Read(**/.env)'));
});

test("a scan run by the app denies Claude the app's data folder", async () => {
	const { project, calls, manager } = await setup({ dataDir: '/tmp/app-data' });

	await manager.start(project.id);

	const args = calls[0]?.args ?? [];
	const deny: string[] = JSON.parse(String(args[args.indexOf('--settings') + 1])).permissions.deny;

	assert.ok(deny.includes('Read(//tmp/app-data/**)'));
});

test('a scan is never built without the folders it denies', () => {
	// Checked by `pnpm typecheck`, which covers this file; never called, so nothing runs.
	const compileOnly = () => {
		// @ts-expect-error The deny folders are required: a scan that forgets them would let Claude read the app's data.
		scanArgs(emptyList, []);
		// @ts-expect-error The data folder is required too.
		createScanManager({ projects: {} as never, flows: {} as never, emit: () => {} });
	};

	assert.equal(typeof compileOnly, 'function');
});

const modelOf = (args: string[]) => [args[args.indexOf('--model') + 1], args[args.indexOf('--effort') + 1]];

test('a scan runs on the default model without settings', async () => {
	const { project, calls, manager } = await setup();

	await manager.start(project.id);

	assert.ok(calls[0]?.args.includes('--model'));
	assert.deepEqual(modelOf(calls[0]?.args ?? []), ['sonnet', 'medium']);
});

test('a scan runs on the scan model from settings', async () => {
	let reads = 0;
	const { project, calls, manager } = await setup({
		settings: async () => {
			reads += 1;

			return { ...defaultSettings, models: { ...defaultSettings.models, scan: 'opus' } };
		},
	});

	await manager.start(project.id);

	assert.ok(calls[0]?.args.includes('--model'));
	assert.deepEqual(modelOf(calls[0]?.args ?? []), ['opus', 'medium']);
	assert.equal(reads, 1, 'the settings are read once per run');
});

test('a scan feeds its usage to one run, and logs it when done', async () => {
	const { hub, lines, live } = memoryHub();
	const { project, events, manager } = await setup({
		usage: hub,
		runClaude: async (_args, options) => {
			const result = resultLine({
				model: 'sonnet',
				input: 4000,
				output: 600,
				costUsd: 0.3,
				turns: 14,
				structured: { flows: [], sharedFiles: [] },
			});

			options.onLine?.(planLine({ five: 0.2 }));
			options.onLine?.(assistantLine({ input: 4000, output: 600 }));
			options.onLine?.(planLine({ five: 0.23 }));
			options.onLine?.(result);

			return { ok: true, code: 0, stderr: '', stdout: result };
		},
	});

	await manager.start(project.id);

	assert.equal(events.at(-1)?.state, 'done');
	assert.equal(lines.length, 1);
	assert.deepEqual(
		lines.map((line) => [line.job, line.projectId, line.outcome, line.turns, Object.keys(line.models)]),
		[['scan', project.id, 'done', 14, ['sonnet']]]
	);
	assert.deepEqual([live.at(-1)?.done, live.at(-1)?.share, live.at(-1)?.tokens], [true, 3, 4600]);
});

test('a scan that passes the stop percent ends as cancelled, with the stop message', async () => {
	const { hub, lines, warnings } = memoryHub();
	let seenSignal: AbortSignal | undefined;
	const { project, flows, events, manager } = await setup({
		usage: hub,
		runClaude: async (_args, options) => {
			seenSignal = options.signal;
			options.onLine?.(planLine({ five: 0 }));
			options.onLine?.(planLine({ five: 0.41 }));

			// The run was stopped: the process was killed and left no answer.
			return { ok: false, code: null, stdout: '', stderr: '' };
		},
	});

	await manager.start(project.id);

	assert.equal(seenSignal?.aborted, true);
	// As if the designer had pressed Cancel, with the message saying why.
	assert.deepEqual(events.at(-1), { projectId: project.id, state: 'cancelled', message: stopText(41) });
	assert.deepEqual(
		lines.map((line) => line.outcome),
		['stopped']
	);
	assert.deepEqual(
		warnings.map((warning) => warning.kind),
		['stopped']
	);
	assert.equal((await flows.get(project.id)).scannedAt, null);
	assert.equal(manager.runningProjectId(), null);
});

test('a scan over the plan limit fails with the limit message', async () => {
	const { hub, lines } = memoryHub();
	const { project, events, manager } = await setup({
		usage: hub,
		runClaude: async (_args, options) => {
			options.onLine?.(planLine({ five: 1, status: 'rejected' }));

			return { ok: false, code: null, stdout: '', stderr: '' };
		},
	});

	await manager.start(project.id);

	assert.deepEqual(events.at(-1), {
		projectId: project.id,
		state: 'failed',
		message: limitText(new Date(fiveHourReset * 1000).toISOString()),
	});
	assert.deepEqual(
		lines.map((line) => line.outcome),
		['limit']
	);
});

test('a scan that fails or is cancelled is logged as such, and one refused before Claude is not logged', async () => {
	const failing = memoryHub();
	const failed = await setup({
		usage: failing.hub,
		runClaude: async (_args, options) => {
			options.onLine?.(assistantLine({ input: 10, output: 1 }));

			return { ok: false, code: 1, stdout: '', stderr: 'Error: not logged in' };
		},
	});

	await failed.manager.start(failed.project.id);
	assert.deepEqual(
		failing.lines.map((line) => line.outcome),
		['failed']
	);

	const cancelling = memoryHub();
	const cancelled = await setup({
		usage: cancelling.hub,
		runClaude: async (_args, options) => {
			options.onLine?.(assistantLine({ input: 10, output: 1 }));
			cancelled.manager.cancel();

			return { ok: false, code: null, stdout: '', stderr: '' };
		},
	});

	await cancelled.manager.start(cancelled.project.id);
	assert.equal(cancelled.events.at(-1)?.state, 'cancelled');
	assert.deepEqual(
		cancelling.lines.map((line) => line.outcome),
		['cancelled']
	);

	const refusing = memoryHub();
	const refused = await setup({ usage: refusing.hub });

	await refused.manager.start('6f1c2a4e-9b3d-4c8e-a1f2-3d4e5f6a7b8c');
	assert.equal(refused.events.at(-1)?.state, 'failed');
	assert.deepEqual(refusing.lines, []);
});
