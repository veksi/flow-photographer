import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { BrowserServer } from 'playwright-core';
import { detectors } from '../../shared/types.ts';
import type { Detector } from '../../shared/types.ts';
import { isBrowserInstalled, launchBrowserServer } from '../browser.ts';
import { startLoginSite } from '../testing/login-site.ts';
import type { LoginSite } from '../testing/login-site.ts';
import { fakeClaude } from '../testing/fake-claude.ts';
import { serveMcp } from './mcp.ts';
import { readRunOutput, writeRunSettings } from './run-dir.ts';
import type { RunSettings } from './run-dir.ts';
import { toolServerEnv } from './server.ts';
import { toolDefinitions } from './tools.ts';
import type { ToolResult } from './tools.ts';

const skip = (await isBrowserInstalled()) ? false : 'Chromium for Playwright is not installed';
const serverFile = fileURLToPath(new URL('./server.ts', import.meta.url));
const allDetectors = Object.fromEntries(detectors.map((detector) => [detector, true])) as Record<Detector, boolean>;

let site: LoginSite;
let browserServer: BrowserServer | undefined;

before(async () => {
	site = await startLoginSite();

	if (!skip) browserServer = await launchBrowserServer();
});

after(async () => {
	await browserServer?.close();
	await site?.close();
});

type Message = Record<string, any>;

/** Sends lines to `serveMcp` with a fake tool list, and returns every line it wrote back. */
async function exchange(
	lines: (object | string)[],
	call: (name: string, args: Record<string, unknown>) => Promise<ToolResult> = async (name) => ({
		text: `Called ${name}.`,
		isError: false,
	})
): Promise<Message[]> {
	const input = new PassThrough();
	const output = new PassThrough();
	const served = serveMcp(input, output, { list: toolDefinitions, call });

	for (const line of lines) input.write(`${typeof line === 'string' ? line : JSON.stringify(line)}\n`);

	input.end();
	await served;
	output.end();

	return String(output.read() ?? '')
		.split('\n')
		.filter((line) => line !== '')
		.map((line) => JSON.parse(line) as Message);
}

const request = (id: number, method: string, params?: object) => ({ jsonrpc: '2.0', id, method, params });
const callTool = (id: number, name: string, args: object = {}) => request(id, 'tools/call', { name, arguments: args });

test("initialize answers with the client's protocol version, server info and tools capability", async () => {
	const [answer] = await exchange([
		request(1, 'initialize', {
			protocolVersion: '2025-06-18',
			capabilities: {},
			clientInfo: { name: 't', version: '1' },
		}),
	]);

	assert.equal(answer?.['id'], 1);
	assert.equal(answer?.['result'].protocolVersion, '2025-06-18');
	assert.equal(answer?.['result'].serverInfo.name, 'flow-capture');
	assert.equal(typeof answer?.['result'].capabilities.tools, 'object');
});

test('notifications get no answer', async () => {
	const answers = await exchange([{ jsonrpc: '2.0', method: 'notifications/initialized' }, request(2, 'ping')]);

	assert.deepEqual(answers, [{ jsonrpc: '2.0', id: 2, result: {} }]);
});

test('tools/list gives the eleven tools with name, description and input schema', async () => {
	const [answer] = await exchange([request(1, 'tools/list')]);
	const tools = answer?.['result'].tools as Message[];

	assert.equal(tools.length, 11);

	for (const tool of tools) {
		assert.equal(typeof tool['name'], 'string');
		assert.equal(typeof tool['description'], 'string');
		assert.equal(typeof tool['inputSchema'], 'object');
	}
});

test('tools/call returns the result, and passes a refusal through as an error', async () => {
	const seen: [string, Record<string, unknown>][] = [];
	const answers = await exchange(
		[callTool(1, 'look'), callTool(2, 'click', { ref: 'e1' }), callTool(3, 'open'), callTool(4, 'x')],
		async (name, args) => {
			seen.push([name, args]);

			return name === 'click' ? { text: 'No.', isError: true } : { text: `Called ${name}.`, isError: false };
		}
	);

	assert.deepEqual(answers[0]?.['result'], { content: [{ type: 'text', text: 'Called look.' }], isError: false });
	assert.deepEqual(answers[1]?.['result'], { content: [{ type: 'text', text: 'No.' }], isError: true });
	assert.deepEqual(answers[2]?.['result'], { content: [{ type: 'text', text: 'Called open.' }], isError: false });
	assert.deepEqual(answers[3]?.['result'], { content: [{ type: 'text', text: 'Unknown tool: x.' }], isError: true });
	assert.deepEqual(seen, [
		['look', {}],
		['click', { ref: 'e1' }],
		['open', {}],
	]);
});

test('a tool that throws gives Claude a fixed sentence, never the error', async () => {
	const [answer] = await exchange([callTool(1, 'look')], async () => {
		throw new Error("ENOENT: no such file or directory, open '/run/folder/secret-run/log.jsonl'\n    at somewhere");
	});

	assert.deepEqual(answer?.['result'], {
		content: [{ type: 'text', text: 'The tool failed. Try another way.' }],
		isError: true,
	});
	assert.ok(!JSON.stringify(answer).includes('secret-run'));
});

test('an unknown tool name is quoted only up to 60 characters', async () => {
	const [answer] = await exchange([callTool(1, 'x'.repeat(500))]);
	const text = answer?.['result'].content[0].text as string;

	assert.equal(answer?.['result'].isError, true);
	assert.ok(text.length < 100, text);
});

test('calls are answered one at a time, in the order they arrived', async () => {
	let running = 0;
	let most = 0;
	const answers = await exchange([callTool(1, 'look'), callTool(2, 'look'), callTool(3, 'look')], async () => {
		running += 1;
		most = Math.max(most, running);
		await new Promise((done) => setTimeout(done, 10));
		running -= 1;

		return { text: 'ok', isError: false };
	});

	assert.equal(most, 1);
	assert.deepEqual(
		answers.map((answer) => answer['id']),
		[1, 2, 3]
	);
});

test('bad input: an unknown method, a line that is not JSON, a call without a name', async () => {
	const answers = await exchange([
		request(1, 'resources/list'),
		'this is not json',
		request(2, 'tools/call', { arguments: {} }),
		request(3, 'ping'),
	]);

	assert.equal(answers[0]?.['error'].code, -32601);
	assert.equal(answers[0]?.['id'], 1);
	assert.equal(answers[1]?.['error'].code, -32700);
	assert.equal(answers[1]?.['id'], null);
	assert.equal(answers[2]?.['error'].code, -32602);
	assert.deepEqual(answers[3], { jsonrpc: '2.0', id: 3, result: {} });
});

function runSettings(): RunSettings {
	return {
		flow: { id: 'offers', name: 'Offers', start: '/offers', usesSession: false },
		screens: [{ id: 'new-offer', name: 'New offer', kind: 'page' }],
		variant: { name: 'default', width: 1440, theme: 'light', language: null },
		masking: { detectors: { ...allDetectors }, selectors: [] },
		allowFormSubmit: false,
		allowedWritePaths: [],
		stepBudget: 40,
		visible: false,
		handWaitMs: 600_000,
		variants: [{ name: 'default', width: 1440, theme: 'light', language: null }],
		recipes: {},
	};
}

/** A run folder with settings, removed when the test ends. */
async function runFolder(t: TestContext): Promise<string> {
	const runDir = await mkdtemp(path.join(tmpdir(), 'mcp-test-'));

	await writeRunSettings(runDir, runSettings());
	t.after(() => rm(runDir, { recursive: true, force: true }));

	return runDir;
}

function toolServerValues(runDir: string, endpoint: string): Record<string, string> {
	return {
		[toolServerEnv.endpoint]: endpoint,
		[toolServerEnv.runDir]: runDir,
		[toolServerEnv.base]: site.url,
		[toolServerEnv.session]: '',
	};
}

/** The server as a child process under plain node, the way `claude` starts it. */
function startServerProcess(env: Record<string, string>) {
	const child = spawn(process.execPath, [serverFile], {
		env: { PATH: process.env['PATH'] ?? '', ...env },
		stdio: ['pipe', 'pipe', 'pipe'],
	});
	let stdout = '';
	let stderr = '';
	const waiting = new Map<number, (message: Message) => void>();
	const lines: string[] = [];

	child.stdout.setEncoding('utf8');
	child.stderr.setEncoding('utf8');
	child.stderr.on('data', (chunk: string) => (stderr += chunk));
	child.stdout.on('data', (chunk: string) => {
		stdout += chunk;

		while (stdout.includes('\n')) {
			const line = stdout.slice(0, stdout.indexOf('\n'));

			stdout = stdout.slice(stdout.indexOf('\n') + 1);

			// A line that is not JSON throws here, which fails the test: stdout is for the protocol only.
			const message = JSON.parse(line) as Message;

			lines.push(line);
			waiting.get(message['id'])?.(message);
		}
	});

	const exited = new Promise<number | null>((done) => child.once('close', done));

	return {
		lines,
		exited,
		stderr: () => stderr,
		ask(message: { id: number; method: string; params?: object }): Promise<Message> {
			return new Promise((done) => {
				waiting.set(message.id, done);
				child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
			});
		},
		end: () => child.stdin.end(),
	};
}

test('the server runs under plain node and takes a screenshot', { skip }, async (t) => {
	assert.ok(browserServer);

	const runDir = await runFolder(t);
	const server = startServerProcess(toolServerValues(runDir, browserServer.wsEndpoint()));

	t.after(() => server.end());

	const initialized = await server.ask({
		id: 1,
		method: 'initialize',
		params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
	});
	const opened = await server.ask({
		id: 2,
		method: 'tools/call',
		params: { name: 'open', arguments: { path: '/offers/new' } },
	});
	const captured = await server.ask({
		id: 3,
		method: 'tools/call',
		params: { name: 'capture', arguments: { screenId: 'new-offer' } },
	});

	assert.equal(initialized['result'].serverInfo.name, 'flow-capture');
	assert.equal(opened['result'].isError, false);
	assert.equal(captured['result'].isError, false, JSON.stringify(captured));

	server.end();

	assert.equal(await server.exited, 0, server.stderr());
	assert.equal(server.stderr(), '');
	assert.equal(server.lines.length, 3);

	const output = await readRunOutput(runDir);

	assert.deepEqual(
		output.captured.map((screen) => screen.screenId),
		['new-offer']
	);
});

test('a server that cannot start says why in one line, without the env values', async (t) => {
	const runDir = await runFolder(t);
	const endpoint = 'ws://127.0.0.1:1/secret-path-of-the-browser';
	const server = startServerProcess(toolServerValues(runDir, endpoint));

	assert.equal(await server.exited, 1);
	assert.deepEqual(server.lines, []);
	assert.equal(server.stderr().trim().split('\n').length, 1);
	assert.match(server.stderr(), /^The capture tools could not start: /);
	assert.ok(!server.stderr().includes('secret-path-of-the-browser'));
	assert.ok(!server.stderr().includes(runDir));
});

test('a server without its settings names the missing one', async () => {
	const server = startServerProcess({});

	assert.equal(await server.exited, 1);
	assert.equal(server.stderr().trim(), `The capture tools could not start: ${toolServerEnv.endpoint} is not set.`);
});

/** The MCP config file, with the shape Task 9's `mcpConfig` gives (a file of mode 0600 in the run folder). */
async function writeConfig(runDir: string, env: Record<string, string>): Promise<string> {
	const file = path.join(runDir, 'mcp.json');

	await writeFile(
		file,
		JSON.stringify({ mcpServers: { capture: { type: 'stdio', command: 'node', args: [serverFile], env } } }),
		{ mode: 0o600 }
	);

	return file;
}

test('fakeClaude drives the server from the MCP config', { skip }, async (t) => {
	assert.ok(browserServer);

	const runDir = await runFolder(t);
	const config = await writeConfig(runDir, toolServerValues(runDir, browserServer.wsEndpoint()));
	const claude = fakeClaude(async (tools, prompt) => {
		assert.equal(prompt, 'Take the screens.');
		assert.equal((await tools.call('open', { path: '/offers/new' })).isError, false);
		assert.equal((await tools.call('capture', { screenId: 'new-offer' })).isError, false);

		return { screens: [{ id: 'new-offer', outcome: 'reached' }] };
	});
	const result = await claude(['-p', 'Take the screens.', '--mcp-config', config], {
		cwd: '/some/repo',
		signal: new AbortController().signal,
	});

	assert.equal((await stat(config)).mode & 0o777, 0o600);
	assert.equal(result.ok, true);
	assert.equal(result.code, 0);
	assert.deepEqual(JSON.parse(result.stdout), {
		structured_output: { screens: [{ id: 'new-offer', outcome: 'reached' }] },
	});
	assert.equal(claude.calls[0]?.cwd, '/some/repo');
	assert.equal((await readRunOutput(runDir)).captured.length, 1);
});

test('fakeClaude stops when aborted and keeps the screenshot already taken', { skip }, async (t) => {
	assert.ok(browserServer);

	const runDir = await runFolder(t);
	const config = await writeConfig(runDir, toolServerValues(runDir, browserServer.wsEndpoint()));
	const abort = new AbortController();
	const claude = fakeClaude(async (tools) => {
		await tools.call('open', { path: '/offers/new' });
		await tools.call('capture', { screenId: 'new-offer' });
		abort.abort();

		return new Promise(() => undefined);
	});
	const result = await claude(['-p', 'Take the screens.', '--mcp-config', config], {
		cwd: runDir,
		signal: abort.signal,
	});

	assert.equal(result.ok, false);
	assert.equal(result.code, null);
	assert.equal((await readRunOutput(runDir)).captured.length, 1);
});

test('fakeClaude answers a signal that is already aborted without starting anything', async () => {
	const claude = fakeClaude(async () => ({ screens: [] }));
	const result = await claude(['-p', 'x', '--mcp-config', '/nowhere.json'], {
		cwd: '/',
		signal: AbortSignal.abort(),
	});

	assert.deepEqual(result, { ok: false, stdout: '', stderr: '', code: null });
});

test('fakeClaude answers a failed start with code 1 instead of rejecting', async () => {
	const claude = fakeClaude(async () => ({ screens: [] }));
	const result = await claude(['-p', 'x', '--mcp-config', '/nowhere/mcp.json'], {
		cwd: '/',
		signal: new AbortController().signal,
	});

	assert.equal(result.ok, false);
	assert.equal(result.code, 1);
});

test('onEnd is called when the input ends, while a call is still running', async () => {
	const input = new PassThrough();
	const output = new PassThrough();
	let release: () => void = () => undefined;
	const running = new Promise<void>((done) => {
		release = done;
	});
	const events: string[] = [];
	const served = serveMcp(input, output, {
		list: toolDefinitions,
		call: async () => {
			events.push('call started');
			await running;
			events.push('call ended');

			return { text: 'Done.', isError: false };
		},
		onEnd: () => void events.push('input ended'),
	});

	input.write(`${JSON.stringify(callTool(1, 'look'))}\n`);
	input.end();

	for (let tries = 0; !events.includes('input ended') && tries < 100; tries++) {
		await new Promise((done) => setTimeout(done, 10));
	}

	assert.deepEqual(events, ['call started', 'input ended']);
	release();
	await served;
	assert.deepEqual(events, ['call started', 'input ended', 'call ended']);
	output.end();
});
