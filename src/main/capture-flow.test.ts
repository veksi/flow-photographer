import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Browser, BrowserServer } from 'playwright-core';
import { handSentences } from '../shared/by-hand.ts';
import { guardSentences } from '../shared/guard-sentences.ts';
import { screenStoreKey } from '../shared/screen-key.ts';
import { detectors } from '../shared/types.ts';
import type { Access, Detector, Flow, Masking, Recipe, RunWait, Screen, ScreenRef, Variants } from '../shared/types.ts';
import { variantList } from '../shared/variants.ts';
import { connectBrowser, isBrowserInstalled, launchBrowserServer } from './browser.ts';
import { probeAddress } from './probe.ts';
import { claudeRunLimitMs, expiredReason, opusRetryBudgetMs, takeFlow } from './capture-flow.ts';
import type { FlowDeps, FlowJob } from './capture-flow.ts';
import { readRunSettings } from './capture-tools/run-dir.ts';
import type { RunSettings } from './capture-tools/run-dir.ts';
import { toolServerEnv } from './capture-tools/server.ts';
import { captureFile, createCaptureStore } from './captures.ts';
import type { RunClaude } from './claude.ts';
import { createHandDesk } from './hand-desk.ts';
import type { FlowDesk } from './hand-desk.ts';
import { createProjectStore } from './projects.ts';
import { createRecipeStore } from './recipes.ts';
import { fakeClaude } from './testing/fake-claude.ts';
import type { FakeAnswer, FakeScript } from './testing/fake-claude.ts';
import { loggedInState, startLoginSite } from './testing/login-site.ts';
import type { LoginSite } from './testing/login-site.ts';
import { offer42Recipe, offerRecipe } from './testing/recipes.ts';
import { startSsoSite } from './testing/sso-site.ts';

const skip = (await isBrowserInstalled()) ? false : 'Chromium for Playwright is not installed';
const allDetectors = Object.fromEntries(detectors.map((detector) => [detector, true])) as Record<Detector, boolean>;
const tooManySteps = 'Took too many steps';

let site: LoginSite;
let server: BrowserServer | undefined;
let browser: Browser | undefined;

before(async () => {
	site = await startLoginSite();

	if (!skip) {
		server = await launchBrowserServer();
		browser = await connectBrowser(server.wsEndpoint());
	}
});

after(async () => {
	await browser?.close();
	await server?.close();
	await site?.close();
});

const screenOf = (id: string, name: string): Screen => ({
	id,
	name,
	kind: 'page',
	origin: 'scan',
	edited: false,
	missing: false,
	deleted: false,
});

function flowOf(id: string, start: string, screens: Screen[], access: Access = 'logged-out'): Flow {
	return {
		id,
		name: id,
		start,
		access,
		accessFrom: 'scan',
		origin: 'scan',
		edited: false,
		missing: false,
		state: 'active',
		hiddenAt: null,
		addedAt: null,
		files: [],
		notes: '',
		screens,
	};
}

const offersFlow = () =>
	flowOf('offers', '/offers', [screenOf('new-offer', 'New offer'), screenOf('offer-42', 'Offer 42')]);
const appFlow = () =>
	flowOf('app', '/app', [screenOf('app-home', 'App home'), screenOf('app-other', 'App other')], 'logged-in');

/** A recipe that opens a page and ends there. */
const openRecipe = (pathname: string, heading: string, steps: Recipe['steps'] = []): Recipe => ({
	steps: [{ do: 'open', value: pathname }, ...steps],
	end: { path: pathname, status: 200, heading },
	language: null,
	savedAt: '2026-11-30T10:00:00.000Z',
	broken: null,
});

/** A recipe that waits for text that never comes: it runs until something stops it. */
const endlessRecipe: Recipe = openRecipe('/offers', 'offers', [{ do: 'wait', value: 'Never shown' }]);

type Setup = Awaited<ReturnType<typeof setup>>;

/** A project made with the real store, its stores and folders in a temp folder removed when the test ends. */
async function setup(
	t: TestContext,
	options: { site?: Pick<LoginSite, 'url'>; variants?: Variants; masking?: Masking } = {}
) {
	const root = await mkdtemp(path.join(tmpdir(), 'capture-flow-test-'));
	const dataDir = path.join(root, 'data');
	const folder = path.join(root, 'shots');
	const appRepo = path.join(root, 'repo');

	t.after(() => rm(root, { recursive: true, force: true }));
	await Promise.all([mkdir(dataDir), mkdir(folder), mkdir(appRepo)]);

	const saved = await createProjectStore({ dataDir, picturesDir: path.join(root, 'pictures') }).save({
		name: 'Test',
		testAddress: (options.site ?? site).url,
		appRepo,
		screenshotFolder: folder,
		...(options.variants ? { variants: options.variants } : {}),
		...(options.masking ? { masking: options.masking } : {}),
	});

	assert.ok(saved.ok, JSON.stringify(saved));

	const sessionPath = path.join(root, 'state.json');

	await writeFile(sessionPath, JSON.stringify(loggedInState()));

	return {
		project: saved.project,
		dataDir,
		folder,
		appRepo,
		sessionPath,
		recipes: createRecipeStore({ dataDir }),
		captures: createCaptureStore({ dataDir }),
	};
}

function jobOf(s: Setup, flow: Flow, options: { usesSession?: boolean; signal?: AbortSignal } = {}): FlowJob {
	return {
		project: s.project,
		flow,
		screens: flow.screens.map((screen, index) => ({ screen, place: index + 1 })),
		variants: variantList(s.project.variants),
		usesSession: options.usesSession ?? false,
		signal: options.signal ?? new AbortController().signal,
	};
}

/** A desk with nobody at it: nothing waits, nothing is paused. */
const idleDesk: FlowDesk = {
	watch: () => () => undefined,
	gate: async () => undefined,
	waitedMs: () => 0,
	asked: () => false,
};

function depsOf(s: Setup, runClaude: RunClaude, overrides: Partial<FlowDeps> = {}): FlowDeps {
	assert.ok(server && browser);

	return {
		browser,
		endpoint: server.wsEndpoint(),
		dataDir: s.dataDir,
		sessionPath: s.sessionPath,
		commit: 'abc1234',
		recipes: s.recipes,
		captures: s.captures,
		runClaude,
		model: 'sonnet',
		// Off unless a test is about it, so the other tests count the Claude runs of the first try alone.
		retryOnOpus: false,
		stopped: () => false,
		checkSession: async () => true,
		onScreen: () => undefined,
		flowTimeoutMs: 10 * 60_000,
		now: () => '2026-11-30T12:00:00.000Z',
		desk: idleDesk,
		...overrides,
	};
}

const refFor = (flowId: string, screenId: string): ScreenRef => ({ flowId, screenId });

async function attemptOf(s: Setup, flowId: string, screenId: string) {
	return (await s.captures.get(s.project.id)).screens[screenStoreKey(flowId, screenId)]?.last ?? null;
}

async function recipesOf(s: Setup, flowId: string, screenId: string) {
	return (await s.recipes.get(s.project.id)).screens[screenStoreKey(flowId, screenId)];
}

const exists = (file: string) =>
	access(file).then(
		() => true,
		() => false
	);

type Tools = Parameters<FakeScript>[0];

async function ok(tools: Tools, name: string, args: Record<string, unknown> = {}): Promise<string> {
	const result = await tools.call(name, args);

	if (result.isError) throw new Error(`${name} ${JSON.stringify(args)} was refused: ${result.text}`);

	return result.text;
}

/** The ref `look()` gives the first element with this role and name. */
async function refOf(tools: Tools, role: string, name: string): Promise<string> {
	const text = await ok(tools, 'look');
	const line = text.split('\n').find((candidate) => candidate.includes(`] ${role} "${name}"`));
	const ref = line ? /^\[(e\d+)\]/.exec(line)?.[1] : undefined;

	if (!ref) throw new Error(`${role} "${name}" is not in:\n${text}`);

	return ref;
}

/** The env the fake's newest run gave the tool server, read from the MCP config file while the run is on. */
async function serverEnv(fake: { calls: { args: string[] }[] }): Promise<Record<string, string>> {
	const args = fake.calls.at(-1)?.args ?? [];
	const config = JSON.parse(await readFile(args[args.indexOf('--mcp-config') + 1] ?? '', 'utf8'));

	return config.mcpServers.capture.env;
}

async function runSettingsOf(fake: { calls: { args: string[] }[] }): Promise<RunSettings> {
	return readRunSettings((await serverEnv(fake))[toolServerEnv.runDir] ?? '');
}

const never = () => new Promise<FakeAnswer>(() => undefined);

test('screens with working recipes never call Claude', { skip }, async (t) => {
	const s = await setup(t);

	await s.recipes.save(s.project.id, refFor('offers', 'new-offer'), null, offerRecipe);
	await s.recipes.save(s.project.id, refFor('offers', 'offer-42'), null, offer42Recipe);

	const fake = fakeClaude(async () => {
		throw new Error('Claude is not needed.');
	});
	const seen: string[] = [];
	const outcome = await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake, { onScreen: (name) => seen.push(name) }));
	const first = path.join(s.folder, 'offers', '01-new-offer', 'default.png');

	assert.equal(fake.calls.length, 0);
	assert.ok(await exists(first));
	assert.ok(await exists(path.join(s.folder, 'offers', '02-offer-42', 'default.png')));
	assert.equal((await attemptOf(s, 'offers', 'new-offer'))?.outcome, 'taken');
	assert.equal((await attemptOf(s, 'offers', 'offer-42'))?.outcome, 'taken');
	assert.deepEqual(
		{ taken: outcome.taken, couldnt: outcome.couldnt, images: outcome.images, expired: outcome.expired },
		{ taken: 2, couldnt: 0, images: 2, expired: false }
	);
	assert.deepEqual(seen, ['New offer', 'Offer 42']);

	// The record points into the screenshot folder, which is where the image is read back from (F13).
	const entry = (await s.captures.get(s.project.id)).screens[screenStoreKey('offers', 'new-offer')]?.captures[
		'default'
	];

	assert.equal(entry?.file, first);
	assert.equal(entry?.commit, 'abc1234');
	assert.deepEqual(
		await s.captures.image(s.project.id, refFor('offers', 'new-offer'), 'default', 'current', s.folder),
		await readFile(first)
	);
});

test('screens without a recipe go to Claude, and what it reached becomes a recipe', { skip }, async (t) => {
	const s = await setup(t);
	const fake = fakeClaude(async (tools) => {
		await ok(tools, 'open', { path: '/offers' });
		await ok(tools, 'click', { ref: await refOf(tools, 'link', 'New offer') });
		await ok(tools, 'capture', { screenId: 'new-offer' });
		await ok(tools, 'look');

		return {
			screens: [
				{ id: 'new-offer', outcome: 'reached' },
				{ id: 'offer-42', outcome: 'couldnt', reason: 'No link found.' },
			],
		};
	});
	const outcome = await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake));

	assert.equal(fake.calls.length, 1);
	assert.equal(fake.calls[0]?.cwd, s.appRepo);
	assert.ok(await exists(path.join(s.folder, 'offers', '01-new-offer', 'default.png')));
	assert.deepEqual((await recipesOf(s, 'offers', 'new-offer'))?.recipe?.steps, [
		{ do: 'open', value: '/offers' },
		{ do: 'click', target: { testId: 'new-offer' } },
	]);

	const taken = await attemptOf(s, 'offers', 'new-offer');
	const couldnt = await attemptOf(s, 'offers', 'offer-42');

	assert.equal(taken?.outcome, 'taken');
	assert.deepEqual(
		taken?.tried.map((step) => step.tool),
		['open', 'look', 'click', 'capture']
	);
	assert.deepEqual(couldnt && { outcome: couldnt.outcome, reason: couldnt.reason }, {
		outcome: 'couldnt',
		reason: 'No link found.',
	});
	assert.deepEqual(couldnt?.tried, [{ tool: 'look', detail: '', refused: null }]);
	assert.deepEqual(
		{ taken: outcome.taken, couldnt: outcome.couldnt, images: outcome.images },
		{ taken: 1, couldnt: 1, images: 1 }
	);

	// The run folder sits in the app's data folder, which the deny rules keep Claude out of, and the
	// MCP config inside it is what `--mcp-config` names.
	const args = fake.calls[0]?.args ?? [];
	const config = args[args.indexOf('--mcp-config') + 1] ?? '';

	assert.equal(path.basename(config), 'mcp.json');
	assert.equal(path.dirname(path.dirname(config)), path.join(s.dataDir, 'runs'));
	assert.ok(args[args.indexOf('--settings') + 1]?.includes(`Read(/${s.dataDir}/**)`));
});

test(
	'the prompt and the arguments never hold the endpoint, the run folder or the session path',
	{ skip },
	async (t) => {
		const s = await setup(t);
		let env: Record<string, string> = {};
		const fake = fakeClaude(async (tools) => {
			env = await serverEnv(fake);
			await ok(tools, 'open', { path: '/app' });
			await ok(tools, 'capture', { screenId: 'app-home' });

			return { screens: [{ id: 'app-home', outcome: 'reached' }] };
		});
		const flow = flowOf('app', '/app', [screenOf('app-home', 'App home')], 'logged-in');
		const outcome = await takeFlow(jobOf(s, flow, { usesSession: true }), depsOf(s, fake));
		const args = fake.calls[0]?.args ?? [];
		const configAt = args.indexOf('--mcp-config') + 1;
		const runDir = env[toolServerEnv.runDir] ?? '';
		const secrets = [server?.wsEndpoint() ?? '', runDir, s.sessionPath];

		// The values did reach the tool server, through the config file: the screen was taken logged in.
		assert.equal(outcome.taken, 1);
		assert.equal(env[toolServerEnv.endpoint], secrets[0]);
		assert.equal(env[toolServerEnv.session], s.sessionPath);
		assert.ok(runDir.startsWith(path.join(s.dataDir, 'runs')));

		for (const secret of secrets) {
			assert.ok(secret.length > 10);
			assert.ok(!args[1]?.includes(secret), `the prompt holds ${secret}`);
			args.forEach((arg, index) => {
				// The config's own path is in the run folder; it is the one argument that names it (F1).
				if (index === configAt && secret === runDir) return;

				assert.ok(!arg.includes(secret), `argument ${index} holds ${secret}`);
			});
		}
	}
);

test('a broken recipe is marked, sent as a hint, and fixed', { skip }, async (t) => {
	const s = await setup(t);
	const ref = refFor('offers', 'new-offer');
	const flow = flowOf('offers', '/offers', [screenOf('new-offer', 'New offer')]);
	let brokenWhileClaudeRan: string | null | undefined;
	let prompt = '';

	await s.recipes.save(s.project.id, ref, null, {
		...offerRecipe,
		end: { ...offerRecipe.end, heading: 'old heading' },
	});

	const fake = fakeClaude(async (tools, given) => {
		prompt = given;
		brokenWhileClaudeRan = (await recipesOf(s, 'offers', 'new-offer'))?.recipe?.broken;
		await ok(tools, 'open', { path: '/offers' });
		await ok(tools, 'click', { ref: await refOf(tools, 'link', 'New offer') });
		await ok(tools, 'capture', { screenId: 'new-offer' });

		return { screens: [{ id: 'new-offer', outcome: 'reached' }] };
	});

	await takeFlow(jobOf(s, flow), depsOf(s, fake));

	assert.equal(typeof brokenWhileClaudeRan, 'string');
	assert.ok(prompt.includes('Click test id "new-offer"'), prompt);
	assert.equal((await attemptOf(s, 'offers', 'new-offer'))?.outcome, 'recipe-fixed');
	assert.equal((await recipesOf(s, 'offers', 'new-offer'))?.recipe?.broken, null);
	assert.equal((await recipesOf(s, 'offers', 'new-offer'))?.recipe?.steps.length, 2);
});

test('a broken recipe that Claude can not fix either stays broken', { skip }, async (t) => {
	const s = await setup(t);
	const flow = flowOf('offers', '/offers', [screenOf('new-offer', 'New offer')]);

	await s.recipes.save(s.project.id, refFor('offers', 'new-offer'), null, {
		...offerRecipe,
		end: { ...offerRecipe.end, heading: 'old heading' },
	});

	const fake = fakeClaude(async () => ({
		screens: [{ id: 'new-offer', outcome: 'couldnt', reason: 'The link is gone.' }],
	}));
	const outcome = await takeFlow(jobOf(s, flow), depsOf(s, fake));
	const attempt = await attemptOf(s, 'offers', 'new-offer');

	assert.deepEqual(attempt && { outcome: attempt.outcome, reason: attempt.reason }, {
		outcome: 'recipe-broke',
		reason: 'The link is gone.',
	});
	assert.equal(typeof (await recipesOf(s, 'offers', 'new-offer'))?.recipe?.broken, 'string');
	assert.deepEqual(
		{ taken: outcome.taken, couldnt: outcome.couldnt, recipeBroke: outcome.recipeBroke },
		{ taken: 0, couldnt: 1, recipeBroke: 1 }
	);
});

test("Claude saying reached without a capture counts as couldn't", { skip }, async (t) => {
	const s = await setup(t);
	const fake = fakeClaude(async () => ({
		screens: [
			{ id: 'new-offer', outcome: 'reached' },
			{ id: 'offer-42', outcome: 'couldnt', reason: 'No.' },
		],
	}));

	await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake));

	const attempt = await attemptOf(s, 'offers', 'new-offer');

	assert.deepEqual(attempt && { outcome: attempt.outcome, reason: attempt.reason }, {
		outcome: 'couldnt',
		reason: 'Claude said it reached the screen but took no screenshot.',
	});
});

test("Claude's answer counts only for the screens it was asked for, once each", { skip }, async (t) => {
	const s = await setup(t);
	const fake = fakeClaude(async () => ({
		screens: [
			{ id: 'not-asked', outcome: 'couldnt', reason: 'Not asked.' },
			{ id: 'offer-42', outcome: 'couldnt', reason: 'First answer.' },
			{ id: 'offer-42', outcome: 'reached' },
		],
	}));

	await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake));

	const record = await s.captures.get(s.project.id);

	assert.deepEqual(Object.keys(record.screens).sort(), [
		screenStoreKey('offers', 'new-offer'),
		screenStoreKey('offers', 'offer-42'),
	]);
	assert.equal((await attemptOf(s, 'offers', 'offer-42'))?.reason, 'First answer.');
	assert.equal((await attemptOf(s, 'offers', 'new-offer'))?.reason, "Claude didn't say how this screen went.");
});

test('other variants replay the new recipe; one that fails gets Claude for that variant only', { skip }, async (t) => {
	const s = await setup(t, { variants: { widths: [1440, 390], themes: ['light'], languages: [] } });
	const flow = flowOf('prefs', '/prefs', [screenOf('prefs-settings', 'Settings')]);
	const ref = refFor('prefs', 'prefs-settings');
	let settings: RunSettings | null = null;

	// "Settings" shows only from 768 px; at 390 there is a menu button instead.
	await s.recipes.save(s.project.id, ref, null, {
		...openRecipe('/prefs', 'preferences', [{ do: 'click', target: { role: 'link', name: 'Settings' } }]),
		end: { path: '/offers/*', status: 200, heading: 'offer #' },
	});

	const fake = fakeClaude(async (tools) => {
		settings = await runSettingsOf(fake);
		await ok(tools, 'open', { path: '/prefs' });
		await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Menu') });
		await ok(tools, 'open', { path: '/offers/42' });
		await ok(tools, 'capture', { screenId: 'prefs-settings' });

		return { screens: [{ id: 'prefs-settings', outcome: 'reached' }] };
	});
	const outcome = await takeFlow(jobOf(s, flow), depsOf(s, fake));
	const recipes = await recipesOf(s, 'prefs', 'prefs-settings');

	assert.equal(fake.calls.length, 1);
	assert.equal((settings as RunSettings | null)?.variant.name, '390');
	assert.deepEqual(
		(settings as RunSettings | null)?.screens.map((screen) => screen.id),
		['prefs-settings']
	);
	assert.equal(recipes?.byVariant['390']?.steps.length, 3);
	assert.equal(recipes?.recipe?.broken, null);
	assert.ok(await exists(captureFile(s.folder, 'prefs', 1, 'prefs-settings', '1440')));
	assert.ok(await exists(captureFile(s.folder, 'prefs', 1, 'prefs-settings', '390')));
	assert.equal((await attemptOf(s, 'prefs', 'prefs-settings'))?.outcome, 'taken');
	assert.equal(outcome.images, 2);
	assert.deepEqual(outcome.missedImages, []);
});

test(
	"a variant's own recipe that fails is marked, and a variant Claude can't reach leaves the screen taken",
	{ skip },
	async (t) => {
		const s = await setup(t, { variants: { widths: [1440, 390], themes: ['light'], languages: [] } });
		const ref = refFor('offers', 'offer-42');
		const flow = flowOf('offers', '/offers', [screenOf('offer-42', 'Offer 42')]);
		let prompt = '';

		await s.recipes.save(s.project.id, ref, null, offer42Recipe);
		await s.recipes.save(s.project.id, ref, '390', { ...offer42Recipe, end: { ...offer42Recipe.end, heading: 'old' } });

		const fake = fakeClaude(async (_tools, given) => {
			prompt = given;

			return { screens: [{ id: 'offer-42', outcome: 'couldnt', reason: 'Too narrow.' }] };
		});
		const outcome = await takeFlow(jobOf(s, flow), depsOf(s, fake));

		assert.equal(fake.calls.length, 1);
		assert.ok(prompt.includes('390 px wide'), prompt);
		assert.ok(prompt.includes('Click "Offer 42"'), prompt);
		assert.equal(typeof (await recipesOf(s, 'offers', 'offer-42'))?.byVariant['390']?.broken, 'string');
		assert.equal((await recipesOf(s, 'offers', 'offer-42'))?.recipe?.broken, null);
		assert.ok(await exists(captureFile(s.folder, 'offers', 1, 'offer-42', '1440')));
		assert.ok(!(await exists(captureFile(s.folder, 'offers', 1, 'offer-42', '390'))));
		assert.equal((await attemptOf(s, 'offers', 'offer-42'))?.outcome, 'taken');
		assert.deepEqual(
			{ taken: outcome.taken, couldnt: outcome.couldnt, images: outcome.images },
			{
				taken: 1,
				couldnt: 0,
				images: 1,
			}
		);
		// The 390 image the designer asked for is missing, and the summary says so.
		assert.deepEqual(outcome.missedImages, ['Offer 42 at 390']);
	}
);

test('the flow time limit stops Claude, and the screens not taken took too many steps', { skip }, async (t) => {
	const s = await setup(t);
	const fake = fakeClaude(never);
	const outcome = await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake, { flowTimeoutMs: 50 }));

	for (const id of ['new-offer', 'offer-42']) {
		const attempt = await attemptOf(s, 'offers', id);

		assert.deepEqual(attempt && { outcome: attempt.outcome, reason: attempt.reason }, {
			outcome: 'couldnt',
			reason: tooManySteps,
		});
	}
	assert.equal(outcome.couldnt, 2);
});

test("the flow time limit counts only Claude's time: a slow replay is not cut off by it", { skip }, async (t) => {
	const s = await setup(t);
	const fake = fakeClaude(never);

	// This replay alone takes longer than the whole limit.
	await s.recipes.save(
		s.project.id,
		refFor('offers', 'new-offer'),
		null,
		openRecipe('/offers', 'offers', [{ do: 'wait', ms: 1500 }])
	);

	const outcome = await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake, { flowTimeoutMs: 500 }));
	const other = await attemptOf(s, 'offers', 'offer-42');

	assert.equal((await attemptOf(s, 'offers', 'new-offer'))?.outcome, 'taken');
	assert.equal((await recipesOf(s, 'offers', 'new-offer'))?.recipe?.broken, null);
	// Claude still got its time for the other screen, and ran out of it.
	assert.equal(fake.calls.length, 1);
	assert.deepEqual(other && { outcome: other.outcome, reason: other.reason }, {
		outcome: 'couldnt',
		reason: tooManySteps,
	});
	assert.deepEqual({ taken: outcome.taken, couldnt: outcome.couldnt }, { taken: 1, couldnt: 1 });
});

test(
	"once Claude's time is used up, other variants get no Claude run and their images are reported missing",
	{ skip },
	async (t) => {
		const s = await setup(t, { variants: { widths: [1440, 390], themes: ['light'], languages: [] } });
		const flow = flowOf('offers', '/offers', [screenOf('offer-42', 'Offer 42')]);

		// The 390 recipe breaks, and the default variant's Claude run used all the time.
		await s.recipes.save(s.project.id, refFor('offers', 'offer-42'), '390', {
			...offer42Recipe,
			end: { ...offer42Recipe.end, heading: 'old' },
		});

		const fake = fakeClaude(async (tools) => {
			await ok(tools, 'open', { path: '/offers/42' });
			await ok(tools, 'capture', { screenId: 'offer-42' });
			await new Promise((done) => setTimeout(done, 2500));

			return { screens: [{ id: 'offer-42', outcome: 'reached' }] };
		});
		const outcome = await takeFlow(jobOf(s, flow), depsOf(s, fake, { flowTimeoutMs: 2000 }));

		assert.equal(fake.calls.length, 1);
		assert.equal((await attemptOf(s, 'offers', 'offer-42'))?.outcome, 'taken');
		assert.deepEqual(outcome.missedImages, ['Offer 42 at 390']);
	}
);

test(
	'cancel during Claude keeps the screenshots already taken and leaves the other screens as they were',
	{ skip },
	async (t) => {
		const s = await setup(t);
		const cancel = new AbortController();
		const seen: string[] = [];
		const fake = fakeClaude(async (tools) => {
			await ok(tools, 'open', { path: '/offers' });
			await ok(tools, 'click', { ref: await refOf(tools, 'link', 'New offer') });
			await ok(tools, 'capture', { screenId: 'new-offer' });
			// The progress line moves on to the next screen within 2 s.
			await new Promise((done) => setTimeout(done, 2300));
			cancel.abort();

			return never();
		});
		const outcome = await takeFlow(
			jobOf(s, offersFlow(), { signal: cancel.signal }),
			depsOf(s, fake, { onScreen: (name) => seen.push(name) })
		);

		assert.ok(await exists(path.join(s.folder, 'offers', '01-new-offer', 'default.png')));
		assert.equal((await attemptOf(s, 'offers', 'new-offer'))?.outcome, 'taken');
		assert.equal(await attemptOf(s, 'offers', 'offer-42'), null);
		assert.deepEqual({ taken: outcome.taken, couldnt: outcome.couldnt }, { taken: 1, couldnt: 0 });
		assert.equal(seen[0], 'New offer');
		assert.ok(seen.includes('Offer 42'), seen.join(', '));
		assert.deepEqual(await readdir(path.join(s.dataDir, 'runs')), []);
	}
);

test('cancel during a replay closes its page at once and blames nothing', { skip }, async (t) => {
	const s = await setup(t);
	const cancel = new AbortController();
	const fake = fakeClaude(never);
	const flow = flowOf('offers', '/offers', [screenOf('new-offer', 'New offer')]);

	await s.recipes.save(s.project.id, refFor('offers', 'new-offer'), null, endlessRecipe);
	setTimeout(() => cancel.abort(), 1000);

	const started = Date.now();
	const outcome = await takeFlow(jobOf(s, flow, { signal: cancel.signal }), depsOf(s, fake));

	assert.ok(Date.now() - started < 6000, `took ${Date.now() - started} ms`);
	assert.equal(fake.calls.length, 0);
	assert.equal(await attemptOf(s, 'offers', 'new-offer'), null);
	assert.equal((await recipesOf(s, 'offers', 'new-offer'))?.recipe?.broken, null);
	assert.deepEqual({ taken: outcome.taken, couldnt: outcome.couldnt }, { taken: 0, couldnt: 0 });
});

test('an expired login ends the flow, other variants included', { skip }, async (t) => {
	// "Log out now" ends the session on the server, so this test gets a site of its own.
	const ownSite = await startLoginSite();

	t.after(() => ownSite.close());

	const s = await setup(t, { site: ownSite, variants: { widths: [1440, 390], themes: ['light'], languages: [] } });
	let checks = 0;

	await s.recipes.save(s.project.id, refFor('app', 'app-home'), null, openRecipe('/app', 'app'));

	const fake = fakeClaude(async (tools) => {
		await ok(tools, 'open', { path: '/app' });
		await tools.call('click', { ref: await refOf(tools, 'link', 'Log out now') });

		return { screens: [{ id: 'app-other', outcome: 'couldnt', reason: 'Logged out.' }] };
	});
	const outcome = await takeFlow(
		jobOf(s, appFlow(), { usesSession: true }),
		depsOf(s, fake, {
			checkSession: async () => {
				checks += 1;

				return false;
			},
		})
	);
	const other = await attemptOf(s, 'app', 'app-other');

	assert.equal(outcome.expired, true);
	assert.deepEqual(other && { outcome: other.outcome, reason: other.reason }, {
		outcome: 'couldnt',
		reason: expiredReason,
	});
	assert.equal((await attemptOf(s, 'app', 'app-home'))?.outcome, 'taken');
	// The 390 replay of the screen taken never ran: it would have asked about the session.
	assert.equal(checks, 0);
	assert.equal(fake.calls.length, 1);
	assert.ok(!(await exists(captureFile(s.folder, 'app', 1, 'app-home', '390'))));
});

test(
	'a replay that lands on a login page is an expiry only in a session flow whose check says so',
	{ skip },
	async (t) => {
		const ownSite = await startLoginSite();

		t.after(() => ownSite.close());
		// The saved session no longer works on this site.
		await fetch(new URL('/logout-now', ownSite.url), { headers: { cookie: 'sid=test' }, redirect: 'manual' });

		const cases = [
			{ usesSession: true, loggedIn: false, expired: true, checks: 1 },
			{ usesSession: true, loggedIn: true, expired: false, checks: 1 },
			{ usesSession: false, loggedIn: true, expired: false, checks: 0 },
		];

		for (const expected of cases) {
			const s = await setup(t, { site: ownSite });
			let checks = 0;

			await s.recipes.save(s.project.id, refFor('app', 'app-home'), null, openRecipe('/app', 'app'));

			const fake = fakeClaude(async () => ({
				screens: [
					{ id: 'app-home', outcome: 'couldnt', reason: 'A login page.' },
					{ id: 'app-other', outcome: 'couldnt', reason: 'A login page.' },
				],
			}));
			const outcome = await takeFlow(
				jobOf(s, appFlow(), { usesSession: expected.usesSession }),
				depsOf(s, fake, {
					checkSession: async () => {
						checks += 1;

						return expected.loggedIn;
					},
				})
			);
			const label = JSON.stringify(expected);

			assert.equal(outcome.expired, expected.expired, label);
			assert.equal(checks, expected.checks, label);
			assert.equal(fake.calls.length, expected.expired ? 0 : 1, label);
			assert.equal(
				typeof (await recipesOf(s, 'app', 'app-home'))?.recipe?.broken,
				expected.expired ? 'object' : 'string'
			);
			assert.equal(
				(await attemptOf(s, 'app', 'app-other'))?.reason,
				expected.expired ? expiredReason : 'A login page.',
				label
			);
		}
	}
);

test('writes, selector hits and invalid selectors are added up', { skip }, async (t) => {
	const s = await setup(t, {
		masking: { detectors: { ...allDetectors }, selectors: ['.client-name', '.missing', '.a['] },
	});
	const flow = flowOf('people', '/offers', [screenOf('people-list', 'People')]);
	const fake = fakeClaude(async (tools) => {
		await ok(tools, 'open', { path: '/offers' });
		await ok(tools, 'click', { ref: await refOf(tools, 'button', 'Save draft') });
		await ok(tools, 'open', { path: '/people' });
		await ok(tools, 'capture', { screenId: 'people-list' });

		return { screens: [{ id: 'people-list', outcome: 'reached' }] };
	});
	const outcome = await takeFlow(jobOf(s, flow), depsOf(s, fake));

	assert.deepEqual(outcome.blocked, [{ method: 'POST', path: '/api/offers', count: 1 }]);
	assert.deepEqual(outcome.selectorHits, { '.client-name': [1], '.missing': [0] });
	assert.deepEqual(outcome.invalid, ['.a[']);
	assert.equal((await attemptOf(s, 'people', 'people-list'))?.blockedWrites, true);

	// A replay's guard counts too.
	const replayed = flowOf('drafts', '/offers', [screenOf('drafts', 'Offers')]);

	await s.recipes.save(
		s.project.id,
		refFor('drafts', 'drafts'),
		null,
		openRecipe('/offers', 'offers', [{ do: 'click', target: { role: 'button', name: 'Save draft' } }])
	);

	const again = await takeFlow(jobOf(s, replayed), depsOf(s, fake));

	assert.equal(fake.calls.length, 1);
	assert.deepEqual(again.blocked, [{ method: 'POST', path: '/api/offers', count: 1 }]);
	assert.equal((await attemptOf(s, 'drafts', 'drafts'))?.blockedWrites, true);
	assert.deepEqual(again.selectorHits, { '.client-name': [0], '.missing': [0] });
});

test('a replayed screen is shot once the data it loads late is on the page', { skip }, async (t) => {
	const s = await setup(t);
	const flow = flowOf('late', '/late', [screenOf('late', 'Late')]);

	await s.recipes.save(s.project.id, refFor('late', 'late'), null, openRecipe('/late', 'late'));
	await takeFlow(jobOf(s, flow), depsOf(s, fakeClaude(never)));

	const entry = (await s.captures.get(s.project.id)).screens[screenStoreKey('late', 'late')]?.captures['default'];

	// The email arrives 300 ms after the page loaded; it was there, and covered, when the shot was taken.
	assert.equal(entry?.masked.counts.email, 1);
});

test('a replayed click that only changes the route waits for the data it loads, and covers it', { skip }, async (t) => {
	const s = await setup(t);
	const flow = flowOf('spa', '/spa', [screenOf('contact', 'Contact')]);
	const fake = fakeClaude(async () => ({ screens: [{ id: 'contact', outcome: 'couldnt', reason: 'Not asked.' }] }));

	// The heading comes with the data, 300 ms after the click; the click loads no new document.
	await s.recipes.save(s.project.id, refFor('spa', 'contact'), null, {
		...openRecipe('/spa', 'contacts', [{ do: 'click', target: { role: 'button', name: 'Open contact' } }]),
		end: { path: '/spa/contact', status: 200, heading: 'contact' },
	});

	const outcome = await takeFlow(jobOf(s, flow), depsOf(s, fake));
	const entry = (await s.captures.get(s.project.id)).screens[screenStoreKey('spa', 'contact')]?.captures['default'];

	assert.equal(fake.calls.length, 0);
	assert.equal((await recipesOf(s, 'spa', 'contact'))?.recipe?.broken, null);
	assert.equal((await attemptOf(s, 'spa', 'contact'))?.outcome, 'taken');
	assert.equal(outcome.taken, 1);
	assert.equal(entry?.masked.counts.email, 1);
});

test('run folders are removed afterwards, also when Claude fails or the runner throws', { skip }, async (t) => {
	const s = await setup(t);
	const runs = path.join(s.dataDir, 'runs');
	const failing = fakeClaude(async () => {
		throw new Error('Something broke.');
	});

	await takeFlow(jobOf(s, offersFlow()), depsOf(s, failing));
	assert.deepEqual(await readdir(runs), []);
	assert.equal(
		(await attemptOf(s, 'offers', 'new-offer'))?.reason,
		"Claude couldn't reach the screens: Something broke."
	);

	const throwing: RunClaude = async () => {
		throw new Error('spawn claude ENOENT');
	};
	const outcome = await takeFlow(jobOf(s, offersFlow()), depsOf(s, throwing));

	assert.deepEqual(await readdir(runs), []);
	assert.equal(outcome.couldnt, 2);
	assert.equal(
		(await attemptOf(s, 'offers', 'offer-42'))?.reason,
		"Claude couldn't reach the screens: spawn claude ENOENT"
	);
});

test("a flow's own login page is taken, by Claude and then by replay", { skip }, async (t) => {
	const s = await setup(t);
	const flow = flowOf('sign-in', '/login', [screenOf('log-in', 'Log in')]);
	const fake = fakeClaude(async (tools) => {
		await ok(tools, 'open', { path: '/login' });
		await ok(tools, 'capture', { screenId: 'log-in' });

		return { screens: [{ id: 'log-in', outcome: 'reached' }] };
	});

	assert.equal((await takeFlow(jobOf(s, flow), depsOf(s, fake))).taken, 1);
	assert.equal((await recipesOf(s, 'sign-in', 'log-in'))?.recipe?.end.loginPage, true);

	const replayOnly = fakeClaude(async () => {
		throw new Error('Claude is not needed.');
	});
	const again = await takeFlow(jobOf(s, flow), depsOf(s, replayOnly));

	assert.equal(replayOnly.calls.length, 0);
	assert.equal(again.taken, 1);
	assert.equal((await attemptOf(s, 'sign-in', 'log-in'))?.outcome, 'taken');
});

test(
	'a page with a password field is taken with a good session, and ends the flow as expired once it is gone',
	{ skip },
	async (t) => {
		const ownSite = await startLoginSite();

		t.after(() => ownSite.close());

		const s = await setup(t, { site: ownSite });
		const flow = flowOf('account', '/account/password', [screenOf('password', 'Change password')], 'logged-in');
		// What the run's `login.check` does: a probe of the test address with the saved session.
		const checkSession = async () => {
			const result = await probeAddress(
				{ url: ownSite.url, testAddress: ownSite.url, storageStatePath: s.sessionPath },
				() => connectBrowser(server?.wsEndpoint() ?? '')
			);

			return !(result.ok && result.loginPage);
		};

		await s.recipes.save(s.project.id, refFor('account', 'password'), null, {
			...openRecipe('/account/password', 'change password'),
			end: { path: '/account/password', status: 200, heading: 'change password', loginPage: true },
		});

		const fake = fakeClaude(never);
		const good = await takeFlow(jobOf(s, flow, { usesSession: true }), depsOf(s, fake, { checkSession }));

		assert.deepEqual({ taken: good.taken, expired: good.expired }, { taken: 1, expired: false });

		await fetch(new URL('/logout-now', ownSite.url), { headers: { cookie: 'sid=test' }, redirect: 'manual' });

		const gone = await takeFlow(jobOf(s, flow, { usesSession: true }), depsOf(s, fake, { checkSession }));
		const attempt = await attemptOf(s, 'account', 'password');

		assert.equal(gone.expired, true);
		assert.deepEqual(attempt && { outcome: attempt.outcome, reason: attempt.reason }, {
			outcome: 'couldnt',
			reason: expiredReason,
		});
		assert.equal((await recipesOf(s, 'account', 'password'))?.recipe?.broken, null);
		assert.equal(fake.calls.length, 0);
	}
);

/** A recipe for the app of `startSsoSite`: open /start, click a link, end on its page. */
const ssoRecipe = (link: string, pathname: string): Recipe => ({
	...openRecipe(pathname, link.toLowerCase()),
	steps: [
		{ do: 'open', value: '/start' },
		{ do: 'click', target: { role: 'link', name: link } },
	],
});

test('an expiry seen as an off-host login stops the session flows and runs Claude for none', { skip }, async (t) => {
	const sso = await startSsoSite();

	t.after(() => sso.close());

	const s = await setup(t, { site: sso });
	const flow = flowOf('dash', '/start', [screenOf('dash', 'Dashboard'), screenOf('dash-other', 'Other')], 'logged-in');
	let checks = 0;

	// The session ended on the server: the dashboard sends the page to the identity provider's login.
	await s.recipes.save(s.project.id, refFor('dash', 'dash'), null, ssoRecipe('Dashboard', '/dash'));

	const fake = fakeClaude(async () => ({
		screens: [{ id: 'dash-other', outcome: 'couldnt', reason: 'Not reached.' }],
	}));
	const outcome = await takeFlow(
		jobOf(s, flow, { usesSession: true }),
		depsOf(s, fake, { checkSession: async () => (checks++, false) })
	);
	const other = await attemptOf(s, 'dash', 'dash-other');

	assert.equal(outcome.expired, true);
	assert.equal(fake.calls.length, 0);
	assert.equal(checks, 1);
	assert.deepEqual(other && { outcome: other.outcome, reason: other.reason }, {
		outcome: 'couldnt',
		reason: expiredReason,
	});
	// The expiry is not the recipe's fault.
	assert.equal((await recipesOf(s, 'dash', 'dash'))?.recipe?.broken, null);
	assert.deepEqual(
		sso.idpRequests.filter((request) => !request.startsWith('GET ')),
		[]
	);
});

test('a redirect off host after the replay ended is never photographed', { skip, timeout: 60_000 }, async (t) => {
	const sso = await startSsoSite();

	t.after(() => sso.close());

	const s = await setup(t, { site: sso });
	const flow = flowOf('later', '/start', [screenOf('later', 'Later')]);

	// /later keeps a request in flight, so each settle runs to its limit, and goes to another host
	// 7.5 s after it loaded: after the replay's end check, during the settle before the screenshot.
	await s.recipes.save(s.project.id, refFor('later', 'later'), null, ssoRecipe('Later', '/later'));

	const fake = fakeClaude(async () => ({ screens: [{ id: 'later', outcome: 'couldnt', reason: 'Not reached.' }] }));

	await takeFlow(jobOf(s, flow), depsOf(s, fake));

	assert.ok(sso.idpRequests.includes('GET /login'), 'the page did go to the other host');
	assert.equal((await recipesOf(s, 'later', 'later'))?.recipe?.broken, guardSentences.offHost);
	assert.ok(!(await exists(captureFile(s.folder, 'later', 1, 'later', 'default'))));
	assert.notEqual((await attemptOf(s, 'later', 'later'))?.outcome, 'taken');
});

test(
	'an expiry seen as a login on another host during the last settle is an expiry',
	{ skip, timeout: 60_000 },
	async (t) => {
		const sso = await startSsoSite();

		t.after(() => sso.close());

		const s = await setup(t, { site: sso });
		const flow = flowOf('later', '/start', [screenOf('later', 'Later')], 'logged-in');
		let checks = 0;

		// /later goes to the identity provider during the settle before the screenshot (see the test above).
		await s.recipes.save(s.project.id, refFor('later', 'later'), null, ssoRecipe('Later', '/later'));

		const fake = fakeClaude(async () => ({ screens: [{ id: 'later', outcome: 'couldnt', reason: 'Not reached.' }] }));
		const outcome = await takeFlow(
			jobOf(s, flow, { usesSession: true }),
			depsOf(s, fake, { checkSession: async () => (checks++, false) })
		);

		assert.ok(sso.idpRequests.includes('GET /login'), 'the page did go to the other host');
		assert.equal(outcome.expired, true);
		assert.equal(checks, 1);
		assert.equal(fake.calls.length, 0);
		// The expiry is not the recipe's fault.
		assert.equal((await recipesOf(s, 'later', 'later'))?.recipe?.broken, null);
		assert.ok(!(await exists(captureFile(s.folder, 'later', 1, 'later', 'default'))));
	}
);

test('a page that goes to another host during the shot is dropped', { skip }, async (t) => {
	const sso = await startSsoSite();

	t.after(() => sso.close());

	const s = await setup(t, { site: sso });
	const flow = flowOf('shot', '/start', [screenOf('shot', 'Shot')]);

	// /shot goes to another host the moment the masking changes the page.
	await s.recipes.save(s.project.id, refFor('shot', 'shot'), null, ssoRecipe('Shot', '/shot'));

	const fake = fakeClaude(async () => ({ screens: [{ id: 'shot', outcome: 'couldnt', reason: 'Not reached.' }] }));

	await takeFlow(jobOf(s, flow), depsOf(s, fake));

	assert.ok(sso.idpRequests.includes('GET /login'), 'the page did go to the other host');
	assert.equal((await recipesOf(s, 'shot', 'shot'))?.recipe?.broken, guardSentences.offHost);
	assert.ok(!(await exists(captureFile(s.folder, 'shot', 1, 'shot', 'default'))));
	assert.notEqual((await attemptOf(s, 'shot', 'shot'))?.outcome, 'taken');
});

test('a pop-up opened during the shot is never photographed, and never asks the session', { skip }, async (t) => {
	const sso = await startSsoSite();

	t.after(() => sso.close());

	const s = await setup(t, { site: sso });
	const flow = flowOf('shot', '/start', [screenOf('shot', 'Shot')], 'logged-in');
	let checks = 0;

	// /shot-window opens a new window the moment the masking changes the page.
	await s.recipes.save(s.project.id, refFor('shot', 'shot'), null, ssoRecipe('Shot window', '/shot-window'));

	const fake = fakeClaude(async () => ({ screens: [{ id: 'shot', outcome: 'couldnt', reason: 'Not reached.' }] }));
	const outcome = await takeFlow(
		jobOf(s, flow, { usesSession: true }),
		depsOf(s, fake, { checkSession: async () => (checks++, false) })
	);

	assert.equal(outcome.expired, false);
	assert.equal(checks, 0);
	assert.equal((await recipesOf(s, 'shot', 'shot'))?.recipe?.broken, guardSentences.popup);
	assert.ok(!(await exists(captureFile(s.folder, 'shot', 1, 'shot', 'default'))));
	assert.notEqual((await attemptOf(s, 'shot', 'shot'))?.outcome, 'taken');
});

test('a screenshot that fails after a good replay keeps the recipe', { skip }, async (t) => {
	const s = await setup(t);
	const flow = flowOf('no-shot', '/no-shot', [screenOf('no-shot', 'No shot')]);
	const fake = fakeClaude(never);

	await s.recipes.save(s.project.id, refFor('no-shot', 'no-shot'), null, openRecipe('/no-shot', 'no shot'));

	const outcome = await takeFlow(jobOf(s, flow), depsOf(s, fake));
	const attempt = await attemptOf(s, 'no-shot', 'no-shot');

	assert.deepEqual(attempt && { outcome: attempt.outcome, reason: attempt.reason }, {
		outcome: 'couldnt',
		reason: "Couldn't take the screenshot.",
	});
	assert.equal((await recipesOf(s, 'no-shot', 'no-shot'))?.recipe?.broken, null);
	assert.equal(fake.calls.length, 0);
	assert.equal(outcome.couldnt, 1);
});

test('the progress line stops when the Claude run ends', { skip }, async (t) => {
	const s = await setup(t);
	let ended = false;
	const late: string[] = [];
	const instant: RunClaude = async () => {
		ended = true;

		return { ok: false, code: 1, stdout: '', stderr: '' };
	};

	await takeFlow(
		jobOf(s, offersFlow()),
		depsOf(s, instant, { onScreen: (name) => (ended ? late.push(name) : undefined) })
	);
	await new Promise((done) => setTimeout(done, 100));

	assert.deepEqual(late, []);
});

const twoWidths: Variants = { widths: [1440, 390], themes: ['light'], languages: [] };
const onlyNarrow = (s: Setup) => variantList(s.project.variants).filter((variant) => variant.name === '390');

test('a run of only the 390 variant replays its own recipe and leaves the shared one alone', { skip }, async (t) => {
	const s = await setup(t, { variants: twoWidths });
	const flow = flowOf('offers', '/offers', [screenOf('offer-42', 'Offer 42')]);
	const ref = refFor('offers', 'offer-42');
	const shared: Recipe = { ...offer42Recipe, end: { ...offer42Recipe.end, heading: 'old' } };

	await s.recipes.save(s.project.id, ref, null, shared);
	await s.recipes.save(s.project.id, ref, '390', offer42Recipe);

	const fake = fakeClaude(async () => {
		throw new Error('Claude is not needed.');
	});
	const outcome = await takeFlow({ ...jobOf(s, flow), variants: onlyNarrow(s) }, depsOf(s, fake));
	const recipes = await recipesOf(s, 'offers', 'offer-42');

	assert.equal(fake.calls.length, 0);
	assert.ok(await exists(captureFile(s.folder, 'offers', 1, 'offer-42', '390')));
	assert.equal((await attemptOf(s, 'offers', 'offer-42'))?.outcome, 'taken');
	assert.equal(outcome.images, 1);
	assert.equal(recipes?.recipe?.broken, null);
	assert.equal(recipes?.byVariant['390']?.broken, null);
});

test(
	"a run of only the 390 variant saves Claude's path under 390, and the shared recipe stays",
	{ skip },
	async (t) => {
		const s = await setup(t, { variants: twoWidths });
		const flow = flowOf('offers', '/offers', [screenOf('new-offer', 'New offer')]);
		const ref = refFor('offers', 'new-offer');
		const shared: Recipe = { ...offerRecipe, end: { ...offerRecipe.end, heading: 'old heading' } };

		await s.recipes.save(s.project.id, ref, null, shared);

		const fake = fakeClaude(async (tools) => {
			await ok(tools, 'open', { path: '/offers' });
			await ok(tools, 'click', { ref: await refOf(tools, 'link', 'New offer') });
			await ok(tools, 'capture', { screenId: 'new-offer' });

			return { screens: [{ id: 'new-offer', outcome: 'reached' }] };
		});

		await takeFlow({ ...jobOf(s, flow), variants: onlyNarrow(s) }, depsOf(s, fake));

		const recipes = await recipesOf(s, 'offers', 'new-offer');

		assert.equal(fake.calls.length, 1);
		assert.equal(recipes?.byVariant['390']?.steps.length, 2);
		assert.equal(recipes?.byVariant['390']?.broken, null);
		// The shared recipe is what it was: not replaced, not marked broken.
		assert.equal(recipes?.recipe?.end.heading, 'old heading');
		assert.equal(recipes?.recipe?.broken, null);
		assert.ok(await exists(captureFile(s.folder, 'offers', 1, 'new-offer', '390')));
	}
);

test('one screenshot that fails to save does not drop the others of the Claude run', { skip }, async (t) => {
	const s = await setup(t);
	const flow = flowOf('offers', '/offers', [
		screenOf('first', 'First'),
		screenOf('second', 'Second'),
		screenOf('third', 'Third'),
	]);
	const captures: FlowDeps['captures'] = {
		...s.captures,
		saveImage: (projectId, ref, variant, png, meta) =>
			ref.screenId === 'second'
				? Promise.reject(new Error('disk full'))
				: s.captures.saveImage(projectId, ref, variant, png, meta),
	};
	const fake = fakeClaude(async (tools) => {
		await ok(tools, 'open', { path: '/offers' });
		for (const screenId of ['first', 'second', 'third']) await ok(tools, 'capture', { screenId });

		return { screens: ['first', 'second', 'third'].map((id) => ({ id, outcome: 'reached' as const })) };
	});
	const outcome = await takeFlow(jobOf(s, flow), depsOf(s, fake, { captures }));

	assert.ok(await exists(captureFile(s.folder, 'offers', 1, 'first', 'default')));
	assert.ok(!(await exists(captureFile(s.folder, 'offers', 2, 'second', 'default'))));
	assert.ok(await exists(captureFile(s.folder, 'offers', 3, 'third', 'default')));
	assert.equal((await attemptOf(s, 'offers', 'first'))?.outcome, 'taken');
	assert.deepEqual(
		await attemptOf(s, 'offers', 'second').then((attempt) => attempt && [attempt.outcome, attempt.reason]),
		['couldnt', "Couldn't save the screenshot."]
	);
	assert.equal((await attemptOf(s, 'offers', 'third'))?.outcome, 'taken');
	// Claude's path to the screen whose image could not be saved is kept.
	assert.equal(typeof (await recipesOf(s, 'offers', 'second'))?.recipe?.steps.length, 'number');
	assert.deepEqual(
		{ taken: outcome.taken, couldnt: outcome.couldnt, images: outcome.images },
		{ taken: 2, couldnt: 1, images: 2 }
	);
});

test('a replayed screenshot that fails to save is recorded, and the next screen still goes', { skip }, async (t) => {
	const s = await setup(t);
	const flow = offersFlow();

	await s.recipes.save(s.project.id, refFor('offers', 'new-offer'), null, offerRecipe);
	await s.recipes.save(s.project.id, refFor('offers', 'offer-42'), null, offer42Recipe);

	const captures: FlowDeps['captures'] = {
		...s.captures,
		saveImage: (projectId, ref, variant, png, meta) =>
			ref.screenId === 'new-offer'
				? Promise.reject(new Error('disk full'))
				: s.captures.saveImage(projectId, ref, variant, png, meta),
	};
	const outcome = await takeFlow(
		jobOf(s, flow),
		depsOf(
			s,
			fakeClaude(async () => {
				throw new Error('Claude is not needed.');
			}),
			{ captures }
		)
	);

	assert.deepEqual(
		await attemptOf(s, 'offers', 'new-offer').then((attempt) => attempt && [attempt.outcome, attempt.reason]),
		['couldnt', "Couldn't save the screenshot."]
	);
	assert.equal((await attemptOf(s, 'offers', 'offer-42'))?.outcome, 'taken');
	assert.equal((await recipesOf(s, 'offers', 'new-offer'))?.recipe?.broken, null);
	assert.deepEqual(
		{ taken: outcome.taken, couldnt: outcome.couldnt, images: outcome.images },
		{ taken: 1, couldnt: 1, images: 1 }
	);
});

test(
	'a run of only the 390 variant marks its own recipe broken when it fails, not the shared one',
	{ skip },
	async (t) => {
		const s = await setup(t, { variants: twoWidths });
		const flow = flowOf('offers', '/offers', [screenOf('offer-42', 'Offer 42')]);
		const ref = refFor('offers', 'offer-42');

		await s.recipes.save(s.project.id, ref, null, offer42Recipe);
		await s.recipes.save(s.project.id, ref, '390', { ...offer42Recipe, end: { ...offer42Recipe.end, heading: 'old' } });

		const fake = fakeClaude(async () => ({ screens: [{ id: 'offer-42', outcome: 'couldnt', reason: 'Too narrow.' }] }));

		await takeFlow({ ...jobOf(s, flow), variants: onlyNarrow(s) }, depsOf(s, fake));

		const recipes = await recipesOf(s, 'offers', 'offer-42');

		assert.equal(typeof recipes?.byVariant['390']?.broken, 'string');
		assert.equal(recipes?.recipe?.broken, null);
		assert.equal((await attemptOf(s, 'offers', 'offer-42'))?.outcome, 'recipe-broke');
	}
);

test("a flow's Claude run names the model it was given", { skip }, async (t) => {
	const s = await setup(t);
	const fake = fakeClaude(async () => ({ screens: [] }));

	await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake, { model: 'haiku' }));

	const args = fake.calls[0]?.args ?? [];

	assert.equal(fake.calls.length, 1);
	assert.ok(args.includes('--model'));
	assert.equal(args[args.indexOf('--model') + 1], 'haiku');
	assert.equal(args[args.indexOf('--effort') + 1], 'medium');
	assert.equal(args[args.indexOf('--output-format') + 1], 'stream-json');
});

const modelOf = (args: string[] = []) => args[args.indexOf('--model') + 1];

/** The first try reaches "New offer" and gives up on "Offer 42" after a look. */
async function reachNewOfferOnly(tools: Tools): Promise<FakeAnswer> {
	await ok(tools, 'open', { path: '/offers' });
	await ok(tools, 'click', { ref: await refOf(tools, 'link', 'New offer') });
	await ok(tools, 'capture', { screenId: 'new-offer' });
	await ok(tools, 'look');

	return {
		screens: [
			{ id: 'new-offer', outcome: 'reached' },
			{ id: 'offer-42', outcome: 'couldnt', reason: 'No link found.' },
		],
	};
}

async function reachOffer42(tools: Tools): Promise<FakeAnswer> {
	await ok(tools, 'open', { path: '/offers' });
	await ok(tools, 'click', { ref: await refOf(tools, 'link', 'Offer 42') });
	await ok(tools, 'capture', { screenId: 'offer-42' });

	return { screens: [{ id: 'offer-42', outcome: 'reached' }] };
}

test("a screen Sonnet couldn't reach is retried on Opus and taken", { skip }, async (t) => {
	const s = await setup(t);
	const fake = fakeClaude((tools) =>
		modelOf(fake.calls.at(-1)?.args) === 'opus' ? reachOffer42(tools) : reachNewOfferOnly(tools)
	);
	const recorded: string[] = [];
	const outcome = await takeFlow(
		jobOf(s, offersFlow()),
		depsOf(s, fake, {
			retryOnOpus: true,
			captures: {
				...s.captures,
				recordAttempt: async (id, ref, attempt) => {
					recorded.push(`${ref.screenId}: ${attempt.outcome}`);
					await s.captures.recordAttempt(id, ref, attempt);
				},
			},
		})
	);
	const retry = fake.calls[1]?.args ?? [];
	const after = (flag: string) => retry[retry.indexOf(flag) + 1];

	assert.equal(fake.calls.length, 2);
	assert.equal(modelOf(fake.calls[0]?.args), 'sonnet');
	assert.equal(after('--model'), 'opus');
	assert.equal(after('--effort'), 'medium');
	// The retry is for the screen not reached only, with the same tools and limits.
	assert.ok(String(retry[1]).includes('- offer-42:'));
	assert.ok(!String(retry[1]).includes('- new-offer:'));
	assert.equal(after('--tools'), 'Read,Grep,Glob');
	assert.equal(after('--setting-sources'), 'user');
	assert.ok(after('--settings')?.includes(`Read(/${s.dataDir}/**)`));

	const first = await attemptOf(s, 'offers', 'new-offer');
	const second = await attemptOf(s, 'offers', 'offer-42');

	assert.deepEqual(first && [first.outcome, first.model], ['taken', 'sonnet']);
	assert.deepEqual(second && [second.outcome, second.reason, second.model], ['taken', null, 'opus']);
	assert.deepEqual(
		second?.tried.map((step) => step.tool),
		['open', 'look', 'click', 'capture']
	);
	// Each screen's attempt is recorded once: the retried one from the retry's result.
	assert.deepEqual(recorded, ['new-offer: taken', 'offer-42: taken']);
	assert.deepEqual(
		{ taken: outcome.taken, couldnt: outcome.couldnt, images: outcome.images },
		{ taken: 2, couldnt: 0, images: 2 }
	);
	assert.ok(await exists(path.join(s.folder, 'offers', '02-offer-42', 'default.png')));
	assert.deepEqual((await recipesOf(s, 'offers', 'offer-42'))?.recipe?.steps, offer42Recipe.steps);
	assert.deepEqual(await readdir(path.join(s.dataDir, 'runs')), []);
});

test("a screen Opus couldn't reach either is recorded once, with what the retry said", { skip }, async (t) => {
	const s = await setup(t);
	const fake = fakeClaude(async (tools) => {
		if (modelOf(fake.calls.at(-1)?.args) !== 'opus') return reachNewOfferOnly(tools);
		await ok(tools, 'open', { path: '/offers' });

		return { screens: [{ id: 'offer-42', outcome: 'couldnt', reason: 'Still no link.' }] };
	});
	const outcome = await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake, { retryOnOpus: true }));
	const attempt = await attemptOf(s, 'offers', 'offer-42');

	assert.equal(fake.calls.length, 2);
	assert.deepEqual(attempt && [attempt.outcome, attempt.reason, attempt.model], ['couldnt', 'Still no link.', 'opus']);
	assert.deepEqual(
		attempt?.tried.map((step) => step.tool),
		['open']
	);
	assert.deepEqual({ taken: outcome.taken, couldnt: outcome.couldnt }, { taken: 1, couldnt: 1 });
});

test('a screen refused by a guard is not retried', { skip }, async (t) => {
	const s = await setup(t);
	const fake = fakeClaude(async (tools) => {
		await ok(tools, 'open', { path: '/offers' });

		const refusal = await tools.call('open', { path: 'https://other.example/offers/42' });

		assert.equal(refusal.isError, true);

		return {
			screens: [
				{ id: 'new-offer', outcome: 'couldnt', reason: 'It is on another host.' },
				{ id: 'offer-42', outcome: 'couldnt', reason: 'It is on another host.' },
			],
		};
	});
	const outcome = await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake, { retryOnOpus: true }));
	const attempt = await attemptOf(s, 'offers', 'offer-42');

	assert.equal(fake.calls.length, 1);
	assert.equal(typeof attempt?.tried.at(-1)?.refused, 'string');
	assert.deepEqual(attempt && [attempt.outcome, attempt.reason, attempt.model], [
		'couldnt',
		'It is on another host.',
		'sonnet',
	]);
	assert.equal(outcome.couldnt, 2);
});

test('no retry after the login expired', { skip }, async (t) => {
	// "Log out now" ends the session on the server, so this test gets a site of its own.
	const ownSite = await startLoginSite();

	t.after(() => ownSite.close());

	const s = await setup(t, { site: ownSite });
	const fake = fakeClaude(async (tools) => {
		await ok(tools, 'open', { path: '/app' });
		await tools.call('click', { ref: await refOf(tools, 'link', 'Log out now') });

		return { screens: [] };
	});
	const outcome = await takeFlow(
		jobOf(s, appFlow(), { usesSession: true }),
		depsOf(s, fake, { retryOnOpus: true, checkSession: async () => false })
	);

	assert.equal(outcome.expired, true);
	assert.equal(fake.calls.length, 1);
	assert.equal((await attemptOf(s, 'app', 'app-home'))?.reason, expiredReason);
});

test('no retry after a cancel', { skip }, async (t) => {
	const s = await setup(t);
	const cancel = new AbortController();
	const fake = fakeClaude(async (tools) => {
		await ok(tools, 'open', { path: '/offers' });
		cancel.abort();

		return never();
	});

	await takeFlow(jobOf(s, offersFlow(), { signal: cancel.signal }), depsOf(s, fake, { retryOnOpus: true }));

	assert.equal(fake.calls.length, 1);
	assert.equal(await attemptOf(s, 'offers', 'offer-42'), null);
});

test('no retry after a stop', { skip }, async (t) => {
	const s = await setup(t);
	let stopped = false;
	const fake = fakeClaude(async (tools) => {
		const answer = await reachNewOfferOnly(tools);

		// The run reached its stop percent while this try ran.
		stopped = true;

		return answer;
	});

	await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake, { retryOnOpus: true, stopped: () => stopped }));

	const attempt = await attemptOf(s, 'offers', 'offer-42');

	assert.equal(fake.calls.length, 1);
	assert.deepEqual(attempt && [attempt.outcome, attempt.reason, attempt.model], [
		'couldnt',
		'No link found.',
		'sonnet',
	]);
});

test('no retry when the capture model is Opus', { skip }, async (t) => {
	const s = await setup(t);
	const fake = fakeClaude(reachNewOfferOnly);

	await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake, { retryOnOpus: true, model: 'opus' }));

	const attempt = await attemptOf(s, 'offers', 'offer-42');

	assert.equal(fake.calls.length, 1);
	assert.deepEqual(attempt && [attempt.outcome, attempt.model], ['couldnt', 'opus']);
});

test('no retry when the switch is off', { skip }, async (t) => {
	const s = await setup(t);
	const fake = fakeClaude(reachNewOfferOnly);

	await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake, { retryOnOpus: false }));

	assert.equal(fake.calls.length, 1);
	assert.equal((await attemptOf(s, 'offers', 'offer-42'))?.reason, 'No link found.');
});

test('no retry when every screen was taken, and a replayed screen names no model', { skip }, async (t) => {
	const s = await setup(t);

	await s.recipes.save(s.project.id, refFor('offers', 'new-offer'), null, offerRecipe);

	const fake = fakeClaude(reachOffer42);

	await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake, { retryOnOpus: true }));

	assert.equal(fake.calls.length, 1);
	assert.equal((await attemptOf(s, 'offers', 'new-offer'))?.model, undefined);
	assert.equal((await attemptOf(s, 'offers', 'offer-42'))?.model, 'sonnet');
});

test('the retry has its own time budget', { skip }, async (t) => {
	const s = await setup(t);
	const flow = flowOf('offers', '/offers', [screenOf('offer-42', 'Offer 42')]);
	// The first try uses up the flow's whole time; the retry answers well inside a budget of its own.
	const fake = fakeClaude(async () => {
		if (modelOf(fake.calls.at(-1)?.args) !== 'opus') return never();
		await new Promise((done) => setTimeout(done, 300));

		return { screens: [{ id: 'offer-42', outcome: 'couldnt', reason: 'Still no link.' }] };
	});

	await takeFlow(jobOf(s, flow), depsOf(s, fake, { retryOnOpus: true, flowTimeoutMs: 2500 }));

	const attempt = await attemptOf(s, 'offers', 'offer-42');

	assert.equal(fake.calls.length, 2);
	assert.equal(modelOf(fake.calls[1]?.args), 'opus');
	// With only what was left of the first try's time, the retry would have been cut off as too many steps.
	assert.deepEqual(attempt && [attempt.outcome, attempt.reason, attempt.model], ['couldnt', 'Still no link.', 'opus']);
});

test('a screen the retry takes gets its other variants by replay', { skip }, async (t) => {
	const s = await setup(t, { variants: { widths: [1440, 390], themes: ['light'], languages: [] } });
	const flow = flowOf('offers', '/offers', [screenOf('offer-42', 'Offer 42')]);
	const fake = fakeClaude(async (tools) => {
		if (modelOf(fake.calls.at(-1)?.args) === 'opus') return reachOffer42(tools);
		await ok(tools, 'open', { path: '/offers' });

		return { screens: [{ id: 'offer-42', outcome: 'couldnt', reason: 'No link found.' }] };
	});
	const outcome = await takeFlow(jobOf(s, flow), depsOf(s, fake, { retryOnOpus: true }));
	const [wide, narrow] = variantList(s.project.variants).map((variant) => variant.name);

	// Once per flow, in the default variant: the other variant replays the recipe the retry saved.
	assert.equal(fake.calls.length, 2);
	assert.deepEqual(
		fake.calls.map((call) => modelOf(call.args)),
		['sonnet', 'opus']
	);
	assert.ok(await exists(captureFile(s.folder, 'offers', 1, 'offer-42', String(wide))));
	assert.ok(await exists(captureFile(s.folder, 'offers', 1, 'offer-42', String(narrow))));
	assert.deepEqual(
		{ taken: outcome.taken, images: outcome.images, missed: outcome.missedImages },
		{ taken: 1, images: 2, missed: [] }
	);
	assert.equal((await attemptOf(s, 'offers', 'offer-42'))?.model, 'opus');
});

test(
	'a screen left after a step the tools refused for another reason is still retried on Opus',
	{ skip },
	async (t) => {
		const s = await setup(t);
		const fake = fakeClaude(async (tools) => {
			if (modelOf(fake.calls.at(-1)?.args) === 'opus') return reachOffer42(tools);

			await ok(tools, 'open', { path: '/offers' });
			await ok(tools, 'click', { ref: await refOf(tools, 'link', 'New offer') });
			await ok(tools, 'capture', { screenId: 'new-offer' });

			// Not a guard: the element is not there. A stronger model may well find the right one.
			const missing = await tools.call('click', { ref: 'e999' });

			assert.equal(missing.isError, true);

			return {
				screens: [
					{ id: 'new-offer', outcome: 'reached' },
					{ id: 'offer-42', outcome: 'couldnt', reason: 'No link found.' },
				],
			};
		});
		const outcome = await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake, { retryOnOpus: true }));
		const attempt = await attemptOf(s, 'offers', 'offer-42');

		assert.equal(fake.calls.length, 2);
		assert.equal(modelOf(fake.calls[1]?.args), 'opus');
		assert.deepEqual(attempt && [attempt.outcome, attempt.model], ['taken', 'opus']);
		assert.deepEqual({ taken: outcome.taken, couldnt: outcome.couldnt }, { taken: 2, couldnt: 0 });
	}
);

test('a guard refusal followed by a step that went through still stops the retry', { skip }, async (t) => {
	const s = await setup(t);
	const fake = fakeClaude(async (tools) => {
		await ok(tools, 'open', { path: '/offers' });

		const refusal = await tools.call('open', { path: 'https://other.example/offers/42' });

		assert.equal(refusal.isError, true);
		await ok(tools, 'open', { path: '/offers' });
		await ok(tools, 'look');

		return {
			screens: [
				{ id: 'new-offer', outcome: 'couldnt', reason: 'It is on another host.' },
				{ id: 'offer-42', outcome: 'couldnt', reason: 'It is on another host.' },
			],
		};
	});

	await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake, { retryOnOpus: true }));

	const attempt = await attemptOf(s, 'offers', 'offer-42');

	assert.equal(fake.calls.length, 1);
	assert.equal(attempt?.tried.at(-1)?.refused, null);
	assert.equal(attempt?.model, 'sonnet');
});

test('a guard refusal before another screen was captured still stops the retry', { skip }, async (t) => {
	const s = await setup(t);
	const fake = fakeClaude(async (tools) => {
		await ok(tools, 'open', { path: '/offers' });

		// The step toward Offer 42 is refused, then Claude takes another screen: the refusal is not in the steps left.
		const refusal = await tools.call('open', { path: 'https://other.example/offers/42' });

		assert.equal(refusal.isError, true);
		await ok(tools, 'click', { ref: await refOf(tools, 'link', 'New offer') });
		await ok(tools, 'capture', { screenId: 'new-offer' });

		return {
			screens: [
				{ id: 'new-offer', outcome: 'reached' },
				{ id: 'offer-42', outcome: 'couldnt', reason: 'It is on another host.' },
			],
		};
	});
	const outcome = await takeFlow(jobOf(s, offersFlow()), depsOf(s, fake, { retryOnOpus: true }));
	const attempt = await attemptOf(s, 'offers', 'offer-42');

	assert.equal(fake.calls.length, 1);
	assert.deepEqual(attempt && [attempt.outcome, attempt.model], ['couldnt', 'sonnet']);
	assert.deepEqual({ taken: outcome.taken, couldnt: outcome.couldnt }, { taken: 1, couldnt: 1 });
});

/** A flow of one screen, "New offer", whose saved steps no longer match the page. */
async function brokenNewOfferSetup(t: TestContext) {
	const s = await setup(t);
	const flow = flowOf('offers', '/offers', [screenOf('new-offer', 'New offer')]);

	await s.recipes.save(s.project.id, refFor('offers', 'new-offer'), null, {
		...offerRecipe,
		end: { ...offerRecipe.end, heading: 'old heading' },
	});

	return { s, flow };
}

async function reachNewOffer(tools: Tools): Promise<FakeAnswer> {
	await ok(tools, 'open', { path: '/offers' });
	await ok(tools, 'click', { ref: await refOf(tools, 'link', 'New offer') });
	await ok(tools, 'capture', { screenId: 'new-offer' });

	return { screens: [{ id: 'new-offer', outcome: 'reached' }] };
}

test(
	'a screen whose recipe broke and Sonnet could not reach is retried on Opus and recorded as fixed',
	{ skip },
	async (t) => {
		const { s, flow } = await brokenNewOfferSetup(t);
		const fake = fakeClaude((tools) =>
			modelOf(fake.calls.at(-1)?.args) === 'opus'
				? reachNewOffer(tools)
				: Promise.resolve({ screens: [{ id: 'new-offer', outcome: 'couldnt' as const, reason: 'The link is gone.' }] })
		);
		const outcome = await takeFlow(jobOf(s, flow), depsOf(s, fake, { retryOnOpus: true }));
		const attempt = await attemptOf(s, 'offers', 'new-offer');

		assert.equal(fake.calls.length, 2);
		assert.equal(modelOf(fake.calls[1]?.args), 'opus');
		assert.ok(String(fake.calls[1]?.args[1]).includes('- new-offer:'));
		assert.deepEqual(attempt && [attempt.outcome, attempt.model], ['recipe-fixed', 'opus']);
		assert.deepEqual({ taken: outcome.taken, couldnt: outcome.couldnt }, { taken: 1, couldnt: 0 });
	}
);

test('a screen whose recipe broke stays recipe-broke when Opus cannot reach it either', { skip }, async (t) => {
	const { s, flow } = await brokenNewOfferSetup(t);
	const fake = fakeClaude(async () => ({
		screens: [{ id: 'new-offer', outcome: 'couldnt', reason: 'The link is gone.' }],
	}));
	const outcome = await takeFlow(jobOf(s, flow), depsOf(s, fake, { retryOnOpus: true }));
	const attempt = await attemptOf(s, 'offers', 'new-offer');

	assert.equal(fake.calls.length, 2);
	assert.equal(modelOf(fake.calls[1]?.args), 'opus');
	assert.deepEqual(attempt && [attempt.outcome, attempt.reason, attempt.model], [
		'recipe-broke',
		'The link is gone.',
		'opus',
	]);
	assert.deepEqual({ taken: outcome.taken, recipeBroke: outcome.recipeBroke }, { taken: 0, recipeBroke: 1 });
});

test('the retry gets a share of the flow time in proportion to its screens', () => {
	const minute = 60_000;

	// A quarter of the screens: a quarter of the time, but never less than three minutes.
	assert.equal(opusRetryBudgetMs(10 * minute, 1, 4), 3 * minute);
	assert.equal(opusRetryBudgetMs(10 * minute, 3, 4), 7.5 * minute);
	assert.equal(opusRetryBudgetMs(10 * minute, 4, 4), 10 * minute);
	// Never above the flow's own time.
	assert.equal(opusRetryBudgetMs(2 * minute, 1, 4), 2 * minute);
	assert.equal(opusRetryBudgetMs(2500, 1, 1), 2500);
});

const asking = 'Needs a link from the dashboard.';
const token = 'tokAbCdEfGh';
const stillWaiting = 'Still waiting for the designer. Call hand_over again to keep waiting, and nothing else.';
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function until(check: () => boolean) {
	for (let tries = 0; !check(); tries += 1) {
		assert.ok(tries < 600, 'Gave up waiting.');
		await pause(25);
	}
}

/** A recipe with a step by hand: open the entry, the designer makes it, and the page it leads to. */
const entryRecipe: Recipe = {
	steps: [
		{ do: 'open', value: '/entry/example' },
		{
			do: 'hand',
			hand: { reason: asking, note: 'Made an entry.', end: { path: '/entry/{by-hand}', heading: 'your documents' } },
		},
	],
	end: { path: '/entry/{by-hand}', status: 200, heading: 'your documents' },
	language: null,
	savedAt: '2026-11-30T10:00:00.000Z',
	broken: null,
};

const entryFlow = (...ids: string[]) =>
	flowOf(
		'entry',
		'/entry/example',
		ids.map((id) => screenOf(id, id))
	);

/**
 * A designer at the desk of a run: a real desk, and the visible browsers the tools open through it. Each
 * wait that asks gets answered after `delayMs`, as `how` says (`done` after making an entry in the page, or
 * not at all with `how: null`).
 */
function designerOf(
	t: TestContext,
	{ delayMs = 0, how = 'done' }: { delayMs?: number; how?: 'done' | 'skip' | null } = {}
) {
	const waits: RunWait[] = [];
	const browsers: Browser[] = [];
	const state = { asked: 0, error: '' };
	const desk = createHandDesk({
		pollMs: 20,
		onWait: (wait) => void (wait && waits.push(wait)),
		onAsked: () => {
			state.asked += 1;
			if (how) void respond(how).catch((error: unknown) => (state.error = String(error)));
		},
	});

	async function respond(answer: 'done' | 'skip') {
		await pause(delayMs);

		if (answer === 'done') {
			const page = browsers.at(-1)?.contexts().at(-1)?.pages()[0];

			assert.ok(page, 'The designer has a page.');
			await page.goto(`${site.url}entry/${token}`);
			await page.getByLabel('One-time code').fill('123456');
			await page.getByRole('button', { name: 'Verify' }).click();
			await page.getByRole('heading', { name: 'Your documents' }).waitFor();
		}

		assert.equal(await desk.answer({ how: answer, note: 'Made an entry.' }), null);
	}

	t.after(() => Promise.all(browsers.map((open) => open.close().catch(() => undefined))));

	return {
		desk,
		waits,
		browsers,
		state,
		overrides: {
			launchVisible: async () => {
				assert.ok(server);

				const opened = await connectBrowser(server.wsEndpoint());

				browsers.push(opened);

				return opened;
			},
		},
	};
}

/** `hand_over` called again, as Claude does at a still-waiting answer, until the wait is over. */
async function handOver(tools: Tools, reason = asking) {
	let result = await tools.call('hand_over', { reason });

	for (let tries = 0; result.text === stillWaiting && tries < 400; tries++) result = await tools.call('hand_over', {});

	return result;
}

/** `replay` of a screen, kept waiting on the way the same way. */
async function replayOf(tools: Tools, screenId: string) {
	let result = await tools.call('replay', { screenId });

	for (let tries = 0; result.text === stillWaiting && tries < 400; tries++) result = await tools.call('hand_over', {});

	if (result.isError) throw new Error(`replay ${screenId} was refused: ${result.text}`);

	return result.text;
}

/** Claude's part for screens with stored steps: replay, then capture; the answer for each. */
const replayScript =
	(...ids: string[]) =>
	async (tools: Tools) => {
		for (const id of ids) {
			await replayOf(tools, id);
			await ok(tools, 'capture', { screenId: id });
		}

		return { screens: ids.map((id) => ({ id, outcome: 'reached' as const })) };
	};

/** The browser of the deps, counting the contexts a replay opens (the tools use a connection of their own). */
function countingBrowser(real: Browser) {
	const counts = { contexts: 0 };
	const proxy = new Proxy(real, {
		get(target, property) {
			const value = Reflect.get(target, property, target);

			if (property === 'newContext') {
				return (...args: unknown[]) => {
					counts.contexts += 1;

					return value.apply(target, args);
				};
			}

			return typeof value === 'function' ? value.bind(target) : value;
		},
	});

	return { browser: proxy, counts };
}

const fourVariants: Variants = { widths: [1440, 390], themes: ['light', 'dark'], languages: [] };
const twoByTwo: Variants = { widths: [1440, 390], themes: ['light'], languages: ['en', 'hr'] };

test(
	'a screen whose recipe has a step by hand goes to Claude with its stored steps and is not replayed',
	{ skip },
	async (t) => {
		const s = await setup(t);
		const designer = designerOf(t);
		const seen: { settings?: RunSettings; prompt?: string } = {};
		const fake = fakeClaude(async (tools, prompt) => {
			seen.settings = await runSettingsOf(fake);
			seen.prompt = prompt;

			return replayScript('sign')(tools);
		}, designer.overrides);

		assert.ok(browser);
		await s.recipes.save(s.project.id, refFor('entry', 'sign'), null, entryRecipe);

		const counting = countingBrowser(browser);
		const outcome = await takeFlow(
			jobOf(s, entryFlow('sign')),
			depsOf(s, fake, { desk: designer.desk, browser: counting.browser })
		);

		assert.deepEqual(Object.keys(seen.settings?.recipes ?? {}), ['sign']);
		assert.equal(seen.settings?.visible, true);
		assert.match(seen.prompt ?? '', /It has stored steps: call replay with its id, then capture\./);
		assert.equal(counting.counts.contexts, 0);
		assert.equal(fake.calls.length, 1);
		assert.equal(designer.state.error, '');
		assert.deepEqual({ taken: outcome.taken, images: outcome.images }, { taken: 1, images: 1 });
	}
);

test(
	'one pass takes every width and theme: the designer is asked once and every image is saved',
	{ skip },
	async (t) => {
		const s = await setup(t, { variants: fourVariants });
		const designer = designerOf(t);
		const fake = fakeClaude(replayScript('sign'), designer.overrides);

		await s.recipes.save(s.project.id, refFor('entry', 'sign'), null, entryRecipe);

		const counting = countingBrowser(browser as Browser);
		const outcome = await takeFlow(
			jobOf(s, entryFlow('sign')),
			depsOf(s, fake, { desk: designer.desk, browser: counting.browser })
		);

		assert.equal(outcome.images, 4);
		assert.equal(fake.calls.length, 1);
		assert.equal(designer.state.asked, 1);
		assert.deepEqual(outcome.missedImages, []);
		assert.equal(counting.counts.contexts, 0);

		for (const variant of variantList(fourVariants)) {
			assert.ok(await exists(captureFile(s.folder, 'entry', 1, 'sign', variant.name)), variant.name);
		}
	}
);

test('a second language gets a pass of its own with its own variants', { skip }, async (t) => {
	const s = await setup(t, { variants: twoByTwo });
	const designer = designerOf(t);
	const settings: RunSettings[] = [];
	const fake = fakeClaude(async (tools) => {
		settings.push(await runSettingsOf(fake));

		return replayScript('sign')(tools);
	}, designer.overrides);

	await s.recipes.save(s.project.id, refFor('entry', 'sign'), null, entryRecipe);

	const outcome = await takeFlow(jobOf(s, entryFlow('sign')), depsOf(s, fake, { desk: designer.desk }));

	assert.equal(fake.calls.length, 2);
	assert.equal(designer.state.asked, 2);
	assert.deepEqual(
		settings.map((one) => one.variants.map((variant) => variant.name)),
		[['1440-en', '390-en'].map((name) => name), ['1440-hr', '390-hr']]
	);
	assert.deepEqual(
		settings.map((one) => one.variant.name),
		['1440-en', '1440-hr']
	);
	assert.equal(outcome.images, 4);
	assert.deepEqual(outcome.missedImages, []);
});

test(
	'a screen taken with a step by hand is not replayed for the other variants of its language',
	{ skip },
	async (t) => {
		const s = await setup(t, { variants: fourVariants });
		const designer = designerOf(t);
		const fake = fakeClaude(replayScript('sign'), designer.overrides);

		await s.recipes.save(s.project.id, refFor('entry', 'sign'), null, entryRecipe);

		const counting = countingBrowser(browser as Browser);

		await takeFlow(jobOf(s, entryFlow('sign')), depsOf(s, fake, { desk: designer.desk, browser: counting.browser }));

		assert.equal(counting.counts.contexts, 0);
		assert.equal(fake.calls.length, 1);
	}
);

test('a screen with no step by hand in the same flow is replayed as before', { skip }, async (t) => {
	const s = await setup(t, { variants: { widths: [1440, 390], themes: ['light'], languages: [] } });
	const designer = designerOf(t);
	const fake = fakeClaude(replayScript('sign'), designer.overrides);
	const flow = flowOf('entry', '/entry/example', [screenOf('plain', 'Plain'), screenOf('sign', 'Sign')]);

	await s.recipes.save(s.project.id, refFor('entry', 'plain'), null, openRecipe('/offers/new', 'new offer'));
	await s.recipes.save(s.project.id, refFor('entry', 'sign'), null, entryRecipe);

	const counting = countingBrowser(browser as Browser);
	const outcome = await takeFlow(jobOf(s, flow), depsOf(s, fake, { desk: designer.desk, browser: counting.browser }));

	// The plain screen is replayed in each of the two widths; the other one never is.
	assert.equal(counting.counts.contexts, 2);
	assert.equal(fake.calls.length, 1);
	assert.equal(outcome.images, 4);
	assert.deepEqual(outcome.missedImages, []);
	assert.ok(await exists(captureFile(s.folder, 'entry', 1, 'plain', '390')));
	assert.ok(await exists(captureFile(s.folder, 'entry', 2, 'sign', '390')));
});

test("the time waited for the designer does not count against the flow's time", { skip }, async (t) => {
	const s = await setup(t);
	const designer = designerOf(t, { delayMs: 3000 });
	const fake = fakeClaude(replayScript('sign'), designer.overrides);

	await s.recipes.save(s.project.id, refFor('entry', 'sign'), null, entryRecipe);

	const outcome = await takeFlow(
		jobOf(s, entryFlow('sign')),
		depsOf(s, fake, { desk: designer.desk, flowTimeoutMs: 2000 })
	);
	const attempt = await attemptOf(s, 'entry', 'sign');

	assert.equal(designer.state.error, '');
	assert.equal(attempt?.outcome, 'taken');
	assert.equal(outcome.taken, 1);
});

test(
	"a skipped step leaves its screens couldn't reach with the reason, and is not retried on Opus",
	{ skip },
	async (t) => {
		const s = await setup(t);
		const designer = designerOf(t, { how: 'skip' });
		const fake = fakeClaude(async (tools) => {
			await ok(tools, 'open', { path: '/entry/example' });

			const result = await handOver(tools);

			assert.equal(result.isError, true);

			return { screens: [{ id: 'sign', outcome: 'couldnt' as const, reason: handSentences.skipped }] };
		}, designer.overrides);
		const outcome = await takeFlow(
			jobOf(s, entryFlow('sign')),
			depsOf(s, fake, { desk: designer.desk, retryOnOpus: true })
		);
		const attempt = await attemptOf(s, 'entry', 'sign');

		assert.equal(attempt?.outcome, 'couldnt');
		assert.equal(attempt?.reason, 'Needs a step by hand, which was skipped.');
		assert.equal(fake.calls.length, 1);
		assert.equal(outcome.couldnt, 1);
	}
);

test("the time limit of a wait gives the reason with Claude's line", { skip }, async (t) => {
	const s = await setup(t);
	const designer = designerOf(t, { how: null });
	const fake = fakeClaude(async (tools) => {
		await ok(tools, 'open', { path: '/entry/example' });

		const result = await handOver(tools);

		assert.equal(result.isError, true);

		return { screens: [{ id: 'sign', outcome: 'couldnt' as const, reason: handSentences.timedOut(asking) }] };
	}, designer.overrides);

	await takeFlow(
		jobOf(s, entryFlow('sign')),
		depsOf(s, fake, { desk: designer.desk, retryOnOpus: true, handWaitMs: 60 })
	);

	const attempt = await attemptOf(s, 'entry', 'sign');

	assert.equal(attempt?.reason, 'Waited 10 minutes for you at: Needs a link from the dashboard.');
	assert.equal(fake.calls.length, 1);
});

test(
	'cancel during a wait closes the visible browser, keeps what was taken and removes the run folder',
	{ skip },
	async (t) => {
		const s = await setup(t);
		const designer = designerOf(t, { how: null });
		const controller = new AbortController();
		const fake = fakeClaude(async (tools) => {
			await ok(tools, 'open', { path: '/entry/example' });
			await handOver(tools);

			return { screens: [] };
		}, designer.overrides);
		const flow = flowOf('entry', '/entry/example', [screenOf('plain', 'Plain'), screenOf('sign', 'Sign')]);

		await s.recipes.save(s.project.id, refFor('entry', 'plain'), null, openRecipe('/offers/new', 'new offer'));

		const run = takeFlow(jobOf(s, flow, { signal: controller.signal }), depsOf(s, fake, { desk: designer.desk }));

		await until(() => designer.state.asked > 0);
		controller.abort();

		const outcome = await run;

		assert.equal(outcome.images, 1);
		assert.ok(await exists(captureFile(s.folder, 'entry', 1, 'plain', 'default')));
		assert.equal(await attemptOf(s, 'entry', 'sign'), null);
		assert.equal(designer.browsers.at(-1)?.isConnected(), false);
		assert.deepEqual(await readdir(path.join(s.dataDir, 'runs')), []);
	}
);

test('a pause during a replay holds before the next screen', { skip }, async (t) => {
	const s = await setup(t);
	const designer = designerOf(t);
	const seen: string[] = [];
	const fake = fakeClaude(async () => {
		throw new Error('Claude is not needed.');
	});

	await s.recipes.save(s.project.id, refFor('offers', 'new-offer'), null, offerRecipe);
	await s.recipes.save(s.project.id, refFor('offers', 'offer-42'), null, offer42Recipe);

	const run = takeFlow(
		jobOf(s, offersFlow()),
		depsOf(s, fake, {
			desk: designer.desk,
			onScreen: (name) => {
				seen.push(name);
				if (name === 'New offer') void designer.desk.pause();
			},
		})
	);

	await until(() => designer.waits.some((wait) => wait.kind === 'between'));
	await pause(300);
	assert.deepEqual(seen, ['New offer']);
	assert.equal(await designer.desk.answer({ how: 'continue', note: '' }), null);

	const outcome = await run;

	assert.deepEqual(seen, ['New offer', 'Offer 42']);
	assert.equal(outcome.taken, 2);
});

test(
	"the recipe saved after a step by hand has the hand step and no part of the designer's address",
	{ skip },
	async (t) => {
		const s = await setup(t);
		const designer = designerOf(t);
		const fake = fakeClaude(async (tools) => {
			await ok(tools, 'open', { path: '/entry/example' });
			await handOver(tools);
			await ok(tools, 'capture', { screenId: 'sign' });

			return { screens: [{ id: 'sign', outcome: 'reached' as const }] };
		}, designer.overrides);

		await takeFlow(jobOf(s, entryFlow('sign')), depsOf(s, fake, { desk: designer.desk }));

		const stored = await recipesOf(s, 'entry', 'sign');
		const attempt = await attemptOf(s, 'entry', 'sign');

		assert.equal(designer.state.error, '');
		assert.deepEqual(
			stored?.recipe?.steps.map((step) => step.do),
			['open', 'hand']
		);
		assert.equal(stored?.recipe?.end.path, '/entry/{by-hand}');
		assert.ok(!JSON.stringify([stored, attempt]).includes(token));
	}
);

test("the capture run gives the runner a time limit that never comes before the flow's own", { skip }, async (t) => {
	const s = await setup(t);
	const limits: (number | undefined)[] = [];
	const runner: RunClaude = async (_args, options) => {
		limits.push(options.timeoutMs);

		return { ok: false, code: 1, stdout: '', stderr: 'stopped' };
	};

	await takeFlow(jobOf(s, offersFlow()), depsOf(s, runner));
	assert.ok(limits.length >= 1);
	assert.ok(claudeRunLimitMs >= 24 * 60 * 60_000);
	assert.deepEqual([...new Set(limits)], [claudeRunLimitMs]);
});

test(
	'a pass in which the designer was asked is not tried again on Opus when it misses a screen',
	{ skip },
	async (t) => {
		const s = await setup(t);
		const designer = designerOf(t);
		const fake = fakeClaude(async (tools) => {
			await ok(tools, 'open', { path: '/entry/example' });

			const result = await handOver(tools);

			assert.equal(result.isError, false);

			return { screens: [{ id: 'sign', outcome: 'couldnt' as const, reason: 'Not on the page.' }] };
		}, designer.overrides);
		const outcome = await takeFlow(
			jobOf(s, entryFlow('sign')),
			depsOf(s, fake, { desk: designer.desk, retryOnOpus: true })
		);

		assert.equal(designer.state.asked, 1);
		assert.equal(fake.calls.length, 1, 'no second run asks for the same step');
		assert.equal(outcome.couldnt, 1);
	}
);
