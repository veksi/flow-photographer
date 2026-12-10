import type { Browser } from 'playwright-core';
import { connectBrowser } from '../browser.ts';
import { firstLine } from '../probe.ts';
import { serveMcp } from './mcp.ts';
import { readRunSettings } from './run-dir.ts';
import { createToolSession, toolDefinitions } from './tools.ts';
import type { ToolSession } from './tools.ts';

/**
 * The tool server `claude` starts with plain `node`, so it imports nothing from `electron`. Its four
 * settings come in through env (set from the MCP config file, never from the command line): the
 * browser's endpoint, the run folder, the test address and the session file ("" when the flow needs
 * no login). Nothing but protocol lines goes to stdout; a failure is one line on stderr that never
 * holds an env value.
 */

export const toolServerEnv = {
	endpoint: 'FLOW_CAPTURE_ENDPOINT',
	runDir: 'FLOW_CAPTURE_RUN_DIR',
	base: 'FLOW_CAPTURE_BASE',
	session: 'FLOW_CAPTURE_SESSION',
} as const;

/** What a test puts in place of the app's own parts. */
export interface ToolServerOverrides {
	/** Starts the browser the designer works in; default: a visible Chromium. */
	launchVisible?: () => Promise<Browser>;
}

/** Connects to the run's browser and returns the tools; closing them also disconnects. */
export async function startToolServer(
	env: NodeJS.ProcessEnv,
	overrides: ToolServerOverrides = {}
): Promise<ToolSession> {
	const required = (name: string) => {
		const value = env[name];

		if (!value) throw new Error(`${name} is not set.`);

		return value;
	};
	const endpoint = required(toolServerEnv.endpoint);
	const runDir = required(toolServerEnv.runDir);
	const base = required(toolServerEnv.base);
	const sessionPath = env[toolServerEnv.session] || null;
	const settings = await readRunSettings(runDir);
	const browser = await connectBrowser(endpoint);
	let tools: ToolSession;

	try {
		tools = createToolSession({
			browser,
			endpoint,
			base,
			runDir,
			sessionPath,
			settings,
			...(overrides.launchVisible ? { launchVisible: overrides.launchVisible } : {}),
		});
	} catch (error) {
		await browser.close().catch(() => undefined);
		throw error;
	}

	return {
		call: (name, args) => tools.call(name, args),
		async close() {
			try {
				await tools.close();
			} finally {
				await browser.close().catch(() => undefined);
			}
		},
	};
}

/** A message with every env value of the server taken out, whatever library it came from. */
function withoutValues(message: string, env: NodeJS.ProcessEnv): string {
	return Object.values(toolServerEnv).reduce((text, name) => {
		const value = env[name];

		return value ? text.split(value).join('[hidden]') : text;
	}, message);
}

if (import.meta.main) {
	try {
		const tools = await startToolServer(process.env);
		let closed: Promise<void> | null = null;
		const closeOnce = () => (closed ??= tools.close());

		await serveMcp(process.stdin, process.stdout, {
			list: toolDefinitions,
			call: (name, args) => tools.call(name, args),
			// `claude` is gone or has closed the pipe: the browser closes now, not when the call in flight ends.
			onEnd: () => void closeOnce().catch(() => undefined),
		});
		await closeOnce();
	} catch (error) {
		process.stderr.write(`The capture tools could not start: ${withoutValues(firstLine(error), process.env)}\n`);
		process.exitCode = 1;
	}
}
