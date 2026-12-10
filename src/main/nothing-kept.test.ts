import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Browser, BrowserServer } from 'playwright-core';
import { defaultSettings } from '../shared/settings-defaults.ts';
import type { CaptureEvent, Flow, FlowList, Screen, Variants } from '../shared/types.ts';
import { variantList } from '../shared/variants.ts';
import { connectBrowser, isBrowserInstalled, launchBrowserServer } from './browser.ts';
import { createCaptureManager } from './capture.ts';
import type { ToolResult } from './capture-tools/tools.ts';
import { captureFile, createCaptureStore } from './captures.ts';
import { createFlowStore } from './flows.ts';
import { createProjectStore } from './projects.ts';
import { createRecipeStore } from './recipes.ts';
import { fakeClaude } from './testing/fake-claude.ts';
import type { FakeScript } from './testing/fake-claude.ts';
import { loggedInState, startLoginSite } from './testing/login-site.ts';
import type { LoginSite } from './testing/login-site.ts';
import { noUsage } from './testing/usage.ts';

const skip = (await isBrowserInstalled()) ? false : 'Chromium for Playwright is not installed';
const variants: Variants = { widths: [1440, 390], themes: ['light'], languages: [] };
const typed = 'Made an entry, typed the code.';
const stillWaiting = 'Still waiting for the designer. Call hand_over again to keep waiting, and nothing else.';
const reason = 'Needs a link from the dashboard.';
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

let site: LoginSite;
let server: BrowserServer | undefined;

before(async () => {
	site = await startLoginSite();

	if (!skip) server = await launchBrowserServer();
});

after(async () => {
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

const entryFlow: Flow = {
	id: 'entry',
	name: 'Entry',
	start: '/entry/example',
	access: 'logged-in',
	accessFrom: 'scan',
	origin: 'scan',
	edited: false,
	missing: false,
	state: 'active',
	hiddenAt: null,
	addedAt: null,
	files: [],
	notes: '',
	screens: [screenOf('documents', 'Documents'), screenOf('sign', 'Sign')],
};

/** Every file under `dir`, whatever its depth; a folder that is not there has none. */
async function filesUnder(dir: string): Promise<string[]> {
	const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
	const found = await Promise.all(
		entries.map((entry) =>
			entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : [path.join(dir, entry.name)]
		)
	);

	return found.flat();
}

/** The files under `dir` whose name or content holds one of the `needles`. */
async function holders(dir: string, needles: string[]): Promise<string[]> {
	const found: string[] = [];

	for (const file of await filesUnder(dir)) {
		const content = await readFile(file).catch(() => Buffer.alloc(0));

		if (needles.some((needle) => file.includes(needle) || content.includes(needle))) found.push(file);
	}

	return found;
}

const exists = (file: string) =>
	access(file).then(
		() => true,
		() => false
	);

test("after a run through a step by hand, the designer's token and cookie are nowhere", { skip }, async (t) => {
	assert.ok(server);

	// One run with each: two long tokens, a reference with digits and a dash, a short one of mixed-case letters.
	const tokens = ['tokAbCdEfGhIjKlMn', '2024-00123', 'AbCdEfGh', 'tokZyXwVuTsRqPoNm'];
	const [firstToken = ''] = tokens;
	const needles = [...tokens, 'verified='];
	const root = await mkdtemp(path.join(tmpdir(), 'nothing-kept-test-'));
	const dataDir = path.join(root, 'data');
	const folder = path.join(root, 'shots');
	const appRepo = path.join(root, 'repo');
	const visible: Browser[] = [];

	t.after(async () => {
		await Promise.all(visible.map((open) => open.close().catch(() => undefined)));
		await rm(root, { recursive: true, force: true });
	});
	await Promise.all([mkdir(dataDir), mkdir(folder), mkdir(appRepo)]);

	const projects = createProjectStore({ dataDir, picturesDir: path.join(root, 'pictures') });
	const saved = await projects.save({
		name: 'Test',
		testAddress: site.url,
		appRepo,
		screenshotFolder: folder,
		variants,
	});

	assert.ok(saved.ok, JSON.stringify(saved));

	const projectId = saved.project.id;
	const list: FlowList = {
		scannedAt: null,
		dismissed: [],
		flows: [entryFlow],
		conflicts: [],
		resolved: [],
		sharedFiles: [],
	};

	await mkdir(path.join(dataDir, 'flows'));
	await writeFile(path.join(dataDir, 'flows', `${projectId}.json`), JSON.stringify(list));
	await mkdir(path.dirname(projects.sessionPath(projectId)), { recursive: true });
	await writeFile(projects.sessionPath(projectId), JSON.stringify(loggedInState()));

	const loginBefore = await readFile(projects.sessionPath(projectId));

	// Everything that was told, written to a log or sent: events, notices, console lines, and every call with its answer.
	const events: CaptureEvent[] = [];
	const told: string[] = [];
	const consoleLines: unknown[] = [];
	const transcript: string[] = [];
	const midRun: { found: string[]; runFiles: number }[] = [];
	const state = { token: firstToken, error: '', answering: false };

	for (const method of ['log', 'info', 'warn', 'error'] as const) {
		t.mock.method(console, method, (...args: unknown[]) => void consoleLines.push(args));
	}

	/** What the data folder holds of the designer's parts now, and how many files the run folder has. */
	async function sample() {
		midRun.push({
			found: await holders(dataDir, needles),
			runFiles: (await filesUnder(path.join(dataDir, 'runs'))).length,
		});
	}

	/** The designer: makes an entry in the window the run opened, then answers Done with a note. */
	async function actAsDesigner() {
		const page = visible.at(-1)?.contexts().at(-1)?.pages()[0];

		assert.ok(page, 'The designer has a page.');
		await page.goto(`${site.url}entry/${state.token}`);
		await page.getByLabel('One-time code').fill('123456');
		await page.getByRole('button', { name: 'Verify' }).click();
		await page.getByRole('heading', { name: 'Your documents' }).waitFor();
		// The wait file is there now, and the answer file is there for a moment after the answer.
		await sample();
		assert.equal(await manager.answer({ how: 'done', note: typed }), null);
		await sample();
	}

	const manager = createCaptureManager({
		projects,
		flows: createFlowStore({ dataDir }),
		recipes: createRecipeStore({ dataDir }),
		captures: createCaptureStore({ dataDir }),
		emit: (event) => {
			events.push(event);

			if (event.state === 'waiting' && event.wait?.kind === 'asked' && !state.answering) {
				state.answering = true;
				actAsDesigner()
					.catch((error: unknown) => (state.error = String(error)))
					.finally(() => (state.answering = false));
			}
		},
		dataDir,
		busy: () => null,
		checkSession: async () => ({ state: 'logged-in' }),
		runClaude: (...args) => claude(...args),
		commitOf: async () => 'abc1234',
		settings: async () => defaultSettings,
		usage: noUsage,
		notify: (text) => void told.push(text),
		deskPollMs: 5,
	});

	let script: FakeScript = async () => ({ screens: [] });

	const claude = fakeClaude(
		async (tools, prompt) => {
			transcript.push(`prompt ${prompt}`);

			const spy = {
				async call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
					const result = await tools.call(name, args);

					transcript.push(`${name} ${JSON.stringify(args)} -> ${result.text}`);

					return result;
				},
			};
			const answer = await script(spy, prompt);

			// While the run is still on: nothing in the data folder (the run folder included) holds the designer's parts.
			await sample();

			return answer;
		},
		{
			launchVisible: async () => {
				assert.ok(server);

				const opened = await connectBrowser(server.wsEndpoint());

				visible.push(opened);

				return opened;
			},
		}
	);

	/** `hand_over` called again, as Claude does at a still-waiting answer, until the wait is over. */
	async function handOver(tools: Parameters<FakeScript>[0]) {
		let result = await tools.call('hand_over', { reason });

		for (let tries = 0; result.text === stillWaiting && tries < 400; tries++) {
			result = await tools.call('hand_over', {});
		}

		assert.ok(!result.isError, result.text);
	}

	async function ok(tools: Parameters<FakeScript>[0], name: string, args: Record<string, unknown> = {}) {
		const result = await tools.call(name, args);

		assert.ok(!result.isError, `${name} was refused: ${result.text}`);

		return result.text;
	}

	const ids = ['documents', 'sign'];
	const reached = { screens: ids.map((id) => ({ id, outcome: 'reached' as const })) };

	// First run: Claude finds the way, asks the designer once, and takes both screens.
	script = async (tools) => {
		await ok(tools, 'open', { path: '/entry/example' });
		await handOver(tools);

		const seen = await ok(tools, 'look');
		// The link is named with the token: Claude reads the name with a marker, and the step is kept so.
		const link = /^\[(e\d+)\] link "Sign offer \{by-hand[^}]*\}"/m.exec(seen)?.[1];

		assert.ok(link, `The link to sign is on the page:\n${seen}`);
		await ok(tools, 'capture', { screenId: 'documents' });
		await ok(tools, 'click', { ref: link });
		await ok(tools, 'capture', { screenId: 'sign' });

		return reached;
	};
	await manager.start(projectId, { kind: 'project' }, variants);

	assert.equal(state.error, '');
	assert.equal(claude.calls.length, 1);
	assert.equal(events.filter((event) => event.wait?.kind === 'asked' && event.state === 'waiting').length, 1);

	// The other runs: the stored steps replay up to the step by hand, and another token goes through it. The click on the
	// link named with the token is stored with its marker, so it finds the link named with the new token.
	script = async (tools) => {
		for (const id of ids) {
			let result = await tools.call('replay', { screenId: id });

			for (let tries = 0; result.text === stillWaiting && tries < 400; tries++) {
				result = await tools.call('hand_over', {});
			}

			assert.ok(!result.isError, `replay ${id} was refused: ${result.text}`);
			await ok(tools, 'capture', { screenId: id });
		}

		return reached;
	};

	for (const [run, token] of tokens.slice(1).entries()) {
		const before = events.length;

		state.token = token;
		await manager.start(projectId, { kind: 'project' }, variants);
		await pause(50);

		assert.equal(state.error, '');
		assert.equal(claude.calls.length, run + 2);
		assert.equal(
			events.slice(before).filter((event) => event.wait?.kind === 'asked' && event.state === 'waiting').length,
			1,
			`run ${run + 2} asked the designer once`
		);
		assert.equal(events.at(-1)?.state, 'done', JSON.stringify(events.at(-1)));
	}

	// It worked: both screens, in both widths, in both runs.
	for (const [index, id] of ids.entries()) {
		for (const variant of variantList(variants)) {
			assert.ok(await exists(captureFile(folder, 'entry', index + 1, id, variant.name)), `${id} ${variant.name}`);
		}
	}

	assert.equal(visible.length, tokens.length, 'one window for each run');

	// Nothing is kept: not in any file, prompt, argument, answer, event, notice or line of the console.
	const everything = [
		...claude.calls.flatMap((call) => [...call.args, call.cwd]),
		...transcript,
		...events.map((event) => JSON.stringify(event)),
		...told,
		...consoleLines.map((line) => JSON.stringify(line)),
	];

	for (const needle of needles) {
		assert.deepEqual(
			everything.filter((text) => text.includes(needle)),
			[],
			`${needle} was told or logged`
		);
	}

	// A search that sees nothing proves nothing: it must find a needle in a nested file of the run folder.
	const control = path.join(dataDir, 'runs', 'control', 'note.txt');

	await mkdir(path.dirname(control), { recursive: true });
	await writeFile(control, `a note holding ${firstToken}`);
	assert.deepEqual(await holders(dataDir, needles), [control], 'the search finds a planted needle');
	await rm(path.dirname(control), { recursive: true, force: true });

	const said = JSON.stringify(consoleLines);

	assert.deepEqual(await holders(root, needles), [], `a file holds the designer’s parts. Console: ${said}`);
	assert.ok(midRun.length >= 6, `the run folder was searched ${midRun.length} times`);
	assert.ok(
		midRun.every((one) => one.runFiles > 0),
		`the run folder was empty when searched: ${JSON.stringify(midRun)}`
	);
	assert.deepEqual(
		midRun.flatMap((one) => one.found),
		[],
		`a file held the designer’s parts while the run was on. Console: ${said}`
	);
	assert.deepEqual(await filesUnder(path.join(dataDir, 'runs')), [], 'the runs folder is empty');
	assert.deepEqual(await readFile(projects.sessionPath(projectId)), loginBefore, 'the saved login is as it was');
	assert.ok(
		transcript.some((line) => line.includes('{by-hand')),
		'the parts show as markers'
	);
});
