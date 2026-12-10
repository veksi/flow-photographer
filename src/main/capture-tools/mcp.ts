import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { ToolDefinition, ToolResult } from './tools.ts';

/**
 * Just enough of the Model Context Protocol for Claude to use the tools: newline-delimited JSON-RPC
 * 2.0 over stdio, with `initialize`, `notifications/initialized`, `ping`, `tools/list` and
 * `tools/call`. Hand-written, so no dependency is added for about a hundred lines.
 */

export interface McpTools {
	list: ToolDefinition[];
	call(name: string, args: Record<string, unknown>): Promise<ToolResult>;
	/** Called as soon as the input ends, without waiting for the calls still running. */
	onEnd?(): void;
}

const parseError = -32700;
const invalidRequest = -32600;
const methodNotFound = -32601;
const invalidParams = -32602;

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** What Claude is told when a tool breaks in a way it did not plan for: an error can name the run folder or a session file. */
const unexpectedFailure = 'The tool failed. Try another way.';
const maxNameLength = 60;

type Id = string | number | null;

const failure = (id: Id, code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });

/**
 * Answers every request from `input` on `output`, one at a time in the order they arrived (the tools
 * share one page). Resolves when `input` ends and the last answer is written. A notification (no
 * `id`) gets no answer. Only protocol lines are ever written to `output`.
 */
export async function serveMcp(input: Readable, output: Writable, tools: McpTools): Promise<void> {
	const send = (message: object) => {
		output.write(`${JSON.stringify(message)}\n`);
	};

	async function callTool(params: Record<string, unknown>): Promise<ToolResult> {
		const name = params['name'];
		const args = params['arguments'] ?? {};

		if (typeof name !== 'string' || !isObject(args)) throw new RangeError('A tool call needs a name and arguments.');

		if (!tools.list.some((tool) => tool.name === name)) {
			const shown = name.length > maxNameLength ? `${name.slice(0, maxNameLength)}…` : name;

			return { text: `Unknown tool: ${shown}.`, isError: true };
		}

		try {
			return await tools.call(name, args);
		} catch {
			return { text: unexpectedFailure, isError: true };
		}
	}

	async function answer(line: string): Promise<void> {
		let message: unknown;

		try {
			message = JSON.parse(line);
		} catch {
			send(failure(null, parseError, 'Parse error.'));

			return;
		}

		if (!isObject(message) || typeof message['method'] !== 'string') {
			send(failure(null, invalidRequest, 'Invalid request.'));

			return;
		}

		const { method } = message;
		const id = message['id'];

		if (id === undefined) return;

		if (typeof id !== 'string' && typeof id !== 'number' && id !== null) {
			send(failure(null, invalidRequest, 'Invalid request.'));

			return;
		}

		const params = isObject(message['params']) ? message['params'] : {};
		const reply = (result: object) => send({ jsonrpc: '2.0', id, result });

		switch (method) {
			case 'initialize':
				reply({
					protocolVersion: typeof params['protocolVersion'] === 'string' ? params['protocolVersion'] : '2025-06-18',
					serverInfo: { name: 'flow-capture', version: '1.0.0' },
					capabilities: { tools: {} },
				});
				break;
			case 'ping':
				reply({});
				break;
			case 'tools/list':
				reply({ tools: tools.list.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
				break;
			case 'tools/call':
				try {
					const { text, isError } = await callTool(params);

					reply({ content: [{ type: 'text', text }], isError });
				} catch {
					send(failure(id, invalidParams, 'A tool call needs a name and arguments.'));
				}

				break;
			default:
				send(failure(id, methodNotFound, `Unknown method: ${method}.`));
		}
	}

	let queue: Promise<void> = Promise.resolve();
	const lines = createInterface({ input, crlfDelay: Infinity });

	lines.on('line', (line) => {
		if (line.trim() === '') return;

		queue = queue.then(() => answer(line));
	});

	await new Promise<void>((done) =>
		lines.once('close', () => {
			tools.onEnd?.();
			done();
		})
	);
	await queue;
}
