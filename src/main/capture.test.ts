import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Browser, BrowserServer } from 'playwright-core';
import { screenStoreKey } from '../shared/screen-key.ts';
import type {
	Access,
	AppSettings,
	CaptureEvent,
	CaptureScope,
	FigmaPlacementResult,
	Flow,
	FlowList,
	MaskReport,
	Recipe,
	Screen,
	ScreenRef,
	SessionStatus,
	Variants,
} from '../shared/types.ts';
import { isBrowserInstalled } from './browser.ts';
import { createCaptureManager, doneMessage } from './capture.ts';
import { expiredReason, takeFlow } from './capture-flow.ts';
import type { FlowJob, FlowOutcome } from './capture-flow.ts';
import { captureFile, createCaptureStore } from './captures.ts';
import type { RunClaude } from './claude.ts';
import type { FigmaPlacer } from './figma-place.ts';
import { clearWait, takePause, writeWait } from './capture-tools/wait-files.ts';
import { createFlowStore } from './flows.ts';
import { createProjectStore } from './projects.ts';
import { createRecipeStore } from './recipes.ts';
import { defaultSettings } from '../shared/settings-defaults.ts';
import { fakeClaude } from './testing/fake-claude.ts';
import { createTestRepos } from './testing/git-repos.ts';
import { startLoginSite } from './testing/login-site.ts';
import type { LoginSite } from './testing/login-site.ts';
import { testPng } from './testing/png.ts';
import { fiveHourReset, planLine, resultLine } from './testing/streams.ts';
import { memoryHub, noUsage } from './testing/usage.ts';
import type { UsageHub } from './usage.ts';
import { limitText, stopText } from './usage.ts';

const skip = (await isBrowserInstalled()) ? false : 'Chromium for Playwright is not installed';
const oneVariant: Variants = { widths: [1440], themes: ['light'], languages: [] };

let site: LoginSite;

before(async () => {
	site = await startLoginSite();
});

after(() => site?.close());

const screenOf = (id: string, deleted = false): Screen => ({
	id,
	name: id.toUpperCase(),
	kind: 'page',
	origin: 'scan',
	edited: false,
	missing: false,
	deleted,
});

function flowOf(
	id: string,
	screens: Screen[],
	options: { access?: Access; state?: Flow['state']; start?: string } = {}
): Flow {
	return {
		id,
		name: `Flow ${id}`,
		start: options.start ?? `/${id}`,
		access: options.access ?? 'logged-out',
		accessFrom: 'scan',
		origin: 'scan',
		edited: false,
		missing: false,
		state: options.state ?? 'active',
		hiddenAt: null,
		addedAt: null,
		files: [],
		notes: '',
		screens,
	};
}

const zero = (): FlowOutcome => ({
	taken: 0,
	couldnt: 0,
	recipeBroke: 0,
	images: 0,
	missedImages: [],
	blocked: [],
	selectorHits: {},
	invalid: [],
	expired: false,
});

type Deps = Parameters<typeof takeFlow>[1];

type Handler = (job: FlowJob, deps: Deps) => Promise<Partial<FlowOutcome>> | Partial<FlowOutcome>;

interface Setup {
	events: CaptureEvent[];
	jobs: FlowJob[];
	deps: Deps[];
	stats: { launched: number; serverClosed: number; connected: number; browserClosed: number; sessionChecks: number };
	/** What each `claude` run was given. */
	claude: Parameters<RunClaude>[];
	projectId: string;
	root: string;
	captures: ReturnType<typeof createCaptureStore>;
	manager: ReturnType<typeof createCaptureManager>;
}

/** A project and its flows in the real stores in a temp folder; `take`, the browser server and the session are fakes. */
async function setup(
	t: TestContext,
	flows: Flow[],
	options: {
		handlers?: Record<string, Handler>;
		session?: SessionStatus['state'] | (() => SessionStatus['state']);
		sessionMessage?: string;
		busy?: string | null;
		/** False: no app repo. A path: that folder instead of an empty `<root>/repo`. */
		appRepo?: false | string;
		projectVariants?: Variants;
		browserInstalled?: boolean;
		/** Null: the manager's own default. */
		commitOf?: ((appRepo: string) => Promise<string | null>) | null;
		connect?: (endpoint: string) => Promise<Browser>;
		/** How `claude` answers; by default it fails. Tests never start the real one. */
		runClaude?: RunClaude;
		/** The app's settings; by default the manager's own defaults. */
		settings?: () => Promise<AppSettings>;
		usage?: UsageHub;
		/** What the Figma placer does; by default no placer is given. */
		place?: FigmaPlacer['place'];
		/** What the manager tells the designer; by default nothing is kept. */
		notify?: (text: string) => void;
	} = {}
): Promise<Setup> {
	const root = await mkdtemp(path.join(tmpdir(), 'capture-test-'));
	const dataDir = path.join(root, 'data');
	const appRepo = typeof options.appRepo === 'string' ? options.appRepo : path.join(root, 'repo');

	t.after(() => rm(root, { recursive: true, force: true }));
	await Promise.all([mkdir(dataDir), mkdir(appRepo, { recursive: true }), mkdir(path.join(root, 'shots'))]);

	const saved = await createProjectStore({ dataDir, picturesDir: path.join(root, 'pictures') }).save({
		name: 'Test',
		testAddress: 'http://localhost:3000',
		...(options.appRepo === false ? {} : { appRepo }),
		screenshotFolder: path.join(root, 'shots'),
		variants: options.projectVariants ?? oneVariant,
	});

	assert.ok(saved.ok, JSON.stringify(saved));

	const list: FlowList = { scannedAt: null, dismissed: [], flows, conflicts: [], resolved: [], sharedFiles: [] };

	await mkdir(path.join(dataDir, 'flows'));
	await writeFile(path.join(dataDir, 'flows', `${saved.project.id}.json`), JSON.stringify(list));

	const events: CaptureEvent[] = [];
	const jobs: FlowJob[] = [];
	const deps: Setup['deps'] = [];
	const stats = { launched: 0, serverClosed: 0, connected: 0, browserClosed: 0, sessionChecks: 0 };
	const claude: Setup['claude'] = [];
	const captures = createCaptureStore({ dataDir });
	const manager = createCaptureManager({
		projects: createProjectStore({ dataDir, picturesDir: path.join(root, 'pictures') }),
		flows: createFlowStore({ dataDir }),
		recipes: createRecipeStore({ dataDir }),
		captures,
		emit: (event) => events.push(event),
		dataDir,
		busy: () => options.busy ?? null,
		checkSession: async () => {
			stats.sessionChecks += 1;

			const { session = 'logged-in' } = options;

			return {
				state: typeof session === 'function' ? session() : session,
				...(options.sessionMessage ? { message: options.sessionMessage } : {}),
			};
		},
		launchServer: async () => {
			stats.launched += 1;

			return {
				wsEndpoint: () => 'ws://127.0.0.1:1/secret-path',
				close: async () => {
					stats.serverClosed += 1;
				},
			} as unknown as BrowserServer;
		},
		connect:
			options.connect ??
			(async () => {
				stats.connected += 1;

				return {
					close: async () => {
						stats.browserClosed += 1;
					},
				} as unknown as Browser;
			}),
		browserInstalled: async () => options.browserInstalled ?? true,
		runClaude: async (...args) => {
			claude.push(args);

			return options.runClaude ? options.runClaude(...args) : { ok: false, code: 1, stdout: '', stderr: '' };
		},
		...(options.commitOf === null ? {} : { commitOf: options.commitOf ?? (async () => 'abc1234') }),
		take: async (job, jobDeps) => {
			jobs.push(job);
			deps.push(jobDeps);

			return { ...zero(), ...(await options.handlers?.[job.flow.id]?.(job, jobDeps)) };
		},
		now: () => '2026-11-30T12:00:00.000Z',
		settings: options.settings ?? (async () => defaultSettings),
		usage: options.usage ?? noUsage,
		...(options.place ? { place: options.place } : {}),
		notify: options.notify ?? (() => {}),
		deskPollMs: 5,
	});

	return { events, jobs, deps, stats, claude, projectId: saved.project.id, root, captures, manager };
}

const project: CaptureScope = { kind: 'project' };
const last = (s: { events: CaptureEvent[] }) => s.events.at(-1);

async function refused(t: TestContext, message: string, flows: Flow[], options: Parameters<typeof setup>[2] = {}) {
	const s = await setup(t, flows, options);

	await s.manager.start(s.projectId, project, oneVariant);

	assert.deepEqual(s.events, [{ projectId: s.projectId, state: 'failed', message }]);
	assert.equal(s.jobs.length, 0, 'take is not called');
	assert.equal(s.stats.launched, 0, 'no browser is launched');
}

const some = [flowOf('a', [screenOf('x')])];

test('a second start while one runs is refused, also in the same tick', async (t) => {
	let release = () => {};
	const s = await setup(t, some, {
		handlers: { a: () => new Promise((resolve) => (release = () => resolve({ taken: 1 }))) },
	});
	const first = s.manager.start(s.projectId, project, oneVariant);
	const second = s.manager.start(s.projectId, project, oneVariant);

	await second;
	assert.equal(s.manager.runningProjectId(), s.projectId);
	assert.deepEqual(s.events, [
		{
			projectId: s.projectId,
			state: 'failed',
			message: 'Screenshots are already being taken. Wait for them or cancel.',
		},
	]);

	while (!s.jobs.length) await new Promise((resolve) => setTimeout(resolve, 5));
	release();
	await first;
	assert.equal(s.jobs.length, 1, 'one run');
	assert.equal(s.manager.runningProjectId(), null);
});

test('a project that is gone is refused', async (t) => {
	const s = await setup(t, some);
	const gone = randomUUID();

	await s.manager.start(gone, project, oneVariant);
	assert.deepEqual(s.events, [{ projectId: gone, state: 'failed', message: 'This project no longer exists.' }]);
	assert.equal(s.manager.runningProjectId(), null);
});

test('a project with no app repo is refused', (t) =>
	refused(t, 'Add the app repo to the project first (Edit).', some, { appRepo: false }));

test('a scan or login window running refuses the run with its message', (t) =>
	refused(t, 'Wait for the scan to finish.', some, { busy: 'Wait for the scan to finish.' }));

test('a choice that is not the project’s, or empty, is refused', async (t) => {
	const message = "Pick variants from the project's settings.";
	const s = await setup(t, some, { projectVariants: { widths: [1440, 390], themes: ['light'], languages: [] } });

	for (const choice of [
		{ widths: [768], themes: ['light'], languages: [] },
		{ widths: [], themes: ['light'], languages: [] },
		{ widths: [1440], themes: [], languages: [] },
		{ widths: [1440], themes: ['light'], languages: ['en'] },
	] satisfies Variants[]) {
		s.events.length = 0;
		await s.manager.start(s.projectId, project, choice);
		assert.deepEqual(s.events, [{ projectId: s.projectId, state: 'failed', message }]);
	}

	assert.equal(s.jobs.length, 0);
	assert.equal(s.stats.launched, 0);
});

test('a scope with nothing in it is refused', async (t) => {
	const s = await setup(t, [flowOf('a', [screenOf('x')]), flowOf('b', [screenOf('y')], { state: 'ignored' })]);

	await s.manager.start(s.projectId, { kind: 'flows', flowIds: ['b'] }, oneVariant);
	assert.deepEqual(s.events, [{ projectId: s.projectId, state: 'failed', message: 'Nothing to take.' }]);
	assert.equal(s.jobs.length + s.stats.launched, 0);
});

test('no Chromium refuses the run', (t) =>
	refused(t, 'Install the browser for logging in first (see Setup).', some, { browserInstalled: false }));

test('a logged-in flow with a session that is not good refuses the run', async (t) => {
	const flows = [flowOf('a', [screenOf('x')], { access: 'logged-in' }), flowOf('b', [screenOf('y')])];

	for (const session of ['expired', 'none'] as const) {
		await refused(t, 'Log in first: use the Log in card, then take the screenshots.', flows, { session });
	}
});

test("a test address the session check can't reach is refused as that, not as a missing login", async (t) => {
	const flows = [flowOf('a', [screenOf('x')], { access: 'logged-in' })];
	const message = 'net::ERR_CONNECTION_REFUSED Check the address, and whether it needs VPN.';

	await refused(t, message, flows, { session: 'unreachable', sessionMessage: message });
	await refused(t, "The test address can't be reached. Check the address, and whether it needs VPN.", flows, {
		session: 'unreachable',
	});
	await refused(t, "Couldn't open the browser: Boom.", flows, {
		session: 'error',
		sessionMessage: "Couldn't open the browser: Boom.",
	});
});

test('scope picks active flows and live screens only', async (t) => {
	const flows = [
		flowOf('a', [screenOf('w', true), screenOf('x'), screenOf('y', true)]),
		flowOf('b', [screenOf('z')], { state: 'ignored' }),
		flowOf('c', [screenOf('v')]),
	];
	const summary = (s: Setup) =>
		s.jobs.map((job) => [job.flow.id, job.screens.map(({ screen, place }) => [screen.id, place])]);
	const take = async (scope: CaptureScope) => {
		const s = await setup(t, flows);

		await s.manager.start(s.projectId, scope, oneVariant);

		return s;
	};

	const screens = await take({
		kind: 'screens',
		screens: [
			{ flowId: 'a', screenId: 'x' },
			{ flowId: 'a', screenId: 'y' },
			{ flowId: 'b', screenId: 'z' },
			{ flowId: 'a', screenId: 'x' },
			{ flowId: 'q', screenId: 'r' },
		],
	});

	// `place` counts the flow's live screens: w is deleted, so x is the first.
	assert.deepEqual(summary(screens), [['a', [['x', 1]]]]);
	assert.deepEqual(summary(await take({ kind: 'project' })), [
		['a', [['x', 1]]],
		['c', [['v', 1]]],
	]);
	assert.deepEqual(summary(await take({ kind: 'flows', flowIds: ['c', 'a'] })), [
		['a', [['x', 1]]],
		['c', [['v', 1]]],
	]);
	assert.deepEqual((await take({ kind: 'flows', flowIds: ['b'] })).jobs, []);
});

test("a smaller choice keeps the project's variant names and its first as the default", async (t) => {
	const s = await setup(t, some, { projectVariants: { widths: [1440, 390], themes: ['light'], languages: [] } });

	await s.manager.start(s.projectId, project, { widths: [390], themes: ['light'], languages: [] });
	assert.deepEqual(
		s.jobs[0]?.variants.map(({ name, width }) => [name, width]),
		[['390', 390]]
	);
});

test('session use follows access', async (t) => {
	const flows = [
		flowOf('in', [screenOf('a')], { access: 'logged-in' }),
		flowOf('unknown', [screenOf('b')], { access: 'unknown' }),
		flowOf('out', [screenOf('c')]),
	];
	const good = await setup(t, flows);

	await good.manager.start(good.projectId, project, oneVariant);
	assert.deepEqual(
		good.jobs.map((job) => [job.flow.id, job.usesSession]),
		[
			['in', true],
			['unknown', true],
			['out', false],
		]
	);
	// Only flows with a session get its path, and the check runs once.
	assert.deepEqual(
		good.deps.map((deps) => deps.sessionPath?.endsWith(`${good.projectId}.json`) ?? null),
		[true, true, null]
	);
	assert.equal(good.stats.sessionChecks, 1);

	const none = await setup(t, [flows[1] as Flow, flows[2] as Flow], { session: 'none' });

	await none.manager.start(none.projectId, project, oneVariant);
	assert.deepEqual(
		none.jobs.map((job) => [job.flow.id, job.usesSession]),
		[
			['unknown', false],
			['out', false],
		]
	);
	assert.equal(last(none)?.state, 'done');

	const loggedOut = await setup(t, [flows[2] as Flow]);

	await loggedOut.manager.start(loggedOut.projectId, project, oneVariant);
	assert.equal(loggedOut.stats.sessionChecks, 0);
});

test("the session check handed to a flow says nothing when the check can't tell", async (t) => {
	let state: SessionStatus['state'] = 'logged-in';
	const answers: boolean[] = [];
	const s = await setup(t, [flowOf('in', [screenOf('a')], { access: 'logged-in' })], {
		session: () => state,
		handlers: {
			in: async (_job, deps) => {
				for (const next of ['logged-in', 'expired', 'none', 'unreachable', 'error'] as const) {
					state = next;
					answers.push(await deps.checkSession());
				}

				return {};
			},
		},
	});

	await s.manager.start(s.projectId, project, oneVariant);
	assert.deepEqual(answers, [true, false, false, true, true]);
});

test('progress, summary and the last run', async (t) => {
	const s = await setup(t, [flowOf('a', [screenOf('x'), screenOf('y')]), flowOf('b', [screenOf('z')])], {
		handlers: {
			a: (job, deps) => {
				deps.onScreen('X');

				return {
					taken: 2,
					images: 2,
					missedImages: ['X at 390'],
					selectorHits: { '.missing': [0, 2], '.client': [1, 1] },
					invalid: ['.a['],
					blocked: [{ method: 'POST', path: '/api/save', count: 1 }],
				};
			},
			b: () => ({
				taken: 1,
				couldnt: 1,
				recipeBroke: 1,
				images: 1,
				missedImages: ['Z at 390', 'Z at 1024'],
				selectorHits: { '.missing': [0] },
				invalid: ['.a['],
				blocked: [
					{ method: 'POST', path: '/api/save', count: 2 },
					{ method: 'PUT', path: '/api/save', count: 1 },
				],
			}),
		},
	});

	await s.manager.start(s.projectId, project, oneVariant);

	assert.deepEqual(
		s.events.map((event) => [event.state, event.message]),
		[
			['starting', 'Starting the browser…'],
			['running', "Flow 1 of 2 · Taking 'Flow a'…"],
			['running', "Flow 1 of 2 · Reaching 'X'…"],
			['running', "Flow 2 of 2 · Taking 'Flow b'…"],
			['done', "3 screens taken: nothing changed. 1 couldn't be reached."],
		]
	);

	const summary = last(s)?.summary;

	assert.deepEqual(summary, {
		finishedAt: '2026-11-30T12:00:00.000Z',
		taken: 3,
		couldnt: 1,
		recipeBroke: 1,
		images: 3,
		missedImages: ['X at 390', 'Z at 390', 'Z at 1024'],
		blocked: [
			{ method: 'POST', path: '/api/save', count: 3 },
			{ method: 'PUT', path: '/api/save', count: 1 },
		],
		unmatched: [{ selector: '.missing', screens: 2 }],
		invalid: ['.a['],
		loginExpired: false,
		cancelled: false,
		changed: 0,
		newScreens: 0,
		explain: 'off',
	});
	assert.deepEqual((await s.captures.get(s.projectId)).lastRun, summary);
	assert.equal(s.stats.serverClosed, 1);
	assert.equal(s.stats.browserClosed, 1);
	assert.equal(s.manager.runningProjectId(), null);
});

test('an expired login stops the flows that need it, not the others', async (t) => {
	const s = await setup(
		t,
		[
			flowOf('a', [screenOf('a1'), screenOf('a2')], { access: 'logged-in' }),
			flowOf('b', [screenOf('b1'), screenOf('b2'), screenOf('b3', true)], { access: 'logged-in' }),
			flowOf('c', [screenOf('c1')]),
		],
		{ handlers: { a: () => ({ couldnt: 2, expired: true }), c: () => ({ taken: 1 }) } }
	);

	await s.manager.start(s.projectId, project, oneVariant);

	assert.deepEqual(
		s.jobs.map((job) => job.flow.id),
		['a', 'c']
	);

	const record = (await s.captures.get(s.projectId)).screens;

	for (const id of ['b1', 'b2']) {
		const attempt = record[screenStoreKey('b', id)]?.last;

		assert.deepEqual(attempt && [attempt.outcome, attempt.reason], ['couldnt', expiredReason]);
	}
	// The deleted screen is not wanted, so it gets nothing.
	assert.equal(record[screenStoreKey('b', 'b3')], undefined);

	const summary = last(s)?.summary;

	assert.equal(last(s)?.state, 'done');
	assert.deepEqual(summary && [summary.taken, summary.couldnt, summary.loginExpired], [1, 4, true]);
	assert.match(last(s)?.message ?? '', /Your login expired\. Log in again, then take the rest\.$/);
});

test('cancel stops the run, closes the browser and keeps what was taken', async (t) => {
	let started = () => {};
	const reached = new Promise<void>((resolve) => (started = resolve));
	const s = await setup(t, [flowOf('a', [screenOf('x')]), flowOf('b', [screenOf('y')])], {
		handlers: {
			a: async (job) => {
				started();
				await new Promise((resolve) => job.signal.addEventListener('abort', resolve, { once: true }));

				return { taken: 1, images: 1 };
			},
		},
	});
	const run = s.manager.start(s.projectId, project, oneVariant);

	await reached;
	s.manager.cancel();
	await run;

	assert.equal(s.jobs.length, 1, 'the later flow never runs');
	assert.equal(s.jobs[0]?.signal.aborted, true);
	assert.equal(last(s)?.state, 'cancelled');
	assert.equal(last(s)?.summary?.cancelled, true);
	assert.equal(last(s)?.summary?.taken, 1);
	assert.equal(last(s)?.message, 'Cancelled. 1 screen taken: nothing changed.');
	assert.equal(s.stats.serverClosed, 1);
	assert.equal(s.stats.browserClosed, 1);
	assert.equal(s.manager.runningProjectId(), null);
	assert.equal((await s.captures.get(s.projectId)).lastRun?.cancelled, true);
	// Screens not reached have no attempt.
	assert.equal((await s.captures.get(s.projectId)).screens[screenStoreKey('b', 'y')], undefined);
});

test('a flow that throws is a failed flow; the run goes on', async (t) => {
	const s = await setup(t, [flowOf('a', [screenOf('x'), screenOf('y')]), flowOf('b', [screenOf('z')])], {
		handlers: {
			a: () => {
				throw new Error('Page crashed at ws://127.0.0.1:1/secret-path\nsecond line');
			},
			b: () => ({ taken: 1 }),
		},
	});

	await s.manager.start(s.projectId, project, oneVariant);

	assert.equal(last(s)?.state, 'done');
	assert.equal(last(s)?.message, "1 screen taken: nothing changed. 2 couldn't be reached.");
	assert.equal(s.jobs.length, 2);

	const attempt = (await s.captures.get(s.projectId)).screens[screenStoreKey('a', 'x')]?.last;

	assert.equal(attempt?.outcome, 'couldnt');
	assert.equal(attempt?.reason, 'Something went wrong with this flow: Page crashed at …');
	assert.equal(s.stats.serverClosed, 1);
	assert.equal(s.stats.browserClosed, 1);
});

test('a flow that throws keeps the screens it took, and only the rest are marked', async (t) => {
	const png = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAADklEQVR4nGNoAAMGFAoAXpUJAdY1eq0AAAAASUVORK5CYII=',
		'base64'
	);
	const s = await setup(t, [flowOf('a', [screenOf('x'), screenOf('y')])], {
		handlers: {
			a: async (job, deps) => {
				const ref = { flowId: 'a', screenId: 'x' };

				await deps.captures.saveImage(job.project.id, ref, 'default', png, {
					file: captureFile(job.project.screenshotFolder, 'a', 1, 'x', 'default'),
					folder: job.project.screenshotFolder,
					takenAt: '2026-11-30T12:00:00.000Z',
					commit: null,
					masked: {
						counts: { email: 0, iban: 0, phone: 0, card: 0, secret: 0 },
						selectors: {},
						invalid: [],
						areas: [],
					},
				});
				await deps.captures.recordAttempt(job.project.id, ref, {
					at: '2026-11-30T12:00:00.000Z',
					outcome: 'taken',
					reason: null,
					tried: [],
					blockedWrites: false,
				});

				// As when the session file is gone and the next context can't open.
				throw new Error("ENOENT: no such file or directory, open 'state.json'");
			},
		},
	});

	await s.manager.start(s.projectId, project, oneVariant);

	const screens = (await s.captures.get(s.projectId)).screens;

	assert.equal(screens[screenStoreKey('a', 'x')]?.last?.outcome, 'taken');
	assert.equal(screens[screenStoreKey('a', 'y')]?.last?.outcome, 'couldnt');
	assert.equal(last(s)?.message, "1 screen taken: 1 new. 1 couldn't be reached.");
	assert.deepEqual(
		{ taken: last(s)?.summary?.taken, couldnt: last(s)?.summary?.couldnt, images: last(s)?.summary?.images },
		{ taken: 1, couldnt: 1, images: 1 }
	);
});

test('the browser always closes, and the failure never shows the way into it', async (t) => {
	let server = 0;
	const failing = await setup(t, some, {
		connect: async () => {
			server += 1;
			throw new Error(
				'connect ECONNREFUSED ws://127.0.0.1:1/secret-path\nCall log:\n  - <ws connecting> ws://127.0.0.1:1/secret-path'
			);
		},
	});

	await failing.manager.start(failing.projectId, project, oneVariant);
	assert.equal(server, 1);
	assert.equal(last(failing)?.state, 'failed');
	assert.equal(last(failing)?.message, 'connect ECONNREFUSED …');
	assert.equal(failing.stats.serverClosed, 1);
	assert.equal(failing.manager.runningProjectId(), null);

	// Not even a throw in the manager's own work leaves the browser open.
	const unsaved = await setup(t, some);

	await rm(path.join(unsaved.root, 'data', 'captures'), { recursive: true, force: true });
	await writeFile(path.join(unsaved.root, 'data', 'captures'), 'not a folder');
	await unsaved.manager.start(unsaved.projectId, project, oneVariant);
	assert.equal(last(unsaved)?.state, 'failed');
	assert.equal(unsaved.stats.serverClosed, 1);
	assert.equal(unsaved.stats.browserClosed, 1);
});

test('the commit is read once per run', async (t) => {
	const asked: string[] = [];
	const s = await setup(t, [flowOf('a', [screenOf('x')]), flowOf('b', [screenOf('y')])], {
		commitOf: async (appRepo) => {
			asked.push(appRepo);

			return 'f00ba12';
		},
	});

	await s.manager.start(s.projectId, project, oneVariant);
	assert.deepEqual(asked, [path.join(s.root, 'repo')]);
	assert.deepEqual(
		s.deps.map((deps) => deps.commit),
		['f00ba12', 'f00ba12']
	);
});

test('a commit that cannot be read is no commit', async (t) => {
	const s = await setup(t, some, {
		commitOf: async () => {
			throw new Error('no git');
		},
	});

	await s.manager.start(s.projectId, project, oneVariant);
	assert.equal(s.deps[0]?.commit, null);
	assert.equal(last(s)?.state, 'done');
});

test('a cancel while the commit is read starts no browser', async (t) => {
	let reached = () => {};
	let release = () => {};
	const reading = new Promise<void>((resolve) => (reached = resolve));
	const released = new Promise<void>((resolve) => (release = resolve));
	const s = await setup(t, some, {
		commitOf: async () => {
			reached();
			await released;

			return 'abc1234';
		},
	});
	const run = s.manager.start(s.projectId, project, oneVariant);

	await reading;
	s.manager.cancel();
	release();
	await run;

	assert.equal(s.stats.launched, 0);
	assert.equal(s.stats.connected, 0);
	assert.equal(s.jobs.length, 0);
	assert.deepEqual(last(s), { projectId: s.projectId, state: 'cancelled', message: 'Cancelled. No screens taken.' });
	assert.equal(s.manager.runningProjectId(), null);
	assert.equal((await s.captures.get(s.projectId)).lastRun, null);
});

test('the capture commit is the compared one', async (t) => {
	const repos = await createTestRepos({ 'src/pages/offers.tsx': 'v1' });

	t.after(repos.remove);

	const published = await repos.publish({ 'src/pages/offers.tsx': 'v2' });
	const s = await setup(t, some, { appRepo: repos.app, commitOf: null });

	await s.manager.start(s.projectId, project, oneVariant);
	assert.equal(s.deps[0]?.commit, published);
	assert.notEqual(await repos.head(repos.app), published, 'the app clone is left as it was');
});

const noMasks: MaskReport = {
	counts: { email: 0, iban: 0, phone: 0, card: 0, secret: 0 },
	selectors: {},
	invalid: [],
	areas: [],
};
const changedPng = testPng(100, 100, { block: { x: 10, y: 10, size: 10 } });
const changeFlows = () => [flowOf('a', [screenOf('x'), screenOf('y')]), flowOf('c', [screenOf('z')])];

/** Saves a default image of the screen at its place in the flow, as `takeFlow` does. */
function saveDefault(
	captures: Pick<Setup['captures'], 'saveImage'>,
	projectId: string,
	folder: string,
	{ flowId, screenId }: ScreenRef,
	place: number,
	png: Buffer,
	takenAt: string
) {
	return captures.saveImage(projectId, { flowId, screenId }, 'default', png, {
		file: captureFile(folder, flowId, place, screenId, 'default'),
		folder,
		takenAt,
		commit: null,
		masked: noMasks,
	});
}

const changeHandlers: Record<'a' | 'c', Handler> = {
	a: async (job, deps) => {
		await saveDefault(
			deps.captures,
			job.project.id,
			job.project.screenshotFolder,
			{ flowId: 'a', screenId: 'x' },
			1,
			changedPng,
			deps.now()
		);
		await saveDefault(
			deps.captures,
			job.project.id,
			job.project.screenshotFolder,
			{ flowId: 'a', screenId: 'y' },
			2,
			testPng(100, 100),
			deps.now()
		);

		return { taken: 2, images: 2 };
	},
	c: async (job, deps) => {
		await saveDefault(
			deps.captures,
			job.project.id,
			job.project.screenshotFolder,
			{ flowId: 'c', screenId: 'z' },
			1,
			testPng(100, 100),
			deps.now()
		);

		return { taken: 1, images: 1 };
	},
};

/**
 * Before the run, `a/x` and `a/y` have a capture from the day before; `c/z` has none. The run takes `a/x` changed,
 * `a/y` the same and `c/z` for the first time.
 */
async function changeSetup(t: TestContext, options: Parameters<typeof setup>[2] = {}): Promise<Setup> {
	const s = await setup(t, changeFlows(), {
		handlers: changeHandlers,
		...options,
	});
	const folder = path.join(s.root, 'shots');
	const earlier = '2026-11-29T12:00:00.000Z';

	await saveDefault(s.captures, s.projectId, folder, { flowId: 'a', screenId: 'x' }, 1, testPng(100, 100), earlier);
	await saveDefault(s.captures, s.projectId, folder, { flowId: 'a', screenId: 'y' }, 2, testPng(100, 100), earlier);

	return s;
}

const explainedBy =
	(line: string): RunClaude =>
	async () => ({
		ok: true,
		code: 0,
		stderr: '',
		stdout: JSON.stringify({ type: 'result', is_error: false, structured_output: { screens: [{ n: 1, line }] } }),
	});

const defaultEntry = async (s: Setup, flowId: string, screenId: string) =>
	(await s.captures.get(s.projectId)).screens[screenStoreKey(flowId, screenId)]?.captures['default'];

test('the summary counts changed and new screens', async (t) => {
	const s = await changeSetup(t);

	await s.manager.start(s.projectId, project, oneVariant);

	const summary = last(s)?.summary;

	assert.equal(last(s)?.state, 'done');
	assert.equal(last(s)?.message, '3 screens taken: 1 changed, 1 new.');
	assert.deepEqual(summary && [summary.changed, summary.newScreens, summary.explain], [1, 1, 'off']);
	assert.deepEqual((await s.captures.get(s.projectId)).lastRun, summary);
});

test('explain is off unless asked', async (t) => {
	const s = await changeSetup(t, { runClaude: explainedBy('A square is new.') });

	await s.manager.start(s.projectId, project, oneVariant);
	assert.equal(s.claude.length, 0);
	assert.equal((await defaultEntry(s, 'a', 'x'))?.compare?.explanation, null);
	assert.ok(!s.events.some((event) => event.message?.startsWith('Claude')));
});

test('explain runs once after the flows, for the changed default variants', async (t) => {
	const s = await changeSetup(t, { runClaude: explainedBy('A black square is new near the top.') });

	await s.manager.start(s.projectId, project, oneVariant, true);

	assert.deepEqual(
		s.events.map((event) => [event.state, event.message]),
		[
			['starting', 'Starting the browser…'],
			['running', "Flow 1 of 2 · Taking 'Flow a'…"],
			['running', "Flow 2 of 2 · Taking 'Flow c'…"],
			['running', 'Claude is explaining 1 change…'],
			['done', '3 screens taken: 1 changed, 1 new.'],
		]
	);
	assert.equal(s.claude.length, 1);

	const [args, options] = s.claude[0] as Parameters<RunClaude>;
	const deny: string[] = JSON.parse(String(args[args.indexOf('--settings') + 1])).permissions.deny;
	const prompt = String(args[args.indexOf('-p') + 1]);

	for (const folder of ['data', 'repo', 'shots'].map((name) => path.join(s.root, name))) {
		assert.ok(deny.includes(`Read(/${folder}/**)`), folder);
		assert.ok(!prompt.includes(folder), folder);
	}
	assert.ok(prompt.includes('Flow a') && prompt.includes('X'));
	assert.ok(!prompt.includes('Flow c'), 'a new screen is not explained');
	assert.ok(options.cwd.includes('flow-explain-'));
	assert.equal((await defaultEntry(s, 'a', 'x'))?.compare?.explanation, 'A black square is new near the top.');
	assert.equal((await defaultEntry(s, 'a', 'y'))?.compare?.result, 'same');
	assert.equal(last(s)?.summary?.explain, 'done');
	assert.equal((await s.captures.get(s.projectId)).lastRun?.explain, 'done');
});

test('explain skips a changed screen taken before this run, and only asks Claude when there is one', async (t) => {
	const s = await setup(t, some, { runClaude: explainedBy('x') });
	const folder = path.join(s.root, 'shots');

	await saveDefault(
		s.captures,
		s.projectId,
		folder,
		{ flowId: 'a', screenId: 'x' },
		1,
		testPng(100, 100),
		'2026-11-28T12:00:00.000Z'
	);
	await saveDefault(
		s.captures,
		s.projectId,
		folder,
		{ flowId: 'a', screenId: 'x' },
		1,
		changedPng,
		'2026-11-29T12:00:00.000Z'
	);
	await s.manager.start(s.projectId, project, oneVariant, true);

	assert.equal(s.claude.length, 0);
	assert.equal(last(s)?.summary?.explain, 'off');
});

test('a failure keeps the pills', async (t) => {
	const s = await changeSetup(t);

	await s.manager.start(s.projectId, project, oneVariant, true);

	const entry = await defaultEntry(s, 'a', 'x');

	assert.equal(s.claude.length, 1);
	assert.equal(entry?.compare?.result, 'changed');
	assert.equal(entry?.compare?.explanation, null);
	assert.equal(last(s)?.state, 'done');
	assert.equal(last(s)?.summary?.explain, 'failed');
});

test('a cancelled run explains nothing', async (t) => {
	let started = () => {};
	const reached = new Promise<void>((resolve) => (started = resolve));
	const s = await setup(t, some, {
		runClaude: explainedBy('x'),
		handlers: {
			a: async (job, deps) => {
				const ref = { flowId: 'a', screenId: 'x' };

				await saveDefault(deps.captures, job.project.id, job.project.screenshotFolder, ref, 1, changedPng, deps.now());
				started();
				await new Promise((resolve) => job.signal.addEventListener('abort', resolve, { once: true }));

				return { taken: 1, images: 1 };
			},
		},
	});
	const folder = path.join(s.root, 'shots');

	await saveDefault(
		s.captures,
		s.projectId,
		folder,
		{ flowId: 'a', screenId: 'x' },
		1,
		testPng(100, 100),
		'2026-11-29T12:00:00.000Z'
	);

	const run = s.manager.start(s.projectId, project, oneVariant, true);

	await reached;
	s.manager.cancel();
	await run;

	assert.equal((await defaultEntry(s, 'a', 'x'))?.compare?.result, 'changed');
	assert.equal(s.claude.length, 0);
	assert.equal(last(s)?.state, 'cancelled');
	assert.equal(last(s)?.summary?.explain, 'off');
});

test('a cancel while Claude explains stores no line', async (t) => {
	let cancel = () => {};
	const answer = explainedBy('x');
	const s = await changeSetup(t, {
		runClaude: async (...args) => {
			cancel();

			return answer(...args);
		},
	});

	cancel = () => s.manager.cancel();
	await s.manager.start(s.projectId, project, oneVariant, true);

	assert.equal(s.claude.length, 1);
	assert.equal((await defaultEntry(s, 'a', 'x'))?.compare?.explanation, null);
	assert.equal(last(s)?.state, 'cancelled');
	assert.equal(last(s)?.summary?.explain, 'off');
	assert.equal((await s.captures.get(s.projectId)).lastRun?.cancelled, true);
});

test('the summary sentence', () => {
	const base = { taken: 0, couldnt: 0, changed: 0, newScreens: 0, loginExpired: false };

	assert.equal(doneMessage({ ...base, taken: 14, changed: 3, newScreens: 1 }), '14 screens taken: 3 changed, 1 new.');
	assert.equal(
		doneMessage({ ...base, taken: 14, couldnt: 2 }),
		"14 screens taken: nothing changed. 2 couldn't be reached."
	);
	assert.equal(doneMessage({ ...base, taken: 1, newScreens: 1 }), '1 screen taken: 1 new.');
	assert.equal(doneMessage({ ...base, taken: 5, changed: 2 }), '5 screens taken: 2 changed.');
	assert.equal(doneMessage({ ...base, couldnt: 3 }), "No screens taken. 3 couldn't be reached.");
	assert.equal(doneMessage(base), 'No screens taken.');
	assert.equal(
		doneMessage({ ...base, taken: 2, loginExpired: true }),
		'2 screens taken: nothing changed. Your login expired. Log in again, then take the rest.'
	);
});

const exists = (file: string) =>
	access(file).then(
		() => true,
		() => false
	);

test('a run end to end: two flows, then recipes replay without Claude', { skip }, async (t) => {
	const root = await mkdtemp(path.join(tmpdir(), 'capture-e2e-'));
	const dataDir = path.join(root, 'data');
	const folder = path.join(root, 'shots');
	const appRepo = path.join(root, 'repo');

	t.after(() => rm(root, { recursive: true, force: true }));
	await Promise.all([mkdir(dataDir), mkdir(appRepo), mkdir(folder)]);

	const projects = createProjectStore({ dataDir, picturesDir: path.join(root, 'pictures') });
	const saved = await projects.save({ name: 'E2E', testAddress: site.url, appRepo, screenshotFolder: folder });

	assert.ok(saved.ok, JSON.stringify(saved));

	const projectId = saved.project.id;
	const list: FlowList = {
		scannedAt: null,
		dismissed: [],
		conflicts: [],
		resolved: [],
		sharedFiles: [],
		flows: [
			flowOf('list', [screenOf('new-offer')], { start: '/offers' }),
			flowOf('detail', [screenOf('offer-42')], { start: '/offers/42' }),
		],
	};

	await mkdir(path.join(dataDir, 'flows'));
	await writeFile(path.join(dataDir, 'flows', `${projectId}.json`), JSON.stringify(list));

	// Claude's part: open the page the prompt's screen lives on and capture it.
	const fake = fakeClaude(async (tools, prompt) => {
		const [id, start] = prompt.includes('offer-42') ? ['offer-42', '/offers/42'] : ['new-offer', '/offers'];

		await tools.call('open', { path: start });
		await tools.call('capture', { screenId: id });

		return { screens: [{ id, outcome: 'reached' }] };
	});
	const events: CaptureEvent[] = [];
	const manager = createCaptureManager({
		projects,
		flows: createFlowStore({ dataDir }),
		recipes: createRecipeStore({ dataDir }),
		captures: createCaptureStore({ dataDir }),
		emit: (event) => events.push(event),
		dataDir,
		busy: () => null,
		checkSession: async () => ({ state: 'none' }),
		runClaude: fake,
		settings: async () => defaultSettings,
		usage: noUsage,
		notify: () => {},
	});

	await manager.start(projectId, project, oneVariant);

	assert.equal(last({ events })?.message, '2 screens taken: 2 new.', JSON.stringify(events));
	assert.ok(await exists(path.join(folder, 'list', '01-new-offer', 'default.png')));
	assert.ok(await exists(path.join(folder, 'detail', '01-offer-42', 'default.png')));
	assert.equal(fake.calls.length, 2);

	events.length = 0;
	await manager.start(projectId, project, oneVariant);
	assert.equal(last({ events })?.message, '2 screens taken: nothing changed.');
	assert.equal(fake.calls.length, 2, 'recipes replay, so Claude is not called again');
});

test('a capture runs on the capture model and explains on the explain model', async (t) => {
	const s = await changeSetup(t, {
		runClaude: explainedBy('A square is new.'),
		settings: async () => ({
			...defaultSettings,
			models: { ...defaultSettings.models, capture: 'haiku', explain: 'sonnet' },
		}),
	});

	await s.manager.start(s.projectId, project, oneVariant, true);

	assert.deepEqual(
		s.deps.map((deps) => deps.model),
		['haiku', 'haiku']
	);
	assert.equal(s.claude.length, 1);

	const [args] = s.claude[0] as Parameters<RunClaude>;

	assert.ok(args.includes('--model'));
	assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
	assert.equal(args[args.indexOf('--effort') + 1], 'low');
});

test('a capture runs on the default models without settings', async (t) => {
	const s = await changeSetup(t, { runClaude: explainedBy('A square is new.') });

	await s.manager.start(s.projectId, project, oneVariant, true);

	const [args] = s.claude[0] as Parameters<RunClaude>;

	assert.equal(s.deps[0]?.model, 'sonnet');
	assert.ok(args.includes('--model'));
	assert.equal(args[args.indexOf('--model') + 1], 'haiku');
});

/** A flow handler that starts Claude once, on the flow's model, before it does its own part. */
const withClaude =
	(handler: Handler): Handler =>
	async (job, deps) => {
		await deps.runClaude(['-p', 'Reach the screens', '--model', deps.model], {
			cwd: job.project.appRepo ?? '',
			signal: job.signal,
		});

		return handler(job, deps);
	};

/** A `claude` that reports its usage and the plan, and explains when it is the explain run. */
const streaming = (five: (call: number) => number[]): RunClaude & { calls: number } => {
	const run = Object.assign(
		(async (args, options) => {
			run.calls += 1;

			const model = args[args.indexOf('--model') + 1] ?? '';
			const structured = options.cwd.includes('flow-explain-') ? { screens: [{ n: 1, line: 'A square is new.' }] } : {};
			const result = resultLine({ model, input: 1000, output: 100, costUsd: 0.25, turns: 3, structured });

			for (const used of five(run.calls)) options.onLine?.(planLine({ five: used }));
			if (options.signal.aborted) return { ok: false, code: null, stdout: '', stderr: '' };
			options.onLine?.(result);

			return { ok: true, code: 0, stderr: '', stdout: result };
		}) as RunClaude,
		{ calls: 0 }
	);

	return run;
};

/** The change run, with each flow starting Claude once and the explanation after them. */
function usageSetup(t: TestContext, hub: UsageHub, five: (call: number) => number[]) {
	return changeSetup(t, {
		usage: hub,
		runClaude: streaming(five),
		handlers: { a: withClaude(changeHandlers.a), c: withClaude(changeHandlers.c) },
	});
}

test('a capture run counts its flows and explain in one usage line', async (t) => {
	const { hub, lines, live } = memoryHub();
	const s = await usageSetup(t, hub, (call) => [[0.11], [0.12], [0.13]][call - 1] ?? []);

	await s.manager.start(s.projectId, project, oneVariant, true);

	assert.equal(last(s)?.state, 'done');
	assert.equal(s.claude.length, 3, 'two flows and the explanation');
	assert.equal(lines.length, 1);
	assert.deepEqual(
		lines.map((line) => [line.job, line.projectId, line.outcome, line.turns]),
		[['capture', s.projectId, 'done', 9]]
	);
	assert.deepEqual(lines[0]?.models, {
		sonnet: { input: 2000, output: 200, cacheCreate: 0, cacheRead: 0, costUsd: 0.5 },
		haiku: { input: 1000, output: 100, cacheCreate: 0, cacheRead: 0, costUsd: 0.25 },
	});
	assert.equal(lines[0]?.planStart?.fiveHour?.utilization, 0.11);
	assert.equal(lines[0]?.planEnd?.fiveHour?.utilization, 0.13);
	assert.equal(new Set(live.map((event) => event.runId)).size, 1, 'one run');
	assert.equal(live.at(-1)?.done, true);
});

test("the run summary carries the run's usage", async (t) => {
	const { hub } = memoryHub();
	const s = await usageSetup(t, hub, (call) => [[0.11], [0.12], [0.13]][call - 1] ?? []);

	await s.manager.start(s.projectId, project, oneVariant, true);

	const usage = last(s)?.summary?.usage;

	assert.deepEqual(usage && [usage.tokens, usage.turns, usage.costUsd, usage.share, usage.stopped], [
		3300,
		9,
		0.75,
		2,
		null,
	]);
	assert.deepEqual(Object.keys(usage?.models ?? {}), ['sonnet', 'haiku']);
	assert.deepEqual((await s.captures.get(s.projectId)).lastRun, last(s)?.summary);
});

test('a run that needed no Claude has no usage in its summary, and no usage line', async (t) => {
	const { hub, lines } = memoryHub();
	const s = await setup(t, some, { usage: hub, handlers: { a: () => ({ taken: 1 }) } });

	await s.manager.start(s.projectId, project, oneVariant);

	assert.equal(last(s)?.state, 'done');
	assert.ok(last(s)?.summary && !('usage' in last(s)!.summary!));
	assert.deepEqual(lines, []);
});

test('a stopped capture skips the explain and records stopped', async (t) => {
	const { hub, lines, warnings } = memoryHub();
	const s = await usageSetup(t, hub, () => [0, 0.5]);

	await s.manager.start(s.projectId, project, oneVariant, true);

	const summary = last(s)?.summary;

	assert.equal(s.claude.length, 1, 'neither the next flow nor the explanation started Claude');
	assert.equal(s.jobs.length, 1);
	assert.equal(last(s)?.state, 'cancelled');
	assert.ok(last(s)?.message?.startsWith(stopText(50)), last(s)?.message);
	assert.deepEqual(summary && [summary.cancelled, summary.explain, summary.usage?.stopped, summary.usage?.share], [
		true,
		'off',
		'share',
		50,
	]);
	assert.deepEqual(
		lines.map((line) => line.outcome),
		['stopped']
	);
	assert.deepEqual(
		warnings.map((warning) => warning.kind),
		['stopped']
	);
	assert.equal(s.manager.runningProjectId(), null);
});

test('a capture over the plan limit fails with the limit message and keeps its summary', async (t) => {
	const { hub, lines, warnings } = memoryHub();
	const rejected: RunClaude = async (_args, options) => {
		options.onLine?.(planLine({ five: 1, status: 'rejected' }));

		return { ok: false, code: null, stdout: '', stderr: '' };
	};
	const s = await changeSetup(t, {
		usage: hub,
		runClaude: rejected,
		handlers: { a: withClaude(changeHandlers.a), c: withClaude(changeHandlers.c) },
	});

	await s.manager.start(s.projectId, project, oneVariant, true);

	const summary = last(s)?.summary;

	assert.equal(last(s)?.state, 'failed');
	assert.ok(last(s)?.message?.startsWith(limitText(new Date(fiveHourReset * 1000).toISOString())), last(s)?.message);
	assert.deepEqual(summary && [summary.usage?.stopped, summary.explain], ['limit', 'off']);
	assert.deepEqual(
		lines.map((line) => line.outcome),
		['limit']
	);
	assert.deepEqual(
		warnings.map((warning) => warning.kind),
		['plan', 'limit']
	);
	assert.equal(s.manager.runningProjectId(), null);
});

test('a capture the designer cancels is logged as cancelled', async (t) => {
	const { hub, lines } = memoryHub();
	const s = await changeSetup(t, {
		usage: hub,
		runClaude: async (_args, options) => {
			options.onLine?.(planLine({ five: 0.2 }));
			s.manager.cancel();

			return { ok: false, code: null, stdout: '', stderr: '' };
		},
	});

	await s.manager.start(s.projectId, project, oneVariant, true);

	assert.equal(last(s)?.state, 'cancelled');
	assert.ok(last(s)?.message?.startsWith('Cancelled.'));
	assert.deepEqual(
		lines.map((line) => line.outcome),
		['cancelled']
	);
});

test('a capture passes the Opus retry switch and its stop to the flows', async (t) => {
	const { hub } = memoryHub();
	const seen: { retryOnOpus: boolean; before: boolean; after: boolean }[] = [];
	const s = await setup(t, some, {
		usage: hub,
		settings: async () => ({ ...defaultSettings, opusRetry: false }),
		runClaude: streaming(() => [0, 0.5]),
		handlers: {
			a: async (job, deps) => {
				const before = deps.stopped();

				await deps.runClaude(['-p', 'Reach', '--model', deps.model], { cwd: '', signal: job.signal });
				seen.push({ retryOnOpus: deps.retryOnOpus, before, after: deps.stopped() });

				return {};
			},
		},
	});

	await s.manager.start(s.projectId, project, oneVariant);
	assert.deepEqual(seen, [{ retryOnOpus: false, before: false, after: true }]);

	const plain = await setup(t, some);

	await plain.manager.start(plain.projectId, project, oneVariant);
	assert.deepEqual([plain.deps[0]?.retryOnOpus, plain.deps[0]?.stopped()], [true, false]);
});

const placedResult = (overrides: Partial<FigmaPlacementResult> = {}): FigmaPlacementResult => ({
	state: 'placed',
	placed: 2,
	total: 2,
	reason: null,
	linked: [],
	...overrides,
});

/** A `place` that resolves when `finish` is called, and keeps what it was given. */
function pendingPlace(result: FigmaPlacementResult = placedResult()) {
	const calls: Parameters<FigmaPlacer['place']>[0][] = [];
	let finish = () => {};
	const place: FigmaPlacer['place'] = (input) => {
		calls.push(input);

		return new Promise((resolve) => (finish = () => resolve(result)));
	};
	const asked = async () => {
		for (let waited = 0; !calls.length; waited += 5) {
			assert.ok(waited < 3000, 'place was never called');
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
	};

	return { place, calls, asked, finish: () => finish() };
}

test('capture: a finished run places its screenshots before it lets go of the lock', async (t) => {
	const placing = pendingPlace(placedResult({ linked: [{ flowId: 'a', screenId: 'x' }] }));
	const s = await setup(t, some, { handlers: { a: () => ({ taken: 1, images: 1 }) }, place: placing.place });
	const first = s.manager.start(s.projectId, project, oneVariant);

	await placing.asked();
	assert.equal(s.manager.runningProjectId(), s.projectId, 'the lock is still held');
	assert.equal(last(s)?.state, 'placing');
	assert.equal(last(s)?.message, 'Placing in Figma…');

	await s.manager.start(s.projectId, project, oneVariant);
	assert.equal(last(s)?.state, 'failed', 'a second start meanwhile is refused');
	assert.equal(last(s)?.message, 'Screenshots are already being taken. Wait for them or cancel.');

	const input = placing.calls[0];

	assert.equal(input?.project.id, s.projectId);
	assert.deepEqual(input?.scope, project);
	assert.deepEqual(
		input?.flows.map((flow) => flow.id),
		['a']
	);

	input?.progress(1, 2);
	assert.deepEqual(last(s), {
		projectId: s.projectId,
		state: 'placing',
		message: 'Placing in Figma…',
		placing: { placed: 1, total: 2 },
	});

	placing.finish();
	await first;

	const states = s.events.map((event) => event.state);

	assert.deepEqual(states.filter((state) => state !== 'failed').slice(-3), ['placing', 'placing', 'done']);
	assert.equal(last(s)?.summary?.figma?.state, 'placed');
	assert.deepEqual(last(s)?.summary?.figma?.linked, [{ flowId: 'a', screenId: 'x' }]);
	assert.equal(s.manager.runningProjectId(), null);
	assert.equal((await s.captures.get(s.projectId)).lastRun?.figma?.placed, 2, 'the stored summary has it too');
	assert.equal(s.stats.browserClosed, 1, 'the browser is not kept open for the placing');
});

test('capture: a run with nothing to place has no figma in its summary', async (t) => {
	const s = await setup(t, some, { place: async () => null });

	await s.manager.start(s.projectId, project, oneVariant);

	assert.equal(last(s)?.state, 'done');
	assert.equal(last(s)?.summary?.figma, undefined);
	assert.equal((await s.captures.get(s.projectId)).lastRun?.figma, undefined);
});

test('capture: a cancelled run places nothing', async (t) => {
	let calls = 0;
	let started = () => {};
	const reached = new Promise<void>((resolve) => (started = resolve));
	const s = await setup(t, some, {
		handlers: {
			a: async (job) => {
				started();
				await new Promise((resolve) => job.signal.addEventListener('abort', resolve, { once: true }));

				return { taken: 1 };
			},
		},
		place: async () => {
			calls += 1;

			return placedResult();
		},
	});
	const run = s.manager.start(s.projectId, project, oneVariant);

	await reached;
	s.manager.cancel();
	await run;

	assert.equal(last(s)?.state, 'cancelled');
	assert.equal(calls, 0);
	assert.ok(!s.events.some((event) => event.state === 'placing'));
});

test('capture: a run stopped at the limit places nothing', async (t) => {
	let calls = 0;
	const { hub } = memoryHub();
	const s = await changeSetup(t, {
		usage: hub,
		runClaude: streaming(() => [0, 0.5]),
		handlers: { a: withClaude(changeHandlers.a), c: withClaude(changeHandlers.c) },
		place: async () => {
			calls += 1;

			return placedResult();
		},
	});

	await s.manager.start(s.projectId, project, oneVariant, true);

	assert.equal(last(s)?.state, 'cancelled');
	assert.equal(calls, 0);
	assert.ok(!s.events.some((event) => event.state === 'placing'));
});

test('capture: cancel while placing stops placing only, and the run still ends done', async (t) => {
	const placing = pendingPlace();
	const s = await setup(t, some, { handlers: { a: () => ({ taken: 1 }) }, place: placing.place });
	const run = s.manager.start(s.projectId, project, oneVariant);

	await placing.asked();

	const signal = placing.calls[0]?.signal;

	assert.equal(signal?.aborted, false);
	s.manager.cancel();
	assert.equal(signal?.aborted, true, 'the placement is told to stop');
	placing.finish();
	await run;

	assert.equal(last(s)?.state, 'done');
	assert.equal(last(s)?.summary?.cancelled, false);
	assert.equal(last(s)?.summary?.taken, 1);
	assert.equal(s.manager.runningProjectId(), null);
});

test('capture: cancelPlacement stops placing only, and does nothing while screens are taken', async (t) => {
	const placing = pendingPlace();
	let release = () => {};
	const s = await setup(t, some, {
		handlers: { a: () => new Promise((resolve) => (release = () => resolve({ taken: 1 }))) },
		place: placing.place,
	});
	const run = s.manager.start(s.projectId, project, oneVariant);

	while (!s.jobs.length) await new Promise((resolve) => setTimeout(resolve, 5));
	s.manager.cancelPlacement();
	assert.equal(s.jobs[0]?.signal.aborted, false, 'the flows go on');
	release();
	await placing.asked();
	s.manager.cancelPlacement();
	assert.equal(placing.calls[0]?.signal.aborted, true);
	placing.finish();
	await run;
	assert.equal(last(s)?.state, 'done');
});

test('capture: a failed placement leaves the run done with its screenshots', async (t) => {
	const s = await setup(t, some, {
		handlers: { a: () => ({ taken: 1, images: 1 }) },
		place: async () => placedResult({ state: 'failed', placed: 0, reason: "Couldn't place the screenshots in Figma." }),
	});

	await s.manager.start(s.projectId, project, oneVariant);

	assert.equal(last(s)?.state, 'done');
	assert.equal(last(s)?.summary?.figma?.state, 'failed');
	assert.equal(last(s)?.summary?.taken, 1);
	assert.equal((await s.captures.get(s.projectId)).lastRun?.taken, 1, 'the run is kept');
	assert.equal((await s.captures.get(s.projectId)).lastRun?.figma?.state, 'failed');
});

test('capture: a placer that throws still leaves the run done', async (t) => {
	const s = await setup(t, some, {
		handlers: { a: () => ({ taken: 1 }) },
		place: async () => {
			throw new Error('boom');
		},
	});

	await s.manager.start(s.projectId, project, oneVariant);

	assert.equal(last(s)?.state, 'done');
	assert.equal(last(s)?.summary?.taken, 1);
	assert.equal(last(s)?.summary?.figma, undefined);
});

test('capture: runningProjectId stays set while placing, so a delete waits for it', async (t) => {
	const placing = pendingPlace();
	const s = await setup(t, some, { handlers: { a: () => ({ taken: 1 }) }, place: placing.place });
	const run = s.manager.start(s.projectId, project, oneVariant);

	await placing.asked();
	assert.equal(s.manager.runningProjectId(), s.projectId);
	placing.finish();
	await run;
	assert.equal(s.manager.runningProjectId(), null);
});

const thing = { id: 'a', name: 'Flow a', screens: [{ id: 'x', name: 'X' }] };
const askedWait = {
	id: 'w1',
	kind: 'asked' as const,
	reason: 'Enter the code',
	screenId: 'x',
	lastNote: null,
	inexact: false,
	deadline: '2026-12-10T12:10:00.000Z',
	error: null,
	refused: 0,
};

async function eventually(check: () => boolean) {
	for (let tries = 0; !check(); tries += 1) {
		assert.ok(tries < 600, 'timed out');
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

const leaveAlone = ' · Leave the browser window alone: it closes by itself.';

test('capture: a wait is emitted as waiting with its details, and running again when it ends', async (t) => {
	const two = [flowOf('a', [screenOf('x')]), flowOf('b', [screenOf('y')])];
	let s: Setup;
	let seen: string[] = [];

	s = await setup(t, two, {
		handlers: {
			a: async (_job, deps) => {
				const runDir = await mkdtemp(path.join(s.root, 'run-'));
				const stop = deps.desk.watch(runDir, thing);

				await writeWait(runDir, askedWait);
				await eventually(() => s.events.some((event) => event.state === 'waiting'));
				await clearWait(runDir);
				await eventually(() => s.events.at(-1)?.state === 'running');
				stop();
				seen = s.events.map((event) => event.message ?? '');

				return { taken: 1 };
			},
		},
	});
	await s.manager.start(s.projectId, project, oneVariant);

	const waiting = s.events.find((event) => event.state === 'waiting');
	const taking = "Flow 1 of 2 · Taking 'Flow a'…";

	assert.deepEqual(waiting, {
		projectId: s.projectId,
		state: 'waiting',
		message: taking,
		wait: {
			kind: 'asked',
			flowId: 'a',
			flowName: 'Flow a',
			screenName: 'X',
			reason: 'Enter the code',
			lastNote: null,
			deadline: '2026-12-10T12:10:00.000Z',
			inexact: false,
			error: null,
		},
	});
	assert.equal(s.events[s.events.indexOf(waiting!) - 1]?.message, taking, 'no note before the wait');
	assert.equal(seen.at(-1), taking + leaveAlone, 'running again, told to leave the window alone');
	assert.equal(
		s.events.find((event) => event.message?.startsWith('Flow 2 of 2'))?.message,
		"Flow 2 of 2 · Taking 'Flow b'…",
		"the next flow's line has no note"
	);
});

test("capture: an asked wait notifies with the project's name and Claude's line", async (t) => {
	const told: string[] = [];
	let s: Setup;

	s = await setup(t, some, {
		notify: (text) => told.push(text),
		handlers: {
			a: async (_job, deps) => {
				const runDir = await mkdtemp(path.join(s.root, 'run-'));
				const stop = deps.desk.watch(runDir, thing);

				await writeWait(runDir, askedWait);
				await eventually(() => told.length > 0);
				stop();

				return {};
			},
		},
	});
	await s.manager.start(s.projectId, project, oneVariant);
	assert.deepEqual(told, ['Test is waiting for you: Enter the code']);
});

test('capture: pause while Claude runs asks the tool and says so; a pause wait is paused, not waiting', async (t) => {
	let s: Setup;

	s = await setup(t, some, {
		handlers: {
			a: async (_job, deps) => {
				const runDir = await mkdtemp(path.join(s.root, 'run-'));
				const stop = deps.desk.watch(runDir, thing);

				await s.manager.pause();
				assert.equal(await takePause(runDir), true);
				await writeWait(runDir, { ...askedWait, kind: 'paused', reason: '', deadline: null });
				await eventually(() => s.events.some((event) => event.state === 'paused'));
				stop();

				return {};
			},
		},
	});
	await s.manager.start(s.projectId, project, oneVariant);
	assert.ok(s.events.some((event) => event.state === 'running' && event.message === "Pausing at Claude's next step…"));
	assert.equal(s.events.filter((event) => event.state === 'waiting').length, 0);
});

test('capture: pause between flows holds the run before the next flow and Continue lets it go', async (t) => {
	const two = [flowOf('a', [screenOf('x')]), flowOf('b', [screenOf('y')])];
	let s: Setup;

	s = await setup(t, two, { handlers: { a: async () => (await s.manager.pause(), { taken: 1 }) } });

	const run = s.manager.start(s.projectId, project, oneVariant);

	await eventually(() => s.events.some((event) => event.state === 'paused'));
	await new Promise((resolve) => setTimeout(resolve, 30));
	assert.equal(s.jobs.length, 1, 'the second flow has not started');
	assert.equal(s.events.at(-1)?.wait?.kind, 'between');
	assert.equal(s.events.at(-1)?.wait?.reason, 'Paused between screens.');
	assert.equal(await s.manager.answer({ how: 'continue', note: '' }), null);
	await run;
	assert.equal(s.jobs.length, 2);
	assert.equal(last(s)?.state, 'done');
});

test('capture: pause and answer do nothing when no run goes', async (t) => {
	const s = await setup(t, some);

	await s.manager.pause();
	assert.equal(await s.manager.answer({ how: 'done', note: '' }), 'Nothing is waiting.');
	assert.deepEqual(s.events, []);
});

test('capture: cancel during a wait ends the run as cancelled', async (t) => {
	let s: Setup;

	s = await setup(t, some, {
		handlers: {
			a: async (job, deps) => {
				const runDir = await mkdtemp(path.join(s.root, 'run-'));
				const stop = deps.desk.watch(runDir, thing);

				await writeWait(runDir, askedWait);
				await eventually(() => job.signal.aborted);
				stop();

				return {};
			},
		},
	});

	const run = s.manager.start(s.projectId, project, oneVariant);

	await eventually(() => s.events.some((event) => event.state === 'waiting'));
	s.manager.cancel();
	await run;
	assert.equal(last(s)?.state, 'cancelled');
	assert.equal(s.manager.runningProjectId(), null);
});

test('capture: a watch stopped while a wait is current leaves no note on the line that follows', async (t) => {
	let s: Setup;

	s = await setup(t, some, {
		handlers: {
			a: async (_job, deps) => {
				const runDir = await mkdtemp(path.join(s.root, 'run-'));
				const stop = deps.desk.watch(runDir, thing);

				await writeWait(runDir, askedWait);
				await eventually(() => s.events.some((event) => event.state === 'waiting'));
				stop();

				return {};
			},
		},
	});
	await s.manager.start(s.projectId, project, oneVariant);

	const waiting = s.events.findIndex((event) => event.state === 'waiting');
	const after = s.events.slice(waiting + 1).filter((event) => event.state === 'running');

	assert.ok(after.length > 0, 'a line follows the wait');
	for (const event of after) assert.ok(!event.message?.includes('Leave the browser window alone'), event.message);
});

test('flows with a step by hand are taken first, the rest in list order', async (t) => {
	const s = await setup(t, [
		flowOf('a', [screenOf('a1')]),
		flowOf('b', [screenOf('b1'), screenOf('b2')]),
		flowOf('c', [screenOf('c1')]),
		flowOf('d', [screenOf('d1')]),
	]);
	const store = createRecipeStore({ dataDir: path.join(s.root, 'data') });
	const recipe = (steps: Recipe['steps']): Recipe => ({
		steps,
		end: { path: '/entry/{by-hand}', status: 200, heading: 'your documents' },
		language: null,
		savedAt: '2026-11-30T10:00:00.000Z',
		broken: null,
	});
	const hand = recipe([
		{ do: 'open', value: '/entry/example' },
		{ do: 'hand', hand: { reason: 'A code.', note: '', end: { path: '/entry/{by-hand}', heading: 'your documents' } } },
	]);

	await store.save(s.projectId, { flowId: 'a', screenId: 'a1' }, null, recipe([{ do: 'open', value: '/a' }]));
	await store.save(s.projectId, { flowId: 'b', screenId: 'b2' }, null, hand);
	await store.save(s.projectId, { flowId: 'd', screenId: 'd1' }, null, hand);
	await s.manager.start(s.projectId, project, oneVariant);

	assert.deepEqual(
		s.jobs.map((job) => job.flow.id),
		['b', 'd', 'a', 'c']
	);
	assert.equal(last(s)?.state, 'done');
});

test('capture: stop cancels the run that goes and resolves once it has ended', async (t) => {
	let s: Setup;

	s = await setup(t, some, {
		handlers: {
			a: async (job) => {
				await eventually(() => job.signal.aborted);
				await new Promise((resolve) => setTimeout(resolve, 30));

				return {};
			},
		},
	});

	const run = s.manager.start(s.projectId, project, oneVariant);

	await eventually(() => s.jobs.length === 1);
	assert.equal(s.manager.runningProjectId(), s.projectId);
	await s.manager.stop();
	assert.equal(s.manager.runningProjectId(), null, 'the run had ended when stop resolved');
	assert.equal(last(s)?.state, 'cancelled');
	await run;
});

test('capture: stop with no run resolves at once', async (t) => {
	const s = await setup(t, some);

	await s.manager.stop();
	assert.deepEqual(s.events, []);
});

test('capture: the line that says a pause was asked goes when the run ends without taking it', async (t) => {
	const two = [flowOf('a', [screenOf('x')]), flowOf('b', [screenOf('y')])];
	let s: Setup;

	s = await setup(t, two, {
		handlers: {
			a: async (_job, deps) => {
				const runDir = await mkdtemp(path.join(s.root, 'run-'));
				const stop = deps.desk.watch(runDir, thing);

				await s.manager.pause();
				// Claude made no further tool call: the folder goes with the pause never taken.
				stop();

				return { taken: 1 };
			},
		},
	});

	const run = s.manager.start(s.projectId, project, oneVariant);

	await eventually(() => s.events.some((event) => event.state === 'paused'));

	const pausing = s.events.findIndex((event) => event.message === "Pausing at Claude's next step…");

	assert.ok(pausing >= 0);
	assert.equal(s.events[pausing + 1]?.state, 'running');
	assert.equal(s.events[pausing + 1]?.message, "Flow 1 of 2 · Taking 'Flow a'…", 'the progress line is back');
	assert.equal(s.events.at(-1)?.wait?.kind, 'between', 'and the pause holds before the next flow');
	assert.equal(await s.manager.answer({ how: 'continue', note: '' }), null);
	await run;
});
