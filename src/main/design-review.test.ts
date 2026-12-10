import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { access, chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { screenStoreKey } from '../shared/screen-key.ts';
import type {
	AppSettings,
	DesignLink,
	DesignReviewEvent,
	Flow,
	FlowList,
	MaskReport,
	Screen,
	ScreenRef,
	Variants,
} from '../shared/types.ts';
import { captureFile, createCaptureStore } from './captures.ts';
import type { RunClaude } from './claude.ts';
import { parseDesignLink } from './design-link.ts';
import { frameMessage, screenshotName } from './design-review-claude.ts';
import { createDesignReviewManager, runningMessage } from './design-review.ts';
import { createDesignStore } from './design-store.ts';
import { connectMessage, createFigmaTools, fallbackPrefix } from './figma-tools.ts';
import type { FigmaTools } from './figma-tools.ts';
import { createFlowStore } from './flows.ts';
import { createProjectStore } from './projects.ts';
import type { RunResult } from './run.ts';
import { defaultSettings } from '../shared/settings-defaults.ts';
import { testPng } from './testing/png.ts';
import { fiveHourReset, planLine, resultLine } from './testing/streams.ts';
import { memoryHub, noUsage } from './testing/usage.ts';
import type { UsageHub } from './usage.ts';
import { limitText, stopText } from './usage.ts';

const png1440 = testPng(1440, 2100);
const png390 = testPng(390, 1800);
const another1440 = testPng(1440, 2100, { block: { x: 10, y: 10, size: 20 } });
const sha256 = (png: Buffer) => createHash('sha256').update(png).digest('hex');

const twoWidths: Variants = { widths: [1440, 390], themes: ['light'], languages: [] };
const ref: ScreenRef = { flowId: 'offers', screenId: 'summary' };
const at = '2026-12-01T10:00:00.000Z';
const noMasks: MaskReport = {
	counts: { email: 0, iban: 0, phone: 0, card: 0, secret: 0 },
	selectors: {},
	invalid: [],
	areas: [],
};

function linkTo(nodeId: string): DesignLink {
	const parsed = parseDesignLink(`https://www.figma.com/design/AbCdEfGhIjKlMnOpQrStUv/Shop?node-id=${nodeId}`);

	assert.ok(parsed.ok);

	return parsed.link;
}

const screenOf = (id: string, options: Partial<Screen> = {}): Screen => ({
	id,
	name: id,
	kind: 'page',
	origin: 'scan',
	edited: false,
	missing: false,
	deleted: false,
	...options,
});

const flowOf = (id: string, screens: Screen[], state: Flow['state'] = 'active'): Flow => ({
	id,
	name: id,
	start: `/${id}`,
	access: 'logged-out',
	accessFrom: 'scan',
	origin: 'scan',
	edited: false,
	missing: false,
	state,
	hiddenAt: null,
	addedAt: null,
	files: [],
	notes: '',
	screens,
});

const defaultFlows = () => [
	flowOf('offers', [screenOf('summary'), screenOf('gone', { deleted: true }), screenOf('unseen', { missing: true })]),
	flowOf('old', [screenOf('summary')], 'ignored'),
];

const answer = (structured: object, extra: object = {}): RunResult => ({
	ok: true,
	code: 0,
	stderr: '',
	stdout: JSON.stringify({ structured_output: structured, ...extra }),
});

const goodAnswer = (frameWidth = 1440) =>
	answer({
		problem: 'none',
		summary: 'The title and the spacing differ.',
		frame: { width: frameWidth, height: 2000 },
		differences: [
			{ area: { x: 10, y: 20, width: 300, height: 40 }, kind: 'text', note: 'The title is bolder in the design.' },
			{ area: { x: 0, y: 400, width: 1440, height: 24 }, kind: 'spacing', note: 'The cards sit closer together.' },
		],
	});

const deniedTeamFigma = { permission_denials: [{ tool_name: 'mcp__team_Figma__get_screenshot', tool_input: {} }] };

interface Call {
	args: string[];
	cwd: string;
	/** What was in `cwd` when Claude started, and its real path then. */
	files: string[];
	realCwd: string;
	screenshot: Buffer;
	signal: AbortSignal;
	timeoutMs: number | undefined;
	/** Where the run's lines go. */
	onLine: ((line: string) => void) | undefined;
}

type Answer = (call: Call, index: number) => RunResult | Promise<RunResult>;

async function setup(
	t: TestContext,
	options: {
		answers?: Answer[];
		/** What `figma.learn` answers. */
		learn?: boolean;
		/** Replaces the fake tools, as when the real learn rule is under test. */
		figma?: FigmaTools;
		link?: boolean;
		capture?: Array<'1440' | '390'>;
		/** The allow rules of the designer's own Claude settings. */
		allowRules?: string[];
		/** The app's settings; by default the app's defaults. */
		settings?: () => Promise<AppSettings>;
		usage?: UsageHub;
	} = {}
) {
	const root = await mkdtemp(path.join(tmpdir(), 'design-review-test-'));
	const dataDir = path.join(root, 'data');
	const shots = path.join(root, 'shots');

	t.after(() => rm(root, { recursive: true, force: true }));
	await Promise.all([mkdir(dataDir), mkdir(shots)]);

	const projects = createProjectStore({ dataDir, picturesDir: path.join(root, 'pictures') });
	const saved = await projects.save({
		name: 'Shop',
		testAddress: 'http://localhost:3000',
		screenshotFolder: shots,
		variants: twoWidths,
	});

	assert.ok(saved.ok, JSON.stringify(saved));

	const projectId = saved.project.id;
	const list: FlowList = {
		scannedAt: null,
		dismissed: [],
		flows: defaultFlows(),
		conflicts: [],
		resolved: [],
		sharedFiles: [],
	};

	await mkdir(path.join(dataDir, 'flows'));
	await writeFile(path.join(dataDir, 'flows', `${projectId}.json`), JSON.stringify(list));

	const captures = createCaptureStore({ dataDir });
	const design = createDesignStore({ dataDir });
	const capture = (variant: '1440' | '390', png: Buffer) =>
		captures.saveImage(projectId, ref, variant, png, {
			file: captureFile(shots, ref.flowId, 1, ref.screenId, variant),
			folder: shots,
			takenAt: at,
			commit: null,
			masked: noMasks,
		});

	for (const variant of options.capture ?? ['1440']) await capture(variant, variant === '1440' ? png1440 : png390);
	if (options.link ?? true) await design.link(projectId, ref, linkTo('1-2'));

	const figmaCalls = {
		allowed: 0,
		learned: [] as string[][],
		offered: [] as string[][],
		worked: [] as string[],
	};
	let learnedTeam = false;
	const figma: FigmaTools = options.figma ?? {
		check: async () => ({ state: 'missing' }),
		allowed: async () => {
			figmaCalls.allowed += 1;

			const prefixes = learnedTeam ? [fallbackPrefix, 'mcp__team_Figma__'] : [fallbackPrefix];

			return prefixes.flatMap((prefix) => [`${prefix}get_metadata`, `${prefix}get_screenshot`]);
		},
		learn: async (prefixes, offered) => {
			figmaCalls.learned.push(prefixes);
			figmaCalls.offered.push(offered);
			learnedTeam = options.learn ?? false;

			return learnedTeam;
		},
		markWorked: async (when) => {
			figmaCalls.worked.push(when);
		},
		workedAt: async () => null,
	};

	const calls: Call[] = [];
	const answers = [...(options.answers ?? [])];
	const events: DesignReviewEvent[] = [];
	const runClaude: RunClaude = async (args, { cwd, signal, timeoutMs, onLine }) => {
		const call: Call = {
			args,
			cwd,
			files: await readdir(cwd),
			realCwd: await realpath(cwd),
			screenshot: await readFile(path.join(cwd, screenshotName)),
			signal,
			timeoutMs,
			onLine,
		};

		calls.push(call);

		const next = answers.shift();

		return next ? next(call, calls.length - 1) : { ok: false, code: 1, stdout: '', stderr: 'no answer given' };
	};
	const manager = createDesignReviewManager({
		projects,
		flows: createFlowStore({ dataDir }),
		captures,
		design,
		figma,
		emit: (event) => events.push(event),
		dataDir,
		runClaude,
		allowRules: async () => options.allowRules ?? [],
		now: () => at,
		settings: options.settings ?? (async () => defaultSettings),
		usage: options.usage ?? noUsage,
	});

	return { root, dataDir, shots, projectId, projects, captures, design, capture, figmaCalls, calls, events, manager };
}

const gone = (folder: string) =>
	access(folder).then(
		() => false,
		() => true
	);

const failedWith = (projectId: string, message: string, screen: ScreenRef = ref): DesignReviewEvent => ({
	projectId,
	...screen,
	state: 'failed',
	message,
});

test('each refusal is a failed event, and Claude never runs', async (t) => {
	const s = await setup(t);
	const missingProject = randomUUID();
	const notInFlow = 'This screen is no longer in the flow.';

	await s.manager.start(missingProject, ref);
	assert.deepEqual(s.events.pop(), failedWith(missingProject, 'This project no longer exists.'));

	for (const screen of [
		{ flowId: 'nowhere', screenId: 'summary' },
		{ flowId: 'offers', screenId: 'nowhere' },
		{ flowId: 'offers', screenId: 'gone' },
		{ flowId: 'old', screenId: 'summary' },
	]) {
		await s.manager.start(s.projectId, screen);
		assert.deepEqual(s.events.pop(), failedWith(s.projectId, notInFlow, screen), JSON.stringify(screen));
	}

	// A screen the last scan didn't find is still in the flow: it gets as far as its link.
	const unseen = { flowId: 'offers', screenId: 'unseen' };

	await s.manager.start(s.projectId, unseen);
	assert.deepEqual(s.events.pop(), failedWith(s.projectId, 'Link a design frame first.', unseen));

	await s.design.unlink(s.projectId, ref);
	await s.manager.start(s.projectId, ref);
	assert.deepEqual(s.events.pop(), failedWith(s.projectId, 'Link a design frame first.'));

	const noCapture = await setup(t, { capture: [] });

	await noCapture.manager.start(noCapture.projectId, ref);
	assert.deepEqual(noCapture.events, [failedWith(noCapture.projectId, 'Take a screenshot of this screen first.')]);

	// The record names a capture whose file is gone.
	await rm(captureFile(s.shots, ref.flowId, 1, ref.screenId, '1440'));
	await s.design.link(s.projectId, ref, linkTo('1-2'));
	await s.manager.start(s.projectId, ref);
	assert.deepEqual(s.events, [failedWith(s.projectId, 'Take a screenshot of this screen first.')]);

	assert.equal(s.calls.length + noCapture.calls.length, 0);
	assert.equal(s.figmaCalls.allowed + noCapture.figmaCalls.allowed, 0);
});

test('a second start while one runs is refused', async (t) => {
	let release: () => void = () => undefined;
	const waiting = new Promise<void>((resolve) => {
		release = resolve;
	});
	const s = await setup(t, {
		answers: [
			async () => {
				await waiting;

				return goodAnswer();
			},
		],
	});
	const first = s.manager.start(s.projectId, ref);
	const other = { flowId: 'offers', screenId: 'unseen' };

	await s.manager.start(s.projectId, other);
	assert.deepEqual(
		s.events.find((event) => event.screenId === 'unseen'),
		failedWith(s.projectId, 'A comparison is already running. Wait for it or cancel it.', other)
	);
	release();
	await first;
	assert.equal(s.calls.length, 1);
	assert.equal(s.events.at(-1)?.state, 'done');
});

test('the run gets the screenshot alone, and the answer is kept with its hash', async (t) => {
	const s = await setup(t, { answers: [() => goodAnswer()] });

	await s.manager.start(s.projectId, ref);

	const base = { projectId: s.projectId, ...ref };

	assert.deepEqual(s.events, [
		{ ...base, state: 'running', message: runningMessage },
		{ ...base, state: 'done' },
	]);

	const [call] = s.calls;

	assert.ok(call);
	assert.deepEqual(call.files, [screenshotName]);
	assert.ok(call.screenshot.equals(png1440));
	assert.equal(call.timeoutMs, 5 * 60_000);
	assert.ok(await gone(call.cwd), 'the temp folder is removed');

	const view = await s.manager.view(s.projectId, ref);

	assert.equal(view.review?.sha256, sha256(png1440));
	assert.equal(view.review?.variant, '1440');
	assert.equal(view.review?.fileKey, 'AbCdEfGhIjKlMnOpQrStUv');
	assert.equal(view.review?.nodeId, '1:2');
	assert.equal(view.review?.at, at);
	assert.equal(view.review?.result.differences.length, 2);
	assert.deepEqual(view.review?.result.frame, { width: 1440, height: 2000 });
	assert.deepEqual(view.link, linkTo('1-2'));
	assert.equal(view.stale, false);
	assert.equal(view.variant, '1440');
	assert.ok(view.image && Buffer.from(view.image).equals(png1440));
	assert.deepEqual(s.figmaCalls.worked, [at]);
	assert.equal(s.figmaCalls.allowed, 1);
});

test('the arguments and the prompt stay inside the temp folder', async (t) => {
	const s = await setup(t, { answers: [() => goodAnswer()] });

	await s.manager.start(s.projectId, ref);

	const [call] = s.calls;

	assert.ok(call);

	const allowed = call.args[call.args.indexOf('--allowedTools') + 1];
	const prompt = call.args[1];
	const realData = await realpath(s.dataDir);

	assert.equal(call.cwd, call.realCwd, 'the folder is given by its real path');
	assert.ok(allowed?.startsWith(`Read(/${call.cwd}/**)`), allowed);
	assert.ok(!call.cwd.startsWith(`${realData}/`) && !call.cwd.startsWith(`${s.dataDir}/`), 'not inside dataDir');
	assert.ok(prompt);
	for (const secret of [s.dataDir, realData, s.shots, s.root, 'sessions', call.cwd]) {
		assert.ok(!prompt.includes(secret), secret);
	}
	assert.match(prompt, /AbCdEfGhIjKlMnOpQrStUv/);
	assert.match(prompt, /1440 × 2100/);

	const deny: string[] = JSON.parse(call.args[call.args.indexOf('--settings') + 1] ?? '{}').permissions.deny;

	for (const folder of [s.dataDir, s.shots]) assert.ok(deny.includes(`Read(/${folder}/**)`), folder);
});

test("an MCP tool the designer's settings allow is denied in the run", async (t) => {
	const s = await setup(t, { answers: [() => goodAnswer()], allowRules: ['mcp__other__write'] });

	await s.manager.start(s.projectId, ref);

	const [call] = s.calls;

	assert.ok(call);
	assert.ok(JSON.parse(call.args[call.args.indexOf('--settings') + 1]).permissions.deny.includes('mcp__other'));
});

test("the frame's width picks the capture next time", async (t) => {
	const s = await setup(t, { capture: ['1440', '390'], answers: [() => goodAnswer(375), () => goodAnswer(375)] });

	await s.manager.start(s.projectId, ref);
	assert.ok(s.calls[0]?.screenshot.equals(png1440));
	assert.equal((await s.manager.view(s.projectId, ref)).variant, '390');

	await s.manager.start(s.projectId, ref);
	assert.ok(s.calls[1]?.screenshot.equals(png390));

	const view = await s.manager.view(s.projectId, ref);

	assert.equal(view.variant, '390');
	assert.equal(view.review?.variant, '390');
	assert.equal(view.review?.sha256, sha256(png390));
	assert.equal(view.stale, false);
});

test("the old frame's width does not pick the capture after a relink to another frame", async (t) => {
	const s = await setup(t, {
		capture: ['1440', '390'],
		answers: [() => goodAnswer(375), () => goodAnswer(1440)],
	});

	await s.manager.start(s.projectId, ref);
	assert.equal((await s.manager.view(s.projectId, ref)).variant, '390');

	await s.design.link(s.projectId, ref, linkTo('3-4'));

	const stale = await s.manager.view(s.projectId, ref);

	assert.equal(stale.stale, true);
	assert.equal(stale.variant, '1440', 'the default variant, as for a frame never compared');

	await s.manager.start(s.projectId, ref);
	assert.ok(s.calls[1]?.screenshot.equals(png1440));

	// Linking back to the frame the review was made on picks its width again.
	await s.design.link(s.projectId, ref, linkTo('1-2'));
	assert.equal((await s.manager.view(s.projectId, ref)).variant, '1440');
});

test('a stored review is shown without a run, and goes stale', async (t) => {
	const s = await setup(t, { answers: [() => goodAnswer()] });

	await s.manager.start(s.projectId, ref);
	assert.equal((await s.manager.view(s.projectId, ref)).stale, false);
	assert.equal(s.calls.length, 1);

	await s.design.link(s.projectId, ref, linkTo('3-4'));
	assert.equal((await s.manager.view(s.projectId, ref)).stale, true);
	await s.design.link(s.projectId, ref, linkTo('1-2'));
	assert.equal((await s.manager.view(s.projectId, ref)).stale, false);

	await s.capture('1440', another1440);

	const view = await s.manager.view(s.projectId, ref);

	assert.equal(view.stale, true);
	assert.ok(view.image && Buffer.from(view.image).equals(png1440), 'the picture the review was made on');
	assert.equal(s.calls.length, 1);
	assert.equal(s.figmaCalls.allowed, 1, 'view never asks for the tools');
});

test("a review goes stale when the project stops taking its variant, and a gone image isn't replaced", async (t) => {
	const s = await setup(t, { answers: [() => goodAnswer()] });

	await s.manager.start(s.projectId, ref);

	const project = await s.projects.get(s.projectId);

	assert.ok(project);

	const saved = await s.projects.save({
		id: project.id,
		name: project.name,
		testAddress: project.testAddress,
		screenshotFolder: project.screenshotFolder,
		variants: { widths: [390], themes: ['light'], languages: [] },
	});

	assert.ok(saved.ok, JSON.stringify(saved));
	assert.equal((await s.manager.view(s.projectId, ref)).stale, true);

	await rm(path.join(s.dataDir, 'design', s.projectId, `${sha256(png1440)}.png`));

	const view = await s.manager.view(s.projectId, ref);

	assert.ok(view.review);
	assert.equal(view.image, null);
	assert.deepEqual(await s.manager.view(randomUUID(), ref), {
		link: null,
		review: null,
		stale: false,
		variant: null,
		image: null,
	});
});

test('the hash is of the bytes Claude saw', async (t) => {
	let s: Awaited<ReturnType<typeof setup>> | undefined;

	s = await setup(t, {
		answers: [
			async () => {
				await s?.capture('1440', another1440);

				return goodAnswer();
			},
		],
	});
	await s.manager.start(s.projectId, ref);

	const view = await s.manager.view(s.projectId, ref);

	assert.equal(view.review?.sha256, sha256(png1440));
	assert.equal(view.stale, true);
	assert.ok(view.image && Buffer.from(view.image).equals(png1440));
});

test('errors in plain words', async (t) => {
	const s = await setup(t, {
		answers: [
			() => answer({ problem: 'figma-unavailable', summary: '', differences: [] }),
			() => answer({ problem: 'frame-not-found', summary: '', differences: [] }),
			() => ({ ok: false, code: 1, stdout: '', stderr: 'boom\nlast words' }),
		],
	});

	for (const message of [connectMessage, frameMessage, "Claude couldn't compare with the design: last words"]) {
		await s.manager.start(s.projectId, ref);
		assert.deepEqual(s.events.at(-1), failedWith(s.projectId, message));
	}
	assert.equal(s.calls.length, 3);
	assert.deepEqual(s.figmaCalls.worked, []);
	assert.equal((await s.design.get(s.projectId)).reviews[screenStoreKey(ref.flowId, ref.screenId)], undefined);
	for (const call of s.calls) assert.ok(await gone(call.cwd));
});

test('new tool names from the denials are learned and tried once more', async (t) => {
	const denied = [
		// Under dontAsk Claude carries on after a denial and answers that Figma isn't there.
		() => answer({ problem: 'figma-unavailable', summary: '', differences: [] }, deniedTeamFigma),
		() => ({
			ok: false,
			code: 1,
			stderr: '',
			stdout: JSON.stringify({ is_error: true, result: 'Stopped.', ...deniedTeamFigma }),
		}),
	];

	for (const first of denied) {
		const s = await setup(t, { learn: true, answers: [first, () => goodAnswer()] });

		await s.manager.start(s.projectId, ref);
		assert.equal(s.events.at(-1)?.state, 'done');
		assert.equal(s.calls.length, 2);
		assert.deepEqual(s.figmaCalls.learned, [['mcp__team_Figma__']]);
		assert.deepEqual(s.figmaCalls.offered, [[`${fallbackPrefix}get_metadata`, `${fallbackPrefix}get_screenshot`]]);
		assert.equal(s.figmaCalls.allowed, 2);
		assert.equal(s.calls[1]?.cwd, s.calls[0]?.cwd, 'the same temp folder');
		assert.match(String(s.calls[1]?.args.join(' ')), /mcp__team_Figma__get_screenshot/);
		assert.equal((await s.manager.view(s.projectId, ref)).review?.sha256, sha256(png1440));
	}

	const notNew = await setup(t, { learn: false, answers: [denied[0]!, () => goodAnswer()] });

	await notNew.manager.start(notNew.projectId, ref);
	assert.deepEqual(notNew.events.slice(1), [failedWith(notNew.projectId, connectMessage)]);
	assert.equal(notNew.calls.length, 1);

	const twice = await setup(t, { learn: true, answers: [denied[0]!, denied[0]!, () => goodAnswer()] });

	await twice.manager.start(twice.projectId, ref);
	assert.deepEqual(twice.events.slice(1), [failedWith(twice.projectId, connectMessage)]);
	assert.equal(twice.calls.length, 2, 'never a third run');
	assert.equal(twice.figmaCalls.learned.length, 1);
});

test('a denial of a tool the run already had is not tried again', async (t) => {
	const deniedFallback = {
		permission_denials: [{ tool_name: `${fallbackPrefix}get_screenshot`, tool_input: {} }],
	};
	const root = await mkdtemp(path.join(tmpdir(), 'design-review-learn-'));

	t.after(() => rm(root, { recursive: true, force: true }));

	const figma = createFigmaTools({
		dataDir: root,
		runList: async () => ({ ok: true, code: 0, stderr: '', stdout: '' }),
	});
	const s = await setup(t, {
		figma,
		answers: [
			() => answer({ problem: 'figma-unavailable', summary: '', differences: [] }, deniedFallback),
			() => goodAnswer(),
		],
	});

	await s.manager.start(s.projectId, ref);
	assert.deepEqual(s.events.slice(1), [failedWith(s.projectId, connectMessage)]);
	assert.equal(s.calls.length, 1, 'no second paid run with the same tools');
});

test('cancel stops the run and keeps nothing', async (t) => {
	let reached: () => void = () => undefined;
	const waitOnSignal: Answer = (call) =>
		new Promise((resolve) => {
			reached();
			call.signal.addEventListener('abort', () => resolve({ ok: false, code: null, stdout: '', stderr: '' }));
		});
	const s = await setup(t, { answers: [waitOnSignal, waitOnSignal, () => goodAnswer()] });

	for (const stop of [() => s.manager.cancel(), () => s.manager.cancelProject(s.projectId)]) {
		const atClaude = new Promise<void>((resolve) => {
			reached = resolve;
		});
		const run = s.manager.start(s.projectId, ref);

		await atClaude;
		s.manager.cancelProject('other');
		assert.equal(s.calls.at(-1)?.signal.aborted, false, 'another project leaves it running');
		stop();
		await run;
		assert.equal(s.events.at(-1)?.state, 'cancelled');
		assert.ok(await gone(String(s.calls.at(-1)?.cwd)));
	}

	assert.deepEqual((await s.design.get(s.projectId)).reviews, {});
	assert.deepEqual(s.figmaCalls.worked, []);

	// Cancelled runs don't block the next one.
	await s.manager.start(s.projectId, ref);
	assert.equal(s.events.at(-1)?.state, 'done');
});

test("cancelling one screen stops only that screen's run", async (t) => {
	let reached: () => void = () => undefined;
	const waitOnSignal: Answer = (call) =>
		new Promise((resolve) => {
			reached();
			call.signal.addEventListener('abort', () => resolve({ ok: false, code: null, stdout: '', stderr: '' }));
		});
	const s = await setup(t, { answers: [waitOnSignal, waitOnSignal] });
	const atClaude = new Promise<void>((resolve) => {
		reached = resolve;
	});
	const run = s.manager.start(s.projectId, ref);

	await atClaude;
	s.manager.cancelScreen(s.projectId, { flowId: 'offers', screenId: 'other' });
	s.manager.cancelScreen('other', ref);
	assert.equal(s.calls[0]?.signal.aborted, false, 'another screen or project leaves it running');
	s.manager.cancelScreen(s.projectId, ref);
	await run;
	assert.equal(s.events.at(-1)?.state, 'cancelled');
	assert.ok(await gone(String(s.calls[0]?.cwd)));
	assert.deepEqual((await s.design.get(s.projectId)).reviews, {});
	assert.deepEqual(s.figmaCalls.worked, []);
});

test('a screen unlinked during the run gets no review', async (t) => {
	let s: Awaited<ReturnType<typeof setup>> | undefined;

	s = await setup(t, {
		answers: [
			async () => {
				await s?.design.unlink(s.projectId, ref);

				return goodAnswer();
			},
		],
	});
	await s.manager.start(s.projectId, ref);
	assert.deepEqual(s.events.at(-1), failedWith(s.projectId, "This screen's design link was removed."));
	assert.deepEqual((await s.design.get(s.projectId)).reviews, {});
	assert.deepEqual(await readdir(path.join(s.dataDir, 'design', s.projectId)).catch(() => []), []);
	assert.deepEqual(s.figmaCalls.worked, []);
	assert.ok(await gone(String(s.calls[0]?.cwd)));
});

test('a temp folder that cannot be removed does not block the next comparison', async (t) => {
	// Claude's folder turns read-only, so removing the screenshot in it fails.
	const lockFolder: Answer = async (call) => {
		t.after(async () => {
			await chmod(call.cwd, 0o700);
			await rm(call.cwd, { recursive: true, force: true });
		});
		await chmod(call.cwd, 0o500);

		return goodAnswer();
	};
	const s = await setup(t, { answers: [lockFolder, () => goodAnswer()] });

	await s.manager.start(s.projectId, ref);
	assert.equal(s.events.at(-1)?.state, 'done');
	assert.equal(await gone(String(s.calls[0]?.cwd)), false, 'the folder is still there');

	await s.manager.start(s.projectId, ref);
	assert.equal(s.events.at(-1)?.state, 'done');
	assert.equal(s.calls.length, 2);
});

test('running names the screen being compared for its project, and nothing after it ends or is cancelled', async (t) => {
	let reached: () => void = () => undefined;
	const waitOnSignal: Answer = (call) =>
		new Promise((resolve) => {
			reached();
			call.signal.addEventListener('abort', () => resolve({ ok: false, code: null, stdout: '', stderr: '' }));
		});
	let release: () => void = () => undefined;
	const waiting = new Promise<void>((resolve) => {
		release = resolve;
	});
	const s = await setup(t, {
		answers: [
			waitOnSignal,
			async () => {
				reached();
				await waiting;

				return goodAnswer();
			},
		],
	});

	assert.equal(s.manager.running(s.projectId), null, 'before any run');

	for (const finish of ['cancel', 'done'] as const) {
		const atClaude = new Promise<void>((resolve) => {
			reached = resolve;
		});
		const run = s.manager.start(s.projectId, ref);

		await atClaude;
		assert.deepEqual(s.manager.running(s.projectId), ref);
		assert.equal(s.manager.running('other'), null, "another project's window is told nothing");

		if (finish === 'cancel') s.manager.cancel();
		else release();

		await run;
		assert.equal(s.manager.running(s.projectId), null, `after it ${finish}`);
	}
});

test('a comparison runs on the review model from settings', async (t) => {
	const s = await setup(t, {
		answers: [() => goodAnswer()],
		settings: async () => ({ ...defaultSettings, models: { ...defaultSettings.models, review: 'opus' } }),
	});

	await s.manager.start(s.projectId, ref);

	const args = s.calls[0]?.args ?? [];

	assert.equal(s.events.at(-1)?.state, 'done');
	assert.ok(args.includes('--model'));
	assert.equal(args[args.indexOf('--model') + 1], 'opus');
	assert.equal(args[args.indexOf('--effort') + 1], 'medium');
});

test('a comparison runs on the default model without settings', async (t) => {
	const s = await setup(t, { answers: [() => goodAnswer()] });

	await s.manager.start(s.projectId, ref);

	const args = s.calls[0]?.args ?? [];

	assert.ok(args.includes('--model'));
	assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
});

test('a comparison feeds its usage to one run, both tries of it, and logs it when done', async (t) => {
	const { hub, lines } = memoryHub();
	const used =
		(structured: RunResult): Answer =>
		(call) => {
			const result = resultLine({ model: 'sonnet', input: 900, output: 100, costUsd: 0.1, turns: 4 });

			call.onLine?.(planLine({ five: 0.5 }));
			call.onLine?.(result);

			return structured;
		};
	const s = await setup(t, {
		usage: hub,
		learn: true,
		answers: [used(answer({ problem: 'no-figma' }, deniedTeamFigma)), used(goodAnswer())],
	});

	await s.manager.start(s.projectId, ref);

	assert.equal(s.events.at(-1)?.state, 'done');
	assert.equal(s.calls.length, 2);
	assert.deepEqual(
		lines.map((line) => [line.job, line.projectId, line.outcome, line.turns, line.models.sonnet?.input]),
		[['review', s.projectId, 'done', 8, 1800]]
	);
});

test('a comparison stopped at the stop percent ends as cancelled, with the stop message', async (t) => {
	const { hub, lines, warnings } = memoryHub();
	const s = await setup(t, {
		usage: hub,
		answers: [
			(call) => {
				call.onLine?.(planLine({ five: 0 }));
				call.onLine?.(planLine({ five: 0.41 }));

				return { ok: false, code: null, stdout: '', stderr: '' };
			},
		],
	});

	await s.manager.start(s.projectId, ref);

	assert.equal(s.calls[0]?.signal.aborted, true);
	assert.deepEqual(s.events.at(-1), {
		projectId: s.projectId,
		flowId: ref.flowId,
		screenId: ref.screenId,
		state: 'cancelled',
		message: stopText(41),
	});
	assert.deepEqual(
		lines.map((line) => line.outcome),
		['stopped']
	);
	assert.deepEqual(
		warnings.map((warning) => warning.kind),
		['stopped']
	);
	assert.deepEqual((await s.design.get(s.projectId)).reviews, {});
});

test('a comparison over the limit fails with the reset time', async (t) => {
	const { hub, lines, warnings } = memoryHub();
	const s = await setup(t, {
		usage: hub,
		answers: [
			(call) => {
				call.onLine?.(planLine({ five: 1, status: 'rejected' }));

				// Claude was stopped: no answer.
				return { ok: false, code: null, stdout: '', stderr: '' };
			},
		],
	});
	const message = limitText(new Date(fiveHourReset * 1000).toISOString());

	await s.manager.start(s.projectId, ref);

	assert.equal(s.calls[0]?.signal.aborted, true);
	assert.deepEqual(s.events.at(-1), failedWith(s.projectId, message));
	assert.deepEqual(
		lines.map((line) => line.outcome),
		['limit']
	);
	assert.ok(warnings.some((warning) => warning.kind === 'limit' && warning.text === message));
	assert.deepEqual((await s.design.get(s.projectId)).reviews, {});
	assert.equal(s.figmaCalls.learned.length, 0, 'a stopped run is not tried again');
	assert.ok(await gone(String(s.calls[0]?.cwd)));
});
