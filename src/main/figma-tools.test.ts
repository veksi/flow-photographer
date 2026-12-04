import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { denyRules } from './claude.ts';
import {
	checkArgs,
	connectMessage,
	createFigmaTools,
	fallbackPrefix,
	figmaCompareTools,
	figmaDeniedTools,
	figmaDenyRules,
	figmaInInit,
	figmaPlaceTools,
	parseMcpList,
	prefixesFromDenials,
	toolPrefix,
} from './figma-tools.ts';
import type { RunResult } from './run.ts';
import { hookLine, initLine } from './testing/streams.ts';

const listOf = (...lines: string[]): RunResult => ({ ok: true, stdout: lines.join('\n'), stderr: '', code: 0 });
const failed: RunResult = { ok: false, stdout: '', stderr: '', code: null };
const figmaLine = 'claude.ai Figma: https://mcp.example.com/mcp - ✔ Connected';
const pluginLine = 'plugin:figma:figma: https://mcp.example.com/mcp (HTTP) - ! Needs authentication';
const notesLine = 'notes: node notes.js - ✓ Connected';

const toolsOf = (...prefixes: string[]) =>
	prefixes.flatMap((prefix) => figmaCompareTools.map((tool) => prefix + tool)).sort();
const freshDir = () => mkdtemp(path.join(tmpdir(), 'flow-figma-tools-'));

test('parseMcpList reads names with colons and each status', () => {
	const lines = parseMcpList(
		['Checking MCP server health…', '', figmaLine, pluginLine, 'local-tool: node server.js - ✗ Failed to connect'].join(
			'\n'
		)
	);

	assert.deepEqual(lines, [
		{ name: 'claude.ai Figma', status: 'connected' },
		{ name: 'plugin:figma:figma', status: 'needs-auth' },
		{ name: 'local-tool', status: 'failed' },
	]);
});

test('parseMcpList reads the status by its words, whatever glyph or dash the command holds', () => {
	const lines = parseMcpList(
		[
			'one: run - with - dashes - Connected',
			'two: https://mcp.example.com/mcp - ! Needs authentication',
			'junk line',
		].join('\n')
	);

	assert.deepEqual(lines, [
		{ name: 'one', status: 'connected' },
		{ name: 'two', status: 'needs-auth' },
	]);
});

test('toolPrefix turns a server name into the tool prefix', () => {
	assert.equal(toolPrefix('claude.ai Figma'), 'mcp__claude_ai_Figma__');
	assert.equal(toolPrefix('plugin:figma:figma'), 'mcp__plugin_figma_figma__');
});

test('prefixesFromDenials names the Figma servers whose read tools were denied', () => {
	const stdout = JSON.stringify({
		permission_denials: [
			{ tool_name: 'mcp__team_Figma__get_screenshot' },
			{ tool_name: 'mcp__team_Figma__use_figma' },
			{ tool_name: 'mcp__desk_figma__create_session' },
			{ tool_name: 'Bash' },
			{ tool_name: 'mcp__notes__get_screenshot' },
		],
	});

	assert.deepEqual(prefixesFromDenials(stdout), ['mcp__team_Figma__', 'mcp__desk_figma__']);
	assert.deepEqual(prefixesFromDenials('not json'), []);
});

test('the fallback is the conventional claude.ai prefix', () => {
	assert.equal(fallbackPrefix, 'mcp__claude_ai_Figma__');
	assert.equal(connectMessage, 'Connect Figma to Claude: claude.ai, Settings, Connectors');
});

test('figmaDeniedTools names every other connector tool, and none a comparison calls', () => {
	assert.deepEqual([...figmaCompareTools].sort(), ['create_session', 'get_metadata', 'get_screenshot']);
	for (const tool of ['use_figma', 'create_new_file', 'send_feedback', 'download_assets', 'whoami']) {
		assert.ok((figmaDeniedTools as readonly string[]).includes(tool), tool);
	}
	for (const tool of figmaCompareTools) assert.ok(!(figmaDeniedTools as readonly string[]).includes(tool));
	assert.equal(new Set(figmaDeniedTools).size, figmaDeniedTools.length);
});

test('allowed lists only the read tools of Figma servers, and the fallback', async () => {
	const figma = createFigmaTools({ dataDir: await freshDir(), runList: async () => listOf(pluginLine, notesLine) });

	assert.deepEqual(await figma.allowed(), toolsOf(fallbackPrefix, 'mcp__plugin_figma_figma__'));
});

test('no Figma server and nothing learned still allows the fallback', async () => {
	const figma = createFigmaTools({ dataDir: await freshDir(), runList: async () => listOf(notesLine) });

	assert.deepEqual(await figma.allowed(), toolsOf(fallbackPrefix));
});

test('a failed or slow list still allows the fallback', async () => {
	const figma = createFigmaTools({ dataDir: await freshDir(), runList: async () => failed });

	assert.deepEqual(await figma.allowed(), toolsOf(fallbackPrefix));
});

test('learned prefixes are kept and used', async () => {
	const dataDir = await freshDir();
	const runList = async () => listOf(notesLine);
	const figma = createFigmaTools({ dataDir, runList });

	const offered = toolsOf(fallbackPrefix);

	assert.equal(await figma.learn(['mcp__team_Figma__'], offered), true);
	assert.deepEqual(
		await createFigmaTools({ dataDir, runList }).allowed(),
		toolsOf(fallbackPrefix, 'mcp__team_Figma__')
	);
	assert.equal(await figma.learn(['mcp__team_Figma__'], offered), false);
	assert.equal(await figma.learn(['mcp__notes__', 'Bash', 'mcp__a b__'], offered), false);
	assert.deepEqual(await figma.allowed(), toolsOf(fallbackPrefix, 'mcp__team_Figma__'));
});

test('a prefix the run already had is not new, so nothing is learned or retried', async () => {
	const dataDir = await freshDir();
	const figma = createFigmaTools({ dataDir, runList: async () => listOf(pluginLine) });
	const offered = await figma.allowed();

	assert.deepEqual(offered, toolsOf(fallbackPrefix, 'mcp__plugin_figma_figma__'));
	// The fallback and a listed server were both offered: a denial naming them cannot be fixed by trying again.
	assert.equal(await figma.learn([fallbackPrefix], offered), false);
	assert.equal(await figma.learn(['mcp__plugin_figma_figma__'], offered), false);
	assert.equal(await figma.learn([fallbackPrefix, 'mcp__team_Figma__'], offered), true);
	assert.deepEqual(
		await createFigmaTools({ dataDir, runList: async () => listOf() }).allowed(),
		toolsOf(fallbackPrefix, 'mcp__team_Figma__')
	);
});

test('learn and markWorked in the same moment both stay', async () => {
	const dataDir = await freshDir();
	const figma = createFigmaTools({ dataDir, runList: async () => listOf() });

	await Promise.all([figma.learn(['mcp__team_Figma__'], []), figma.markWorked('2026-11-30T10:00:00.000Z')]);

	const again = createFigmaTools({ dataDir, runList: async () => listOf() });

	assert.equal(await again.workedAt(), '2026-11-30T10:00:00.000Z');
	assert.deepEqual(await again.allowed(), toolsOf(fallbackPrefix, 'mcp__team_Figma__'));
});

test('workedAt is null until a comparison worked', async () => {
	const figma = createFigmaTools({ dataDir: await freshDir(), runList: async () => listOf() });

	assert.equal(await figma.workedAt(), null);
});

const initOf = (...servers: { name: string; status: string; source?: string }[]) =>
	initLine({ servers, tools: ['Read'] });
const claudeaiFigma = (status: string, name = 'claude.ai Figma') => ({ name, status, source: 'claudeai' });

test('figmaInInit gives null for a line that is not an init line', () => {
	assert.equal(figmaInInit(JSON.stringify({ type: 'system', subtype: 'hook_started', hook: 'init' })), null);
	assert.equal(figmaInInit(JSON.stringify({ type: 'result', subtype: 'success', result: 'init' })), null);
	assert.equal(figmaInInit('not JSON, but it says "init"'), null);
	assert.equal(figmaInInit('init'), null);
	assert.equal(figmaInInit('null "init"'), null);
});

test('figmaInInit reads the state of the claude.ai Figma connector', () => {
	assert.deepEqual(figmaInInit(initOf(claudeaiFigma('connected'))), { state: 'connected', server: 'claude.ai Figma' });
	assert.deepEqual(figmaInInit(initOf(claudeaiFigma('pending'))), { state: 'connecting', server: 'claude.ai Figma' });
	assert.deepEqual(figmaInInit(initOf(claudeaiFigma('needs-auth'))), {
		state: 'not-connected',
		server: 'claude.ai Figma',
	});
	assert.deepEqual(figmaInInit(initOf(claudeaiFigma('failed'))), { state: 'not-connected', server: 'claude.ai Figma' });
});

test('figmaInInit does not count a Figma server that is not a claude.ai connector', () => {
	const missing = { state: 'missing' };

	assert.deepEqual(figmaInInit(initOf({ name: 'plugin:figma:figma', status: 'connected', source: 'plugin' })), missing);
	assert.deepEqual(figmaInInit(initOf({ name: 'figma-local', status: 'connected', source: 'local' })), missing);
	assert.deepEqual(figmaInInit(initLine({ tools: ['Read'] })), missing);
	assert.deepEqual(figmaInInit(initOf(claudeaiFigma('connected', 'claude.ai Notes'))), missing);
	assert.deepEqual(figmaInInit(initOf()), missing);
	assert.deepEqual(figmaInInit(JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: 'none' })), missing);
	assert.deepEqual(
		figmaInInit(JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: [null, 7, {}] })),
		missing
	);
});

test('figmaInInit lets a connected Figma connector win, whichever comes first', () => {
	const other = claudeaiFigma('needs-auth', 'claude.ai Figma Dev');
	const mine = claudeaiFigma('connected');

	assert.deepEqual(figmaInInit(initOf(other, mine)), { state: 'connected', server: 'claude.ai Figma' });
	assert.deepEqual(figmaInInit(initOf(mine, other)), { state: 'connected', server: 'claude.ai Figma' });
	assert.deepEqual(figmaInInit(initOf(other, claudeaiFigma('pending'))), {
		state: 'connecting',
		server: 'claude.ai Figma',
	});
});

test('checkArgs runs a local command: no model, no tokens, the designer settings only', () => {
	const args = checkArgs();

	assert.equal(args[args.indexOf('-p') + 1], '/cost');
	assert.equal(args[args.indexOf('--setting-sources') + 1], 'user');
	assert.equal(args[args.indexOf('--tools') + 1], '');
	assert.equal(args[args.indexOf('--output-format') + 1], 'stream-json');
	assert.ok(args.includes('--verbose'));
	assert.ok(args.includes('--no-session-persistence'));
	assert.ok(!args.includes('--strict-mcp-config'));
	assert.ok(!args.includes('--model'));
	assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]), { permissions: { deny: denyRules([]) } });
});

test('check reads the init line, stops the run there, and leaves no folder behind', async () => {
	const seen: { args: string[]; cwd: string; signal: AbortSignal; timeoutMs: number; empty: boolean }[] = [];
	let abortedAtInit: boolean | null = null;
	const figma = createFigmaTools({
		dataDir: await freshDir(),
		runCheck: async (args, { cwd, signal, timeoutMs, onLine }) => {
			const { readdir } = await import('node:fs/promises');

			seen.push({ args, cwd, signal, timeoutMs, empty: (await readdir(cwd)).length === 0 });
			onLine(hookLine);
			assert.equal(signal.aborted, false);
			onLine(initOf(claudeaiFigma('connected')));
			abortedAtInit = signal.aborted;

			return { ok: false, stdout: '', stderr: '', code: null };
		},
	});

	assert.deepEqual(await figma.check(), { state: 'connected', server: 'claude.ai Figma' });
	assert.equal(seen.length, 1);
	assert.deepEqual(seen[0].args, checkArgs());
	assert.equal(seen[0].timeoutMs, 30_000);
	assert.equal(seen[0].empty, true);
	assert.equal(abortedAtInit, true);
	assert.equal(seen[0].signal.aborted, true);
	await assert.rejects(stat(seen[0].cwd));
});

test('check is unknown when the run ends without an init line', async () => {
	for (const result of [
		{ ok: true, stdout: '', stderr: '', code: 0 },
		{ ok: false, stdout: '', stderr: 'not signed in', code: 1 },
		failed,
	] as RunResult[]) {
		const figma = createFigmaTools({
			dataDir: await freshDir(),
			runCheck: async (_args, { onLine }) => {
				onLine(hookLine);

				return result;
			},
		});

		assert.deepEqual(await figma.check(), { state: 'unknown' });
	}
});

test('check never throws, even when the run does', async () => {
	const figma = createFigmaTools({
		dataDir: await freshDir(),
		runCheck: async () => {
			throw new Error('boom');
		},
	});

	assert.deepEqual(await figma.check(), { state: 'unknown' });
});

test('figmaDenyRules: placing allows the three tools and denies get_screenshot and get_metadata', () => {
	const rules = figmaDenyRules({ prefixes: [fallbackPrefix], allowed: figmaPlaceTools, allowRules: [] });

	assert.ok(rules.includes(`${fallbackPrefix}get_screenshot`));
	assert.ok(rules.includes(`${fallbackPrefix}get_metadata`));
	assert.ok(rules.includes(`${fallbackPrefix}generate_image`));
	for (const tool of figmaPlaceTools) assert.ok(!rules.includes(fallbackPrefix + tool), tool);
});

test('figmaDenyRules: a user allow rule for the whole Figma server is denied again tool by tool', () => {
	const rules = figmaDenyRules({
		prefixes: [fallbackPrefix],
		allowed: figmaPlaceTools,
		allowRules: [`${fallbackPrefix}*`, 'mcp__github'],
	});

	assert.ok(rules.includes('mcp__github'));
	assert.ok(rules.includes(`${fallbackPrefix}generate_image`));
	assert.ok(!rules.includes(`${fallbackPrefix}*`));
});

test('figmaDenyRules: a Figma tool allowed by name is denied unless the run allows it', () => {
	const allowRules = [`${fallbackPrefix}get_screenshot`, `${fallbackPrefix}use_figma`, `${fallbackPrefix}brand_new`];
	const placing = figmaDenyRules({ prefixes: [fallbackPrefix], allowed: figmaPlaceTools, allowRules });
	const comparing = figmaDenyRules({ prefixes: [fallbackPrefix], allowed: figmaCompareTools, allowRules });

	assert.ok(placing.includes(`${fallbackPrefix}brand_new`));
	assert.ok(comparing.includes(`${fallbackPrefix}brand_new`));
	assert.ok(comparing.includes(`${fallbackPrefix}use_figma`));
	assert.ok(!placing.includes(`${fallbackPrefix}use_figma`));
});

test('allowed: the place tools under every known prefix', async () => {
	const figma = createFigmaTools({ dataDir: await freshDir(), runList: async () => listOf(pluginLine) });

	assert.deepEqual(await figma.allowed(figmaPlaceTools), [
		`${fallbackPrefix}create_session`,
		`${fallbackPrefix}upload_assets`,
		`${fallbackPrefix}use_figma`,
		'mcp__plugin_figma_figma__create_session',
		'mcp__plugin_figma_figma__upload_assets',
		'mcp__plugin_figma_figma__use_figma',
	]);
});

test('allowed without the list never runs claude mcp list, and offers the fallback and the learned prefixes', async () => {
	let listed = 0;
	const figma = createFigmaTools({
		dataDir: await freshDir(),
		runList: async () => {
			listed += 1;

			return listOf(pluginLine);
		},
	});

	assert.deepEqual(await figma.allowed(figmaPlaceTools, { list: false }), [
		`${fallbackPrefix}create_session`,
		`${fallbackPrefix}upload_assets`,
		`${fallbackPrefix}use_figma`,
	]);

	await figma.learn(['mcp__team_Figma__'], []);

	assert.deepEqual(
		await figma.allowed(figmaPlaceTools, { list: false }),
		[fallbackPrefix, 'mcp__team_Figma__'].flatMap((prefix) => figmaPlaceTools.map((tool) => prefix + tool)).sort()
	);
	assert.equal(listed, 0);
	assert.ok((await figma.allowed(figmaPlaceTools)).includes('mcp__plugin_figma_figma__use_figma'));
	assert.equal(listed, 1);
});
