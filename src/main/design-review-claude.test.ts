import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { differenceKinds } from '../shared/types.ts';
import { denyRules } from './claude.ts';
import { linkMessages } from './design-link.ts';
import {
	frameMessage,
	parseReviewResult,
	reviewArgs,
	reviewPrompt,
	reviewSchema,
	screenshotName,
	userAllowRules,
} from './design-review-claude.ts';
import { connectMessage, fallbackPrefix, figmaDeniedTools } from './figma-tools.ts';

const folder = '/private/var/tmp/flow-design-abc';
const figmaTools = [
	'mcp__claude_ai_Figma__create_session',
	'mcp__claude_ai_Figma__get_metadata',
	'mcp__claude_ai_Figma__get_screenshot',
];
const compareTool = /create_session|get_screenshot|get_metadata/;
const argsFor = (options: Partial<Parameters<typeof reviewArgs>[0]> = {}) =>
	reviewArgs({
		prompt: 'Compare',
		folder,
		figmaTools,
		allowRules: [],
		denyFolders: ['/tmp/data'],
		model: 'sonnet',
		...options,
	});
const valueAfter = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
const denyOf = (args: string[]): string[] => JSON.parse(valueAfter(args, '--settings')).permissions.deny;

test('reviewArgs keeps Claude to one folder and Figma read tools', () => {
	const args = argsFor();
	const after = (flag: string) => valueAfter(args, flag);

	assert.deepEqual(args.slice(0, 2), ['-p', 'Compare']);
	assert.equal(after('--tools'), 'Read');
	assert.equal(
		after('--allowedTools'),
		'Read(//private/var/tmp/flow-design-abc/**),mcp__claude_ai_Figma__create_session,mcp__claude_ai_Figma__get_metadata,mcp__claude_ai_Figma__get_screenshot'
	);
	assert.equal(after('--permission-mode'), 'dontAsk');
	assert.equal(after('--setting-sources'), 'user');
	assert.ok(args.includes('--no-session-persistence'));
	assert.equal(after('--output-format'), 'stream-json');
	assert.deepEqual(JSON.parse(after('--json-schema')), reviewSchema);

	const deny = denyOf(args);

	assert.ok(deny.includes('Read(//tmp/data/**)'));
	assert.ok(deny.includes('Read(**/.env)'));
	for (const rule of denyRules(['/tmp/data'])) assert.ok(deny.includes(rule), rule);

	// What Claude can call: Read in the one folder, a Figma session and the Figma read tools.
	const figmaRead = /^mcp__[A-Za-z0-9_-]*figma[A-Za-z0-9_-]*__(create_session|get_screenshot|get_metadata)$/i;

	for (const entry of after('--allowedTools').split(',')) {
		assert.ok(entry === `Read(/${folder}/**)` || figmaRead.test(entry), entry);
	}
	for (const flag of [
		'--dangerously',
		'--strict-mcp-config',
		'--mcp-config',
		'--add-dir',
		'--allow-dangerously-skip-permissions',
	]) {
		assert.ok(!args.some((arg) => arg.startsWith(flag)), flag);
	}
});

test('reviewArgs denies every other Figma tool of each allowed server, and none it calls', () => {
	const other = ['mcp__figma-desktop__get_screenshot', 'mcp__figma-desktop__get_metadata'];
	const deny = denyOf(argsFor({ figmaTools: [...figmaTools, ...other] }));

	assert.ok(deny.includes('mcp__claude_ai_Figma__use_figma'));
	assert.ok(deny.includes('mcp__claude_ai_Figma__create_new_file'));
	for (const prefix of [fallbackPrefix, 'mcp__figma-desktop__']) {
		for (const tool of figmaDeniedTools) assert.ok(deny.includes(prefix + tool), prefix + tool);
	}
	assert.ok(!deny.some((rule) => compareTool.test(rule)));
	// Each prefix once, however many of its tools are allowed.
	assert.equal(new Set(deny).size, deny.length);
});

test("reviewArgs denies the whole server of any other MCP tool the designer's settings allow", () => {
	const deny = denyOf(argsFor({ allowRules: ['mcp__other__write', 'mcp__more__a', 'mcp__more__b', 'mcp__wide'] }));

	// `mcp__other` covers `mcp__other__write` and every other tool of that server.
	for (const server of ['mcp__other', 'mcp__more', 'mcp__wide']) assert.ok(deny.includes(server), server);
	assert.equal(new Set(deny).size, deny.length);
	// The connector itself is never cut off: under `--strict-mcp-config` claude.ai connectors don't load at all.
	assert.ok(!argsFor({ allowRules: ['mcp__other__write'] }).includes('--strict-mcp-config'));
});

test("reviewArgs keeps the Figma tools a comparison calls when the designer's settings allow them, and denies the rest", () => {
	const deny = denyOf(
		argsFor({
			allowRules: [
				'mcp__claude_ai_Figma__get_screenshot',
				'mcp__claude_ai_Figma__create_session',
				'mcp__claude_ai_Figma__some_new_tool',
				'Read(//Users/someone/**)',
				'Bash(git status)',
			],
		})
	);

	assert.ok(!deny.some((rule) => compareTool.test(rule)));
	assert.ok(deny.includes('mcp__claude_ai_Figma__some_new_tool'));
	// Rules for tools the run doesn't have (`--tools Read`) need no deny.
	assert.ok(!deny.some((rule) => rule.startsWith('Bash') || rule === 'Read(//Users/someone/**)'));
});

test('reviewArgs keeps only the tools a comparison calls of a Figma server the designer allows whole', () => {
	for (const rule of ['mcp__claude_ai_Figma', 'mcp__claude_ai_Figma__*']) {
		const deny = denyOf(argsFor({ allowRules: [rule] }));

		assert.ok(deny.includes('mcp__claude_ai_Figma__send_feedback'), rule);
		assert.ok(deny.includes('mcp__claude_ai_Figma__download_assets'), rule);
		for (const tool of figmaDeniedTools) assert.ok(deny.includes(fallbackPrefix + tool), tool);
		assert.ok(!deny.some((entry) => compareTool.test(entry) || entry === rule), rule);
	}
});

test('reviewArgs treats only the Figma servers it offers as Figma: any other server is denied whole', () => {
	const deny = denyOf(
		argsFor({
			allowRules: ['mcp__figma-desktop', 'mcp__my-figma-notes__get_screenshot', 'mcp__team_Figma__create_session'],
		})
	);

	for (const server of ['mcp__figma-desktop', 'mcp__my-figma-notes', 'mcp__team_Figma']) {
		assert.ok(deny.includes(server), server);
	}
});

test('userAllowRules reads the settings in CLAUDE_CONFIG_DIR when it is set, and in ~/.claude when not', async (t) => {
	const dir = await mkdtemp(path.join(tmpdir(), 'flow-claude-config-'));
	const was = process.env.CLAUDE_CONFIG_DIR;

	t.after(async () => {
		if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR;
		else process.env.CLAUDE_CONFIG_DIR = was;
		await rm(dir, { recursive: true, force: true });
	});
	await writeFile(path.join(dir, 'settings.json'), JSON.stringify({ permissions: { allow: ['mcp__picked__tool'] } }));

	process.env.CLAUDE_CONFIG_DIR = dir;
	assert.deepEqual(await userAllowRules(), ['mcp__picked__tool']);

	delete process.env.CLAUDE_CONFIG_DIR;
	assert.deepEqual(await userAllowRules(), await userAllowRules(path.join(homedir(), '.claude')));
});

test("userAllowRules reads the allow rules of the designer's Claude settings, and none from a broken file", async () => {
	const dir = await mkdtemp(path.join(tmpdir(), 'flow-claude-settings-'));
	const settings = path.join(dir, 'settings.json');

	try {
		assert.deepEqual(await userAllowRules(dir), []);

		await writeFile(settings, JSON.stringify({ permissions: { allow: ['mcp__other__write', 3, 'Read'] } }));
		assert.deepEqual(await userAllowRules(dir), ['mcp__other__write', 'Read']);

		await writeFile(settings, JSON.stringify({ permissions: { allow: 'mcp__other' } }));
		assert.deepEqual(await userAllowRules(dir), []);

		await writeFile(settings, '{ not json');
		assert.deepEqual(await userAllowRules(dir), []);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test('reviewArgs never allows a tool that is not a Figma read tool', () => {
	const args = argsFor({
		figmaTools: [
			...figmaTools,
			'mcp__claude_ai_Figma__use_figma',
			'mcp__claude_ai_Slack__get_screenshot',
			'Bash',
			'mcp__figma__get_screenshot,Bash',
		],
	});

	assert.equal(
		valueAfter(args, '--allowedTools'),
		'Read(//private/var/tmp/flow-design-abc/**),mcp__claude_ai_Figma__create_session,mcp__claude_ai_Figma__get_metadata,mcp__claude_ai_Figma__get_screenshot'
	);
});

test('reviewArgs denies the home folder when the screenshot is outside it, and only then', () => {
	const outside = denyOf(argsFor({ home: '/Users/someone' }));

	assert.ok(outside.includes('Read(~/**)'));

	for (const inside of ['/Users/someone/tmp/flow-design-abc', '/Users/someone']) {
		const deny = denyOf(argsFor({ folder: inside, home: '/Users/someone' }));

		assert.ok(!deny.some((rule) => rule.includes('~')), inside);
	}

	// A folder whose name only starts like the home folder is outside it.
	assert.ok(denyOf(argsFor({ folder: '/Users/someone-else/flow', home: '/Users/someone' })).includes('Read(~/**)'));
});

test('reviewArgs denies Read of every folder it is given, so a broad allow in the designer settings does not reach them', () => {
	const repo = '/Volumes/x/repo';
	const shots = '/Volumes/x/shots/';
	const deny = denyOf(argsFor({ denyFolders: ['/tmp/data', repo, shots], allowRules: ['Read', 'Read(//**)'] }));

	for (const denied of ['/tmp/data', repo, '/Volumes/x/shots']) assert.ok(deny.includes(`Read(/${denied}/**)`), denied);
	// The screenshot's own folder stays readable, even when it is inside a folder that is denied.
	assert.ok(!denyOf(argsFor({ denyFolders: ['/private/var'] })).some((rule) => rule.includes('/private/var/**')));
	assert.ok(denyOf(argsFor({ denyFolders: ['/private/vault'] })).includes('Read(//private/vault/**)'));
});

test('reviewArgs refuses a folder that would widen or break the read rule', () => {
	for (const bad of [
		'relative/folder',
		'/',
		'/tmp/a b',
		'/tmp/a,b',
		'/tmp/a)',
		'/tmp/*',
		'/tmp/../Users',
		'/tmp/./x',
		'/tmp//x',
		'/tmp/x/',
		'',
	]) {
		assert.throws(() => argsFor({ folder: bad }), /Not a folder for a review\./, bad);
	}
});

test('the prompt names the frame and the file, and nothing else from the Mac', () => {
	const prompt = reviewPrompt({ fileKey: 'AbCdEfGhIjKlMnOpQrStUv', nodeId: '12:34', width: 1440, height: 2100 });

	for (const part of [
		'AbCdEfGhIjKlMnOpQrStUv',
		'12:34',
		screenshotName,
		'1440 × 2100',
		'layout',
		'spacing',
		'text',
		'colors',
		'missing',
		'extra',
		'test data',
		'figma-unavailable',
		'frame-not-found',
		'not-a-frame',
		'enableBase64Response',
		'Call create_session first',
	]) {
		assert.ok(prompt.includes(part), part);
	}
	for (const part of ['/Users', '/private', '/var', '/tmp', 'sessions', 'cookie']) {
		assert.ok(!prompt.includes(part), part);
	}
	assert.equal(screenshotName, 'screenshot.png');
});

test('the schema asks for a problem, a summary and the differences, at most 20', () => {
	const schema = reviewSchema as any;

	assert.deepEqual(schema.required, ['problem', 'summary', 'differences']);
	assert.deepEqual(schema.properties.problem.enum, ['none', 'figma-unavailable', 'frame-not-found', 'not-a-frame']);
	assert.equal(schema.properties.differences.maxItems, 20);
	assert.deepEqual(schema.properties.differences.items.properties.kind.enum, [...differenceKinds]);
});

const size = { width: 1440, height: 2100 };
const answer = (output: unknown) => JSON.stringify({ type: 'result', is_error: false, structured_output: output });
const difference = (overrides: Record<string, unknown> = {}) => ({
	area: { x: 10, y: 20, width: 300, height: 40 },
	kind: 'spacing',
	note: 'The heading sits 8 px lower than in the design.',
	...overrides,
});
const review = (overrides: Record<string, unknown> = {}) =>
	parseReviewResult(answer({ problem: 'none', summary: 'Close to the design.', differences: [], ...overrides }), size);

test('parseReviewResult keeps the differences and the frame', () => {
	const second = difference({ area: { x: 0, y: 500, width: 1440, height: 200 }, kind: 'missing', note: 'No banner.' });

	assert.deepEqual(review({ differences: [difference(), second], frame: { width: 1440, height: 2000 } }), {
		ok: true,
		review: {
			summary: 'Close to the design.',
			differences: [difference(), second],
			frame: { width: 1440, height: 2000 },
		},
	});
});

test('parseReviewResult turns a problem into words for the designer', () => {
	assert.deepEqual(review({ problem: 'figma-unavailable' }), {
		ok: false,
		message: connectMessage,
		unreadable: false,
	});
	assert.deepEqual(review({ problem: 'frame-not-found' }), { ok: false, message: frameMessage, unreadable: false });
	assert.deepEqual(review({ problem: 'not-a-frame' }), {
		ok: false,
		message: linkMessages.notFrame,
		unreadable: false,
	});
	assert.equal(frameMessage, "Claude couldn't open this frame in Figma");
});

test('parseReviewResult passes on why Claude stopped', () => {
	assert.deepEqual(parseReviewResult(JSON.stringify({ is_error: true, result: 'Overloaded' }), size), {
		ok: false,
		message: 'Claude stopped: Overloaded',
		unreadable: false,
	});
});

test('parseReviewResult marks an answer it cannot use as unreadable', () => {
	for (const stdout of [
		'not json',
		JSON.stringify({ is_error: false, result: 'Done' }),
		answer(null),
		answer({ problem: 'something', summary: '', differences: [] }),
		answer({ problem: 'toString', summary: '', differences: [] }),
	]) {
		const result = parseReviewResult(stdout, size);

		assert.equal(result.ok, false, stdout);
		assert.equal(!result.ok && result.unreadable, true, stdout);
	}
});

test('parseReviewResult clamps each area to the picture and rounds it', () => {
	const result = review({ differences: [difference({ area: { x: -10, y: 2050, width: 100.6, height: 100 } })] });

	assert.ok(result.ok);
	assert.deepEqual(result.review.differences[0].area, { x: 0, y: 2050, width: 91, height: 50 });
});

test('parseReviewResult drops an area outside the picture, empty, or not made of numbers', () => {
	const result = review({
		differences: [
			difference({ area: { x: 1500, y: 0, width: 100, height: 100 } }),
			difference({ area: { x: 0, y: -300, width: 100, height: 100 } }),
			difference({ area: { x: 10, y: 10, width: 0, height: 100 } }),
			difference({ area: { x: '10', y: 10, width: 100, height: 100 } }),
			difference({ area: null }),
			null,
			difference(),
		],
	});

	assert.ok(result.ok);
	assert.deepEqual(result.review.differences, [difference()]);
});

test('parseReviewResult keeps at most 20 differences and cuts long text', () => {
	const many = review({
		summary: 's'.repeat(2000),
		differences: [
			difference({ kind: 'typo', note: 'n'.repeat(2000) }),
			...Array.from({ length: 24 }, () => difference()),
		],
	});

	assert.ok(many.ok);
	assert.equal(many.review.differences.length, 20);
	assert.equal(many.review.differences[0].kind, 'other');
	assert.equal(many.review.differences[0].note.length, 300);
	assert.equal(many.review.summary.length, 600);
});

test('parseReviewResult accepts a review with no differences, and no frame', () => {
	assert.deepEqual(review(), {
		ok: true,
		review: { summary: 'Close to the design.', differences: [], frame: null },
	});
	for (const frame of [undefined, null, { width: 0, height: 2000 }, { width: '1440', height: 2000 }]) {
		const result = review({ frame });

		assert.ok(result.ok);
		assert.equal(result.review.frame, null);
	}
});

test('reviewArgs streams and names the model and effort', () => {
	const args = argsFor({ model: 'sonnet' });
	const after = (flag: string) => valueAfter(args, flag);

	assert.equal(after('--output-format'), 'stream-json');
	assert.ok(args.includes('--verbose'));
	assert.equal(after('--model'), 'sonnet');
	assert.equal(after('--effort'), 'medium');
	assert.equal(valueAfter(argsFor({ model: 'opus' }), '--model'), 'opus');
	// Nothing of the comparison's limits is lost.
	assert.equal(after('--tools'), 'Read');
	assert.equal(after('--setting-sources'), 'user');
	for (const rule of denyRules(['/tmp/data'])) assert.ok(denyOf(args).includes(rule), rule);
});
