import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
	connectMessage,
	createFigmaTools,
	fallbackPrefix,
	figmaCompareTools,
	figmaDeniedTools,
	figmaDenyRules,
	figmaPlaceTools,
	parseMcpList,
	prefixesFromDenials,
	toolPrefix,
} from './figma-tools.ts';
import type { RunResult } from './run.ts';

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
	assert.deepEqual(await figma.check(), { state: 'unknown' });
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

test('check names the connected server', async () => {
	const dir = await freshDir();
	const checkOf = (...lines: string[]) =>
		createFigmaTools({ dataDir: dir, runList: async () => listOf(...lines) }).check();

	assert.deepEqual(await checkOf(figmaLine, pluginLine), { state: 'connected', server: 'claude.ai Figma' });
	assert.deepEqual(await checkOf(pluginLine), { state: 'not-connected', server: 'plugin:figma:figma' });
	assert.deepEqual(await checkOf(notesLine), { state: 'missing' });
});

test('the list never spends tokens, and runs in an empty folder that is gone afterwards', async () => {
	const calls: { command: string; args: string[]; cwd?: string; timeoutMs?: number; empty: boolean }[] = [];
	const figma = createFigmaTools({
		dataDir: await freshDir(),
		runCommand: async (command, args, options = {}) => {
			const { readdir } = await import('node:fs/promises');

			calls.push({
				command,
				args,
				cwd: options.cwd,
				timeoutMs: options.timeoutMs,
				empty: (await readdir(options.cwd ?? '/nonexistent')).length === 0,
			});

			return listOf(figmaLine);
		},
	});

	assert.deepEqual(await figma.check(), { state: 'connected', server: 'claude.ai Figma' });
	assert.equal(calls.length, 1);
	assert.equal(calls[0].command, 'claude');
	assert.deepEqual(calls[0].args, ['mcp', 'list']);
	assert.equal(calls[0].timeoutMs, 20_000);
	assert.equal(calls[0].empty, true);
	await assert.rejects(stat(calls[0].cwd ?? ''));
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
