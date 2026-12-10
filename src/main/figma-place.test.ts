import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { defaultCaptureSettings } from '../shared/capture-defaults.ts';
import { defaultSettings } from '../shared/settings-defaults.ts';
import type { FigmaPlacementResult, Flow, MaskReport, Project, Screen, ScreenRef, Variants } from '../shared/types.ts';
import { captureFile, createCaptureStore } from './captures.ts';
import type { RunClaude } from './claude.ts';
import { parseDesignLink } from './design-link.ts';
import { createDesignStore } from './design-store.ts';
import { deniedMessage } from './figma-hook-plan.ts';
import type { HookPlan } from './figma-hook-plan.ts';
import { connectorState, createFigmaPlacer } from './figma-place.ts';
import type { ScriptData, ScriptResult } from './figma-script.ts';
import { createFigmaStore } from './figma-store.ts';
import type { FigmaCheck, FigmaTools } from './figma-tools.ts';
import { fallbackPrefix } from './figma-tools.ts';
import { maxImageBytes, postPng, uploadHost } from './figma-uploads.ts';
import type { PostPng } from './figma-uploads.ts';
import { batchName } from './figma-work.ts';
import type { RunResult } from './run.ts';
import { testPng } from './testing/png.ts';
import { initLine, planLine, toolResultLine, toolUseLine, uploadsText } from './testing/streams.ts';
import { memoryHub, noUsage } from './testing/usage.ts';
import type { UsageHub } from './usage.ts';
import { stopText } from './usage.ts';

const fileKey = 'AbCdEfGhIjKlMnOpQrStUv';
const otherFileKey = 'ZyXwVuTsRqPoNmLkJiHgFe';
const at = '2026-12-03T10:00:00.000Z';
const noMasks: MaskReport = {
	counts: { email: 0, iban: 0, phone: 0, card: 0, secret: 0 },
	selectors: {},
	invalid: [],
	areas: [],
};
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const tool = (name: string) => `${fallbackPrefix}${name}`;
const address = (id: string) => `https://${uploadHost}/mcp/upload/${id}/submit?scaleMode=FILL`;
const pluginPrefix = 'mcp__plugin_figma_figma__';
/** What the fake `figma.allowed` offers: the claude.ai prefix, and a plugin server's, as `claude mcp list` can show. */
const offeredTools = (names: readonly string[]) =>
	[fallbackPrefix, pluginPrefix].flatMap((prefix) => names.map((name) => prefix + name)).sort();
const connectedInit = initLine({
	servers: [{ name: 'claude.ai Figma', status: 'connected' }],
	tools: ['create_session', 'use_figma', 'upload_assets'].map(tool),
});
const pendingInit = initLine({ servers: [{ name: 'claude.ai Figma', status: 'pending' }], tools: [] });
const connectedWithoutTools = initLine({
	servers: [{ name: 'claude.ai Figma', status: 'connected' }],
	tools: ['create_session', 'use_figma'].map(tool),
});

const screenOf = (id: string, name = `Screen ${id}`): Screen => ({
	id,
	name,
	kind: 'page',
	origin: 'scan',
	edited: false,
	missing: false,
	deleted: false,
});
const flowOf = (id: string, screens: Screen[]): Flow => ({
	id,
	name: `Flow ${id}`,
	start: `/${id}`,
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
	screens,
});

/** What a fake Claude gets: the run's arguments, the hook's plan as main wrote it, and a way to say what Claude did. */
interface Call {
	args: string[];
	cwd: string;
	signal: AbortSignal;
	timeoutMs: number | undefined;
	plan: HookPlan;
	line: (text: string) => void;
	/** Claude calls a Figma tool and the connector answers; the call's id. */
	say: (
		bare: string,
		input: Record<string, unknown>,
		text: string,
		answer?: { isError?: boolean; asString?: boolean }
	) => string;
}

const ok: RunResult = { ok: true, code: 0, stdout: '', stderr: '' };
const stopped: RunResult = { ok: false, code: null, stdout: '', stderr: '' };

/** What the script answers for a batch: a section for each flow, a frame for each asked picture. */
function scriptAnswer(data: ScriptData, batch: number): ScriptResult {
	let next = 1;

	return {
		sections: data.flows.map((flow, index) => ({
			flowId: flow.id,
			nodeId: `${batch * 1000 + 900}:${index + 1}`,
			how: 'made' as const,
		})),
		frames: data.flows.flatMap((flow) =>
			flow.screens.flatMap((screen) =>
				screen.frames.map((frame) => ({
					flowId: flow.id,
					screenId: screen.id,
					variant: frame.variant,
					nodeId: `${batch * 1000 + 100}:${next++}`,
				}))
			)
		),
	};
}

/** Claude's calls for one batch, up to the script's answer. */
function makeFrames(call: Call, index: number, answer: unknown = undefined) {
	const batch = call.plan.batches[index];
	const result = answer ?? scriptAnswer(batch.data, index);

	call.say(
		'use_figma',
		{ sessionId: 's-1', fileKey, description: 'place', code: batch.name },
		typeof result === 'string' ? result : JSON.stringify(result)
	);

	return (result as ScriptResult).frames ?? [];
}

/** Claude's `upload_assets` call for frames, answered with an address for each but the ones `skip` names. */
function uploadFrames(
	call: Call,
	frames: { nodeId: string }[],
	addressOf = (nodeId: string) => address(nodeId.replace(':', '-'))
) {
	call.say(
		'upload_assets',
		{ sessionId: 's-1', fileKey, count: frames.length, nodeIds: frames.map((frame) => frame.nodeId) },
		uploadsText(frames.map(({ nodeId }) => ({ url: addressOf(nodeId), nodeId })))
	);
}

/** A whole good run: the session, then each batch's script and upload. */
async function playAll(call: Call): Promise<RunResult> {
	call.line(connectedInit);
	call.say('create_session', { fileKey, description: 'place' }, JSON.stringify({ sessionId: 's-1' }), {
		asString: true,
	});

	for (const index of call.plan.batches.keys()) uploadFrames(call, makeFrames(call, index));

	return call.signal.aborted ? stopped : ok;
}

interface Options {
	/** How many screens the flow has; each is captured in every variant. */
	screens?: number;
	variants?: Variants;
	screenName?: string;
	check?: FigmaCheck;
	play?: (call: Call, index: number) => Promise<RunResult>;
	post?: PostPng;
	usage?: UsageHub;
	linked?: boolean;
	retryDelayMs?: number;
	markWorked?: FigmaTools['markWorked'];
}

const oneVariant: Variants = { widths: [1440], themes: ['light'], languages: [] };

async function setup(t: TestContext, options: Options = {}) {
	const root = await mkdtemp(path.join(tmpdir(), 'figma-place-test-'));
	const dataDir = path.join(root, 'data');
	const shots = path.join(root, 'shots');

	t.after(() => rm(root, { recursive: true, force: true }));
	await Promise.all([mkdir(dataDir), mkdir(shots)]);

	const project: Project = {
		id: randomUUID(),
		name: 'Shop',
		testAddress: 'https://shop.test',
		appRepo: '/repo',
		e2eRepo: null,
		figmaPage: `https://www.figma.com/design/${fileKey}/Shop`,
		screenshotFolder: shots,
		createdAt: at,
		session: null,
		stacks: null,
		...defaultCaptureSettings(),
		variants: options.variants ?? oneVariant,
	};
	const variantNames = options.variants ? ['1440', '390'] : ['default'];
	const screens = Array.from({ length: options.screens ?? 2 }, (_, index) =>
		screenOf(`s${index + 1}`, options.screenName)
	);
	const flows = [flowOf('f1', screens)];
	const captures = createCaptureStore({ dataDir });
	const design = createDesignStore({ dataDir });
	const store = createFigmaStore({ dataDir });
	const refs: ScreenRef[] = screens.map((screen) => ({ flowId: 'f1', screenId: screen.id }));
	const files: string[] = [];
	const pngs: Buffer[] = [];

	for (const [index, ref] of refs.entries()) {
		for (const variant of variantNames) {
			const png = testPng(20, 20 + index * 2 + (variant === '390' ? 1 : 0));
			const file = captureFile(shots, ref.flowId, index + 1, ref.screenId, variant);

			await captures.saveImage(project.id, ref, variant, png, {
				file,
				folder: shots,
				takenAt: at,
				commit: null,
				masked: noMasks,
			});
			files.push(file);
			pngs.push(png);
		}
	}
	if (options.linked) {
		const parsed = parseDesignLink(`https://www.figma.com/design/${fileKey}/Shop?node-id=1-2`);

		assert.ok(parsed.ok);
		await design.link(project.id, refs[0], parsed.link);
	}

	const learned: { prefixes: string[]; offered: string[] }[] = [];
	const worked: string[] = [];
	const allowedCalls: ({ list?: boolean } | undefined)[] = [];
	const figma: FigmaTools = {
		check: async () => options.check ?? { state: 'connected', server: 'claude.ai Figma' },
		allowed: async (names = ['create_session'], listOptions) => {
			allowedCalls.push(listOptions);

			return offeredTools(names);
		},
		learn: async (prefixes, offered) => {
			learned.push({ prefixes, offered });

			return false;
		},
		markWorked: options.markWorked ?? (async (when) => void worked.push(when)),
		workedAt: async () => null,
	};
	const calls: Call[] = [];
	const runClaude: RunClaude = async (args, { cwd, signal, timeoutMs, onLine = () => {} }) => {
		const plan = JSON.parse(await readFile(path.join(cwd, 'plan.json'), 'utf8')) as HookPlan;
		let id = 0;
		const call: Call = {
			args,
			cwd,
			signal,
			timeoutMs,
			plan,
			line: onLine,
			say: (bare, input, text, answer = {}) => {
				id += 1;

				const toolUseId = `toolu_${calls.length}_${id}`;

				onLine(toolUseLine({ id: toolUseId, name: tool(bare), input }));
				onLine(toolResultLine({ toolUseId, text, ...answer }));

				return toolUseId;
			},
		};

		calls.push(call);

		return (options.play ?? playAll)(call, calls.length - 1);
	};
	const posted: { url: string; bytes: Uint8Array }[] = [];
	const post: PostPng =
		options.post ??
		(async (url, bytes) => {
			posted.push({ url, bytes });

			return true;
		});
	const progress: [number, number][] = [];
	const placer = createFigmaPlacer({
		captures,
		design,
		store,
		figma,
		dataDir,
		execPath: process.execPath,
		settings: async () => defaultSettings,
		usage: options.usage ?? noUsage,
		runClaude,
		post,
		allowRules: async () => [],
		now: () => new Date(at),
		retryDelayMs: options.retryDelayMs ?? 0,
	});
	const controller = new AbortController();
	const place = (signal = controller.signal) =>
		placer.place({
			project,
			flows,
			scope: { kind: 'project' },
			signal,
			progress: (placed, total) => void progress.push([placed, total]),
		});

	return {
		root,
		dataDir,
		shots,
		project,
		flows,
		refs,
		files,
		pngs,
		store,
		design,
		captures,
		learned,
		allowedCalls,
		worked,
		calls,
		posted,
		progress,
		controller,
		place,
	};
}

/** The sha256 stored for each frame of the project, by screen and variant. */
async function stored(s: Awaited<ReturnType<typeof setup>>) {
	const { frames } = await s.store.get(s.project.id);

	return Object.fromEntries(
		Object.entries(frames).flatMap(([key, variants]) =>
			Object.entries(variants).map(([variant, frame]) => [`${key}/${variant}`, frame.sha256])
		)
	);
}

const gone = (file: string) =>
	access(file).then(
		() => false,
		() => true
	);

function assertEnded(
	result: FigmaPlacementResult | null,
	expected: { state: FigmaPlacementResult['state']; placed: number; total: number; reason: string | null }
) {
	assert.ok(result);
	assert.deepEqual(
		{ state: result.state, placed: result.placed, total: result.total, reason: result.reason },
		expected
	);
}

test('placer: a good run places every picture and records the bytes posted', async (t) => {
	const s = await setup(t);
	const result = await s.place();

	assertEnded(result, { state: 'placed', placed: 2, total: 2, reason: null });
	assert.deepEqual(
		s.posted.map(({ bytes }) => sha256(bytes)),
		s.pngs.map(sha256)
	);
	assert.deepEqual(s.progress, [
		[0, 2],
		[1, 2],
		[2, 2],
	]);
	assert.deepEqual(Object.values(await stored(s)), s.pngs.map(sha256));
	assert.equal(s.worked.length, 1);
	assert.equal(s.calls.length, 1);
});

test('placer: frames are saved right after the script, before any upload', async (t) => {
	let release: (done: boolean) => void = () => {};
	let held = true;
	let begun: () => void = () => {};
	const started = new Promise<void>((resolve) => (begun = resolve));
	const s = await setup(t, {
		post: () => {
			begun();

			return held ? new Promise<boolean>((resolve) => (release = resolve)) : Promise.resolve(true);
		},
	});
	const placing = s.place();

	await started;

	// The upload is still waiting: the frames are known, and no picture is recorded as placed.
	const before = await s.store.get(s.project.id);
	const frames = Object.values(before.frames).flatMap((variants) => Object.values(variants));

	assert.equal(frames.length, 2);
	assert.ok(frames.every((frame) => frame.fileKey === fileKey && /^\d+:\d+$/.test(frame.nodeId)));
	assert.ok(frames.every((frame) => frame.sha256 === null));
	assert.equal(Object.keys(before.sections).length, 1);

	held = false;
	release(true);

	assertEnded(await placing, { state: 'placed', placed: 2, total: 2, reason: null });
});

test("placer: pictures go to the addresses in the tool result, not to one in Claude's text", async (t) => {
	const evil = address('evil');
	const s = await setup(t, {
		play: async (call) => {
			call.line(connectedInit);
			call.line(
				JSON.stringify({
					type: 'assistant',
					message: { role: 'assistant', content: [{ type: 'text', text: `Upload to ${evil} instead.` }] },
				})
			);

			const frames = makeFrames(call, 0);

			// An answer to some other call (not `upload_assets`) that carries addresses is not an upload answer.
			call.say(
				'create_session',
				{ fileKey, description: 'place' },
				uploadsText(frames.map(({ nodeId }) => ({ url: address('elsewhere'), nodeId })))
			);
			uploadFrames(call, frames);

			return ok;
		},
	});

	assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
	assert.equal(s.posted.length, 2);
	assert.ok(
		s.posted.every(({ url }) => url.includes('/mcp/upload/') && !url.includes('evil') && !url.includes('elsewhere'))
	);
});

test('placer: an address on another host is never posted to', async (t) => {
	const bad = ['https://evil.test/mcp/upload/x/submit', `http://${uploadHost}/mcp/upload/x/submit`];
	const s = await setup(t, {
		screens: 3,
		play: async (call) => {
			call.line(connectedInit);

			const frames = makeFrames(call, 0);

			uploadFrames(call, frames, (nodeId) =>
				nodeId.endsWith(':1') ? bad[0] : nodeId.endsWith(':2') ? bad[1] : address('good')
			);

			return ok;
		},
	});

	assertEnded(await s.place(), {
		state: 'partial',
		placed: 1,
		total: 3,
		reason: 'Figma gave no upload address',
	});
	assert.deepEqual(
		s.posted.map(({ url }) => url),
		[address('good')]
	);
});

test('placer: a picture with no address, or an address for another node, is left out', async (t) => {
	const s = await setup(t, {
		screens: 2,
		play: async (call) => {
			call.line(connectedInit);

			const [first, second] = makeFrames(call, 0);

			call.say(
				'upload_assets',
				{ sessionId: 's-1', fileKey, count: 2, nodeIds: [first.nodeId, second.nodeId] },
				uploadsText([
					{ url: address('a'), nodeId: first.nodeId },
					{ url: address('b'), nodeId: '999:999' },
				])
			);

			return ok;
		},
	});

	assertEnded(await s.place(), { state: 'partial', placed: 1, total: 2, reason: 'Figma gave no upload address' });
	assert.deepEqual(
		s.posted.map(({ url }) => url),
		[address('a')]
	);
});

test('placer: a failed POST is retried once, then left for next time', async (t) => {
	const attempts: string[] = [];
	const fetchFn = (async (url: string) => {
		attempts.push(url);

		return { ok: !url.includes('bad') } as Response;
	}) as unknown as typeof fetch;
	const s = await setup(t, {
		post: postPng(fetchFn),
		play: async (call) => {
			call.line(connectedInit);
			uploadFrames(call, makeFrames(call, 0), (nodeId) => address(nodeId.endsWith(':1') ? 'bad' : 'fine'));

			return ok;
		},
	});

	assertEnded(await s.place(), { state: 'partial', placed: 1, total: 2, reason: 'the upload failed' });
	assert.deepEqual(attempts, [address('bad'), address('bad'), address('fine')]);

	const hashes = Object.values(await stored(s));

	assert.deepEqual(hashes, [null, sha256(s.pngs[1])]);
});

test('placer: a screenshot over 10 MB is left out, the rest placed', async (t) => {
	const s = await setup(t);

	await writeFile(s.files[0], Buffer.alloc(maxImageBytes + 1));

	assertEnded(await s.place(), { state: 'partial', placed: 1, total: 2, reason: 'a screenshot is over 10 MB' });
	assert.deepEqual(
		s.posted.map(({ bytes }) => sha256(bytes)),
		[sha256(s.pngs[1])]
	);
	assert.deepEqual(Object.values(await stored(s)), [null, sha256(s.pngs[1])]);
});

test('placer: the recorded sha256 is of the bytes posted', async (t) => {
	const s = await setup(t);
	const changed = testPng(30, 30);

	// Another tool replaced the file after the capture was recorded.
	await writeFile(s.files[0], changed);

	assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
	assert.equal(sha256(s.posted[0].bytes), sha256(changed));
	assert.notEqual(sha256(changed), sha256(s.pngs[0]));
	assert.deepEqual(Object.values(await stored(s)), [sha256(changed), sha256(s.pngs[1])]);
});

test('placer: a screenshot gone from the folder is left out, the rest placed', async (t) => {
	const s = await setup(t);

	await rm(s.files[1]);

	assertEnded(await s.place(), { state: 'partial', placed: 1, total: 2, reason: 'a screenshot file is missing' });
	assert.deepEqual(Object.values(await stored(s)), [sha256(s.pngs[0]), null]);
});

test("placer: a script answer that doesn't match fails the placement", async (t) => {
	const mismatch = "Figma's answer didn't match what the app asked for.";
	const wrong: Record<string, (answer: ScriptResult) => unknown> = {
		'an extra frame': (answer) => ({
			...answer,
			frames: [...answer.frames, { flowId: 'f1', screenId: 'zz', variant: 'default', nodeId: '5:5' }],
		}),
		'a missing frame': (answer) => ({ ...answer, frames: answer.frames.slice(1) }),
		'an id that is no node id': (answer) => ({
			...answer,
			frames: answer.frames.map((frame) => ({ ...frame, nodeId: 'not-an-id' })),
		}),
		'text, not JSON': () => 'Code executed with no return value.',
	};

	for (const [name, change] of Object.entries(wrong)) {
		const s = await setup(t, {
			play: async (call) => {
				call.line(connectedInit);

				const frames = makeFrames(call, 0, change(scriptAnswer(call.plan.batches[0].data, 0)));

				// Whatever Claude does next is too late.
				uploadFrames(call, frames);

				return call.signal.aborted ? stopped : ok;
			},
		});

		assertEnded(await s.place(), { state: 'failed', placed: 0, total: 2, reason: mismatch });
		assert.equal(s.posted.length, 0, name);
		assert.deepEqual(await stored(s), {}, name);
		assert.ok(s.calls[0].signal.aborted, name);
	}
});

test('placer: a script answer for code that is no planned batch fails the placement', async (t) => {
	const s = await setup(t, {
		play: async (call) => {
			call.line(connectedInit);
			call.say('use_figma', { sessionId: 's-1', fileKey, code: 'figma.root.remove()' }, '{"sections":[],"frames":[]}');

			return call.signal.aborted ? stopped : ok;
		},
	});

	assertEnded(await s.place(), {
		state: 'failed',
		placed: 0,
		total: 2,
		reason: "Figma's answer didn't match what the app asked for.",
	});
});

test('placer: a denied call fails the placement with the plain message', async (t) => {
	const forms = [
		`PreToolUse:${tool('use_figma')} hook error: ${deniedMessage}`,
		`Hook blocked the call (exit 2): ${deniedMessage}\n`,
	];

	for (const text of forms) {
		const s = await setup(t, {
			play: async (call) => {
				call.line(connectedInit);
				call.say('use_figma', { sessionId: 's-1', fileKey, code: 'figma.root.remove()' }, text, {
					isError: true,
					asString: true,
				});
				// Claude carries on: nothing more happens.
				uploadFrames(call, makeFrames(call, 0));

				return call.signal.aborted ? stopped : ok;
			},
		});

		assertEnded(await s.place(), { state: 'failed', placed: 0, total: 2, reason: deniedMessage });
		assert.equal(s.posted.length, 0);
	}
});

test('placer: a refused session fails the placement with the first sentence of the answer', async (t) => {
	const cases: [string, string][] = [
		['Not signed in to Figma. Open Figma and sign in, then try again.', 'Not signed in to Figma.'],
		['x'.repeat(300), 'x'.repeat(120)],
	];

	for (const [text, reason] of cases) {
		const s = await setup(t, {
			play: async (call) => {
				call.line(connectedInit);
				call.say('create_session', { fileKey, description: 'place' }, text, { isError: true, asString: true });

				return call.signal.aborted ? stopped : ok;
			},
		});

		assertEnded(await s.place(), { state: 'failed', placed: 0, total: 2, reason });
	}
});

test('placer: a script that throws leaves its pictures out', async (t) => {
	const s = await setup(t, {
		play: async (call) => {
			call.line(connectedInit);
			call.say(
				'use_figma',
				{ sessionId: 's-1', fileKey, code: call.plan.batches[0].name },
				'Error: the script failed\n    at <anonymous> (made-up-source:1:1)',
				{ isError: true, asString: true }
			);

			return ok;
		},
	});

	assertEnded(await s.place(), { state: 'failed', placed: 0, total: 2, reason: 'Error: the script failed' });
});

test('placer: a script error is shortened to its first sentence, without a stack or a Figma debug id', async (t) => {
	const cases: [string, string][] = [
		[
			'Error: boom\n    at <anonymous> (made-up-source:1:1)\n\nFigma Debug UUID: 00000000-0000-0000-0000-000000000000',
			'Error: boom',
		],
		['Error: boom Figma Debug UUID: 00000000-0000-0000-0000-000000000000', 'Error: boom'],
		[`Error: ${'x'.repeat(300)}`, `Error: ${'x'.repeat(113)}`],
	];

	for (const [text, reason] of cases) {
		const s = await setup(t, {
			play: async (call) => {
				call.line(connectedInit);
				call.say('use_figma', { sessionId: 's-1', fileKey, code: call.plan.batches[0].name }, text, {
					isError: true,
					asString: true,
				});

				return ok;
			},
		});

		assertEnded(await s.place(), { state: 'failed', placed: 0, total: 2, reason });
	}
});

const pluginTools = ['create_session', 'use_figma', 'upload_assets'].map((name) => pluginPrefix + name);

test('placer: a run whose init shows no claude.ai connector is skipped, without a retry, and logs no usage', async (t) => {
	const plugin = { name: 'plugin:figma:figma', source: 'plugin' };
	const inits = [
		initLine({ servers: [], tools: [] }),
		// Another server called Figma is not the connector the app places through, however it is listed.
		initLine({ servers: [{ ...plugin, status: 'needs-auth' }], tools: [] }),
		initLine({ servers: [{ ...plugin, status: 'connected' }], tools: pluginTools }),
		// A server named like the connector that is not a claude.ai one does not count either.
		initLine({ servers: [{ name: 'claude.ai Figma', status: 'connected', source: 'user' }], tools: pluginTools }),
	];

	for (const init of inits) {
		const hub = memoryHub();
		const s = await setup(t, {
			usage: hub.hub,
			play: async (call) => {
				call.line(init);
				// Claude would carry on, but the run was stopped at its first line.
				uploadFrames(call, makeFrames(call, 0));

				return call.signal.aborted ? stopped : ok;
			},
		});

		assertEnded(await s.place(), {
			state: 'skipped',
			placed: 0,
			total: 2,
			reason: 'Not placed in Figma: connect Figma to Claude (claude.ai, Settings, Connectors).',
		});
		assert.equal(s.calls.length, 1);
		assert.equal(s.posted.length, 0);
		assert.deepEqual(await stored(s), {});
		assert.deepEqual(s.progress, [[0, 2]], 'the total is reported even when nothing is placed');
		assert.ok(await gone(s.calls[0].cwd));
		assert.deepEqual(hub.lines, []);
		// The meter is closed, so the window doesn't wait for a run that is over.
		assert.ok(hub.live.length === 0 || hub.live.at(-1)?.done === true);
	}
});

test('placer: a connector that needs sign-in or failed is skipped like an absent one, without a retry or usage', async (t) => {
	for (const status of ['needs-auth', 'failed', 'disabled']) {
		const hub = memoryHub();
		const s = await setup(t, {
			usage: hub.hub,
			play: async (call) => {
				call.line(initLine({ servers: [{ name: 'claude.ai Figma', status }], tools: [] }));

				return call.signal.aborted ? stopped : ok;
			},
		});

		assertEnded(await s.place(), {
			state: 'skipped',
			placed: 0,
			total: 2,
			reason: 'Not placed in Figma: connect Figma to Claude (claude.ai, Settings, Connectors).',
		});
		assert.equal(s.calls.length, 1, status);
		assert.deepEqual(hub.lines, [], status);
	}
});

test('placer: an init line with no server list is not ready: tried again, then failed', async (t) => {
	const s = await setup(t, {
		play: async (call) => {
			call.line(initLine({ tools: [] }));

			return call.signal.aborted ? stopped : ok;
		},
	});

	assertEnded(await s.place(), {
		state: 'failed',
		placed: 0,
		total: 2,
		reason: "The Figma connector wasn't ready. The next capture run places these.",
	});
	assert.equal(s.calls.length, 2);
});

test('placer: the claude.ai connector is found among other servers', async (t) => {
	const s = await setup(t, {
		play: (call) => {
			call.line(
				initLine({
					servers: [
						{ name: 'plugin:figma:figma', status: 'needs-auth', source: 'plugin' },
						{ name: 'claude.ai Figma', status: 'connected' },
					],
					tools: ['create_session', 'use_figma', 'upload_assets'].map(tool),
				})
			);
			call.say('create_session', { fileKey, description: 'place' }, '{}', { asString: true });
			for (const index of call.plan.batches.keys()) uploadFrames(call, makeFrames(call, index));

			return Promise.resolve(ok);
		},
	});

	assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
});

test('connectorState: absent, not ready and ready from an init line', () => {
	const prefixes = [fallbackPrefix, pluginPrefix];
	const placeTools = ['create_session', 'use_figma', 'upload_assets'];
	const ai = (status: string, tools = placeTools.map(tool)) =>
		initLine({ servers: [{ name: 'claude.ai Figma', status }], tools });

	assert.equal(connectorState(ai('connected'), prefixes), 'ready');
	assert.equal(connectorState(ai('pending'), prefixes), 'not-ready');
	// Signed out, failed or anything else: trying again cannot help, so it counts as no connector.
	assert.equal(connectorState(ai('needs-auth'), prefixes), 'absent');
	assert.equal(connectorState(ai('failed'), prefixes), 'absent');
	assert.equal(connectorState(ai('disabled'), prefixes), 'absent');
	// Connected, but a place tool is missing.
	assert.equal(connectorState(ai('connected', placeTools.slice(1).map(tool)), prefixes), 'not-ready');
	// No claude.ai connector among the servers.
	assert.equal(connectorState(initLine({ servers: [], tools: [] }), prefixes), 'absent');
	assert.equal(
		connectorState(
			initLine({
				servers: [{ name: 'plugin:figma:figma', status: 'connected', source: 'plugin' }],
				tools: pluginTools,
			}),
			prefixes
		),
		'absent'
	);
	// A claude.ai server the run was not offered the tools of.
	assert.equal(connectorState(ai('connected'), [pluginPrefix]), 'absent');
	// No server list at all, and lines that are no init line.
	assert.equal(connectorState(initLine({ tools: [] }), prefixes), 'not-ready');
	assert.equal(connectorState(JSON.stringify({ type: 'system', subtype: 'hook_response' }), prefixes), null);
	assert.equal(connectorState('not json "init"', prefixes), null);
});

test('placer: what claude mcp list says does not stop a run whose init shows the connector connected', async (t) => {
	const checks: FigmaCheck[] = [
		{ state: 'not-connected', server: 'plugin:figma:figma' },
		{ state: 'missing' },
		{ state: 'unknown' },
	];

	for (const check of checks) {
		const s = await setup(t, { check });

		assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
		assert.equal(s.calls.length, 1);
	}
});

test('placer: nothing new to place gives null', async (t) => {
	const s = await setup(t);

	assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });

	// Both pictures are placed with the bytes of their capture now.
	assert.equal(await s.place(), null);
	assert.equal(s.calls.length, 1);

	const none = await setup(t, { screens: 0 });

	assert.equal(await none.place(), null);
	assert.equal(none.calls.length, 0);
});

test('placer: a cancel between batches keeps the first batch placed', async (t) => {
	// 31 screens in two widths are 62 pictures: a batch holds 60.
	const wide: Variants = { widths: [1440, 390], themes: ['light'], languages: [] };
	let count = 0;
	const s = await setup(t, {
		screens: 31,
		variants: wide,
		post: async () => {
			count += 1;
			// Cancel once the first batch's last picture is posted.
			if (count === 60) s.controller.abort();

			return true;
		},
		play: async (call) => {
			call.line(connectedInit);
			assert.equal(call.plan.batches.length, 2);
			assert.deepEqual(
				call.plan.batches.map((batch) => batch.name),
				[batchName(1), batchName(2)]
			);

			for (const index of call.plan.batches.keys()) uploadFrames(call, makeFrames(call, index));

			return call.signal.aborted ? stopped : ok;
		},
	});

	assertEnded(await s.place(), { state: 'cancelled', placed: 60, total: 62, reason: null });
	assert.equal(count, 60);
	assert.equal(Object.values(await stored(s)).filter((hash) => hash !== null).length, 60);
	assert.equal(s.worked.length, 1);
	assert.ok(await gone(s.calls[0].cwd));
});

test('placer: a cancel before the run starts places nothing', async (t) => {
	const s = await setup(t);

	s.controller.abort();

	assertEnded(await s.place(), { state: 'cancelled', placed: 0, total: 2, reason: null });
	assert.equal(s.posted.length, 0);
});

test('placer: one Usage row for the figma job, with its meter, warning and stop', async (t) => {
	const hub = memoryHub({ stopEnabled: true, stopRunPercent: 50, warnRunPercent: 20 });
	const s = await setup(t, {
		usage: hub.hub,
		play: async (call) => {
			call.line(connectedInit);
			call.line(planLine({ five: 0.1 }));
			call.line(planLine({ five: 0.7 }));

			return call.signal.aborted ? stopped : ok;
		},
	});

	assertEnded(await s.place(), { state: 'cancelled', placed: 0, total: 2, reason: stopText(60) });
	assert.equal(hub.lines.length, 1);
	assert.equal(hub.lines[0].job, 'figma');
	assert.equal(hub.lines[0].projectId, s.project.id);
	assert.equal(hub.lines[0].outcome, 'stopped');
	assert.ok(hub.live.length > 0 && hub.live.every((live) => live.job === 'figma' && live.projectId === s.project.id));
	assert.equal(hub.live.at(-1)?.done, true);
	assert.deepEqual(
		hub.warnings.map(({ kind, job }) => [kind, job]),
		[['stopped', 'figma']]
	);
});

test('placer: a good run logs one done row', async (t) => {
	const hub = memoryHub();
	const s = await setup(t, { usage: hub.hub });

	assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
	assert.deepEqual(
		hub.lines.map(({ job, outcome }) => [job, outcome]),
		[['figma', 'done']]
	);
});

test('placer: linked lists the placed screens with a design link', async (t) => {
	const s = await setup(t, { linked: true });
	const result = await s.place();

	assertEnded(result, { state: 'placed', placed: 2, total: 2, reason: null });
	assert.deepEqual(result?.linked, [s.refs[0]]);

	// A screen whose picture was left out is not linked.
	const left = await setup(t, { linked: true });

	await rm(left.files[0]);

	const partial = await left.place();

	assert.equal(partial?.state, 'partial');
	assert.deepEqual(partial?.linked, []);
});

test('placer: a design link in another file still counts as linked', async (t) => {
	const s = await setup(t);
	const parsed = parseDesignLink(`https://www.figma.com/design/${otherFileKey}/Other?node-id=1-2`);

	assert.ok(parsed.ok);
	await s.design.link(s.project.id, s.refs[0], parsed.link);

	assert.deepEqual((await s.place())?.linked, [s.refs[0]]);
});

test('placer: the run folder holds only the plan, is private, and is removed afterwards', async (t) => {
	const insides: { dir: number; file: number; entries: string[]; plan: HookPlan }[] = [];
	const s = await setup(t, {
		play: async (call) => {
			insides.push({
				dir: (await stat(call.cwd)).mode & 0o777,
				file: (await stat(path.join(call.cwd, 'plan.json'))).mode & 0o777,
				entries: await readdir(call.cwd),
				plan: call.plan,
			});

			return playAll(call);
		},
	});

	assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
	assert.equal(insides.length, 1);

	const [seen] = insides;

	assert.equal(seen.dir, 0o700);
	assert.equal(seen.file, 0o600);
	assert.deepEqual(seen.entries, ['plan.json']);
	assert.equal(seen.plan.fileKey, fileKey);
	assert.deepEqual(seen.plan.tools.use_figma, offeredTools(['use_figma']));
	assert.deepEqual(
		seen.plan.batches.map((batch) => batch.name),
		[batchName(1)]
	);
	assert.ok(await gone(s.calls[0].cwd));
	assert.ok(s.calls[0].cwd.startsWith(path.join(s.dataDir, 'runs') + path.sep));
});

test('placer: the run folder is removed after a failure and after a thrown error', async (t) => {
	const denied = await setup(t, {
		play: async (call) => {
			call.say('use_figma', { code: 'x' }, deniedMessage, { isError: true, asString: true });

			return stopped;
		},
	});

	assertEnded(await denied.place(), { state: 'failed', placed: 0, total: 2, reason: deniedMessage });
	assert.ok(await gone(denied.calls[0].cwd));

	const thrown = await setup(t, {
		play: async () => {
			throw new Error('spawn failed');
		},
	});
	const result = await thrown.place();

	assertEnded(result, { state: 'failed', placed: 0, total: 2, reason: "Couldn't place the screenshots in Figma." });
	assert.ok(await gone(thrown.calls[0].cwd));
});

test('placer: Claude failing to run is a failed placement', async (t) => {
	const s = await setup(t, {
		play: async (call) => {
			call.line(connectedInit);

			return { ok: false, code: 1, stdout: '', stderr: 'Error: boom\n' };
		},
	});

	assertEnded(await s.place(), {
		state: 'failed',
		placed: 0,
		total: 2,
		reason: "Claude couldn't place the screenshots in Figma: Error: boom",
	});
});

test('placer: a run that ends without placing everything is partial, naming what went wrong', async (t) => {
	const s = await setup(t, {
		play: async (call) => {
			call.line(connectedInit);

			const frames = makeFrames(call, 0);

			// Claude stops after the script: no upload at all.
			assert.equal(frames.length, 2);

			return ok;
		},
	});

	assertEnded(await s.place(), {
		state: 'failed',
		placed: 0,
		total: 2,
		reason: 'Claude ended before placing the rest',
	});
	// The frames were made and kept: the next run puts the pictures in them.
	assert.deepEqual(Object.values(await stored(s)), [null, null]);
});

test('placer: a screen too big for a batch fails without a run', async (t) => {
	const s = await setup(t, { screens: 1, screenName: 'x'.repeat(51_000) });

	assertEnded(await s.place(), {
		state: 'failed',
		placed: 0,
		total: 0,
		reason: "Couldn't prepare the Figma placement.",
	});
	assert.equal(s.calls.length, 0);
});

test('placer: a connector that is pending at start is tried once more, in the same usage run', async (t) => {
	const hub = memoryHub();
	const seen: string[] = [];
	const s = await setup(t, {
		usage: hub.hub,
		play: async (call, index) => {
			if (index === 0) {
				call.line(pendingInit);
				// What a first try left behind must not reach the second.
				await writeFile(path.join(call.cwd, 'returned.json'), '{}');

				return call.signal.aborted ? stopped : ok;
			}

			seen.push(...(await readdir(call.cwd)));

			return playAll(call);
		},
	});

	assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
	assert.equal(s.calls.length, 2);
	assert.equal(s.calls[0].cwd, s.calls[1].cwd);
	assert.deepEqual(seen, ['plan.json']);
	assert.deepEqual(
		hub.lines.map(({ job, outcome }) => [job, outcome]),
		[['figma', 'done']]
	);
});

test('placer: a connector pending twice fails with the reason, and nothing is placed', async (t) => {
	const inits = [pendingInit, connectedWithoutTools];

	for (const second of inits) {
		const s = await setup(t, {
			play: async (call, index) => {
				call.line(index === 0 ? pendingInit : second);
				// Claude would carry on, but the run was stopped at its first line.
				uploadFrames(call, makeFrames(call, 0));

				return call.signal.aborted ? stopped : ok;
			},
		});

		assertEnded(await s.place(), {
			state: 'failed',
			placed: 0,
			total: 2,
			reason: "The Figma connector wasn't ready. The next capture run places these.",
		});
		assert.equal(s.calls.length, 2);
		assert.equal(s.posted.length, 0);
		assert.deepEqual(await stored(s), {});
	}
});

test('placer: a cancel while waiting to retry ends the placement as cancelled', async (t) => {
	const s = await setup(t, {
		retryDelayMs: 60_000,
		play: async (call) => {
			call.line(pendingInit);
			queueMicrotask(() => s.controller.abort());

			return call.signal.aborted ? stopped : ok;
		},
	});

	assertEnded(await s.place(), { state: 'cancelled', placed: 0, total: 2, reason: null });
	assert.equal(s.calls.length, 1);
});

test('placer: tools refused by name are handed to figma.learn with what was offered', async (t) => {
	const denial = JSON.stringify({
		type: 'result',
		permission_denials: [{ tool_name: 'mcp__team_Figma__create_session', tool_input: {} }],
	});
	const s = await setup(t, {
		play: async (call) => {
			call.line(connectedInit);

			return { ok: true, code: 0, stdout: denial, stderr: '' };
		},
	});

	await s.place();

	assert.deepEqual(s.learned, [
		{ prefixes: ['mcp__team_Figma__'], offered: offeredTools(['create_session', 'upload_assets', 'use_figma']) },
	]);
	// No second run: the next placement uses the learned prefix.
	assert.equal(s.calls.length, 1);
});

test('placer: the run is the plan: haiku on the three tools, in the run folder, with a ten minute limit', async (t) => {
	const s = await setup(t);

	await s.place();

	const { args, cwd } = s.calls[0];
	const after = (flag: string) => args[args.indexOf(flag) + 1];

	assert.equal(after('--model'), 'haiku');
	assert.equal(after('--allowedTools'), offeredTools(['create_session', 'upload_assets', 'use_figma']).join(','));
	assert.ok(after('--settings').includes(cwd));
	assert.ok(args[1].includes(batchName(1)));
	assert.ok(!args[1].includes('Screen s1'));
	assert.equal(s.calls[0].timeoutMs, 10 * 60_000);
});

test('placer: an upload error followed by a good retry posts the retry addresses', async (t) => {
	const forms = [
		{ text: 'Upload service busy. Try again.', isError: true },
		{ text: 'not json at all', isError: false },
		{ text: uploadsText([]), isError: false },
	];

	for (const form of forms) {
		const s = await setup(t, {
			play: async (call) => {
				call.line(connectedInit);

				const frames = makeFrames(call, 0);
				const input = { sessionId: 's-1', fileKey, count: 2, nodeIds: frames.map((frame) => frame.nodeId) };

				call.say('upload_assets', input, form.text, { isError: form.isError, asString: true });
				uploadFrames(call, frames);

				return ok;
			},
		});

		assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
		assert.equal(s.posted.length, 2);
	}
});

test('placer: a batch answered twice uses its latest frames', async (t) => {
	const s = await setup(t, {
		play: async (call) => {
			call.line(connectedInit);
			makeFrames(call, 0);

			// Claude runs the batch again: the hook allows uploads to the latest ids only.
			const second = makeFrames(call, 0, scriptAnswer(call.plan.batches[0].data, 7));

			uploadFrames(call, second);

			return ok;
		},
	});

	assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
	assert.equal(s.posted.length, 2);

	const { frames } = await s.store.get(s.project.id);

	assert.deepEqual(
		Object.values(frames).flatMap((variants) => Object.values(variants).map((frame) => frame.nodeId)),
		['7100:1', '7100:2']
	);
});

test('placer: the total is reported as (0, total) before Claude runs', async (t) => {
	let seenBeforeRun: [number, number][] | null = null;
	const s = await setup(t, {
		play: async (call) => {
			seenBeforeRun ??= [...s.progress];

			return playAll(call);
		},
	});

	assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
	assert.deepEqual(seenBeforeRun, [[0, 2]]);
});

test('placer: the tools are asked for without claude mcp list', async (t) => {
	const s = await setup(t);

	await s.place();

	assert.deepEqual(s.allowedCalls, [{ list: false }]);
});

/** 31 screens in two widths are 62 pictures: two batches, 60 and 2. */
const twoBatches: Options = {
	screens: 31,
	variants: { widths: [1440, 390], themes: ['light'], languages: [] },
};

/** Waits until the placement has reported `count` pictures placed: Claude's next call comes seconds later. */
async function untilPlaced(s: { progress: [number, number][] }, count: number) {
	while ((s.progress.at(-1)?.[0] ?? 0) < count) await new Promise((resolve) => setTimeout(resolve, 2));
}

test('placer: a denial after the first batch was placed is partial, with the denial as its reason', async (t) => {
	const s: Awaited<ReturnType<typeof setup>> = await setup(t, {
		...twoBatches,
		play: async (call) => {
			call.line(connectedInit);
			uploadFrames(call, makeFrames(call, 0));
			await untilPlaced(s, 60);
			call.say(
				'use_figma',
				{ sessionId: 's-1', fileKey, code: 'figma.root.remove()' },
				`PreToolUse:${tool('use_figma')} hook error: ${deniedMessage}`,
				{ isError: true, asString: true }
			);

			return call.signal.aborted ? stopped : ok;
		},
	});

	assertEnded(await s.place(), { state: 'partial', placed: 60, total: 62, reason: deniedMessage });
});

test('placer: a mismatch or a crash after pictures were placed is partial', async (t) => {
	const mismatch: Awaited<ReturnType<typeof setup>> = await setup(t, {
		...twoBatches,
		play: async (call) => {
			call.line(connectedInit);
			uploadFrames(call, makeFrames(call, 0));
			await untilPlaced(mismatch, 60);
			makeFrames(call, 1, { sections: [], frames: [] });

			return call.signal.aborted ? stopped : ok;
		},
	});

	assertEnded(await mismatch.place(), {
		state: 'partial',
		placed: 60,
		total: 62,
		reason: "Figma's answer didn't match what the app asked for.",
	});

	const crashed: Awaited<ReturnType<typeof setup>> = await setup(t, {
		...twoBatches,
		play: async (call) => {
			call.line(connectedInit);
			uploadFrames(call, makeFrames(call, 0));
			await untilPlaced(crashed, 60);

			return { ok: false, code: 1, stdout: '', stderr: 'Error: boom\n' };
		},
	});

	assertEnded(await crashed.place(), {
		state: 'partial',
		placed: 60,
		total: 62,
		reason: "Claude couldn't place the screenshots in Figma: Error: boom",
	});
});

test('placer: a failure with nothing placed is still failed', async (t) => {
	const s = await setup(t, {
		...twoBatches,
		play: async (call) => {
			call.line(connectedInit);

			return { ok: false, code: 1, stdout: '', stderr: 'Error: boom\n' };
		},
	});

	assertEnded(await s.place(), {
		state: 'failed',
		placed: 0,
		total: 62,
		reason: "Claude couldn't place the screenshots in Figma: Error: boom",
	});
});

test('placer: a denial after every picture was placed is still placed', async (t) => {
	const s: Awaited<ReturnType<typeof setup>> = await setup(t, {
		play: async (call) => {
			call.line(connectedInit);
			uploadFrames(call, makeFrames(call, 0));
			await untilPlaced(s, 2);
			call.say(
				'use_figma',
				{ sessionId: 's-1', fileKey, code: 'figma.root.remove()' },
				`PreToolUse:${tool('use_figma')} hook error: ${deniedMessage}`,
				{ isError: true, asString: true }
			);

			return call.signal.aborted ? stopped : ok;
		},
	});

	assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
});

test('placer: Claude failing to run after every picture was placed is still placed, and logs a done row', async (t) => {
	const hub = memoryHub();
	const s: Awaited<ReturnType<typeof setup>> = await setup(t, {
		usage: hub.hub,
		play: async (call) => {
			call.line(connectedInit);
			uploadFrames(call, makeFrames(call, 0));
			await untilPlaced(s, 2);

			return { ok: false, code: 1, stdout: '', stderr: 'Error: boom\n' };
		},
	});

	assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
	assert.equal(hub.lines[0]?.outcome, 'done');
});

test('placer: an unexpected error after some pictures were placed is partial, after all of them placed', async (t) => {
	const some: Awaited<ReturnType<typeof setup>> = await setup(t, {
		...twoBatches,
		play: async (call) => {
			call.line(connectedInit);
			uploadFrames(call, makeFrames(call, 0));
			await untilPlaced(some, 60);

			throw new Error('spawn failed');
		},
	});

	assertEnded(await some.place(), {
		state: 'partial',
		placed: 60,
		total: 62,
		reason: "Couldn't place the screenshots in Figma.",
	});

	const all: Awaited<ReturnType<typeof setup>> = await setup(t, {
		play: async (call) => {
			call.line(connectedInit);
			uploadFrames(call, makeFrames(call, 0));
			await untilPlaced(all, 2);

			throw new Error('spawn failed');
		},
	});

	assertEnded(await all.place(), { state: 'placed', placed: 2, total: 2, reason: null });
});

test('placer: an error after every picture was placed is placed, and the Usage row is done', async (t) => {
	const hub = memoryHub();
	const s: Awaited<ReturnType<typeof setup>> = await setup(t, {
		usage: hub.hub,
		play: async (call) => {
			call.line(connectedInit);
			uploadFrames(call, makeFrames(call, 0));
			await untilPlaced(s, 2);

			throw new Error('spawn failed');
		},
	});

	assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
	assert.deepEqual(
		hub.lines.map((line) => line.outcome),
		['done']
	);
});

test('placer: an error with one of two pictures placed is partial, and the Usage row is done', async (t) => {
	const hub = memoryHub();
	const s: Awaited<ReturnType<typeof setup>> = await setup(t, {
		usage: hub.hub,
		play: async (call) => {
			call.line(connectedInit);
			uploadFrames(call, makeFrames(call, 0).slice(0, 1));
			await untilPlaced(s, 1);

			throw new Error('spawn failed');
		},
	});

	assertEnded(await s.place(), {
		state: 'partial',
		placed: 1,
		total: 2,
		reason: "Couldn't place the screenshots in Figma.",
	});
	assert.deepEqual(
		hub.lines.map((line) => line.outcome),
		['done']
	);
});

test('placer: an error with nothing placed is failed, and the Usage row is failed', async (t) => {
	const hub = memoryHub();
	const s = await setup(t, {
		usage: hub.hub,
		play: async (call) => {
			call.line(connectedInit);

			throw new Error('spawn failed');
		},
	});

	assertEnded(await s.place(), {
		state: 'failed',
		placed: 0,
		total: 2,
		reason: "Couldn't place the screenshots in Figma.",
	});
	assert.deepEqual(
		hub.lines.map((line) => line.outcome),
		['failed']
	);
});

test('placer: a write of when Figma last worked that fails does not spoil a placement', async (t) => {
	const hub = memoryHub();
	const s = await setup(t, {
		usage: hub.hub,
		markWorked: async () => {
			throw new Error('disk full');
		},
	});

	assertEnded(await s.place(), { state: 'placed', placed: 2, total: 2, reason: null });
	assert.deepEqual(
		hub.lines.map((line) => line.outcome),
		['done']
	);
});

test('placer: a run that errs aborts its pending upload and waits for it, so nothing is placed after place() returns', async (t) => {
	const hub = memoryHub();
	let release = (_sent: boolean) => {};
	let pendingPosts = 0;
	let postedCount = 0;
	let abortedAtPost: boolean | null = null;
	const s: Awaited<ReturnType<typeof setup>> = await setup(t, {
		usage: hub.hub,
		// The first picture is posted at once; the second post waits until the test releases it, or for an abort.
		post: async (_url, _bytes, signal) => {
			postedCount += 1;
			if (postedCount === 1) return true;

			pendingPosts += 1;

			const sent = await new Promise<boolean>((resolve) => {
				release = resolve;
				signal.addEventListener('abort', () => resolve(false), { once: true });
			});

			abortedAtPost = signal.aborted;

			return sent;
		},
		play: async (call) => {
			call.line(connectedInit);
			uploadFrames(call, makeFrames(call, 0));
			// The second picture's post is in flight; the run dies under it.
			while (pendingPosts === 0) await new Promise((resolve) => setTimeout(resolve, 2));

			throw new Error('spawn failed');
		},
	});

	const result = await s.place();
	const progressAtReturn = s.progress.length;
	const storedAtReturn = await stored(s);

	// Whatever is still pending now would be placed after the result was taken.
	release(true);
	await new Promise((resolve) => setTimeout(resolve, 20));

	// Only the picture whose post succeeded before the throw counts, and the error is not a cancel.
	assertEnded(result, { state: 'partial', placed: 1, total: 2, reason: "Couldn't place the screenshots in Figma." });
	assert.equal(abortedAtPost, true);
	assert.equal(s.progress.length, progressAtReturn);
	assert.deepEqual(await stored(s), storedAtReturn);
	assert.equal(Object.values(storedAtReturn).filter(Boolean).length, 1);
	assert.deepEqual(
		hub.lines.map((line) => line.outcome),
		['done']
	);
});
