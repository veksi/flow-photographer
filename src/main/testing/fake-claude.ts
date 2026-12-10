import { readFile } from 'node:fs/promises';
import { startToolServer } from '../capture-tools/server.ts';
import type { ToolServerOverrides } from '../capture-tools/server.ts';
import type { ToolResult, ToolSession } from '../capture-tools/tools.ts';
import type { RunClaude } from '../claude.ts';
import { firstLine } from '../probe.ts';
import type { RunResult } from '../run.ts';

/**
 * A stand-in for `claude -p` in tests. It starts the real tool server in this process from the MCP
 * config the arguments point to (a file, as in the app), lets a script play Claude's part through the
 * tools, and answers with the final JSON the way `claude --output-format json` does. Nothing
 * in the app is stubbed: the guardrails, the run folder and the browser are the real ones.
 */

export interface FakeAnswer {
	screens: { id: string; outcome: 'reached' | 'couldnt'; reason?: string }[];
}

export type FakeScript = (
	tools: { call(name: string, args?: Record<string, unknown>): Promise<ToolResult> },
	prompt: string
) => Promise<FakeAnswer>;

const stopped: RunResult = { ok: false, stdout: '', stderr: '', code: null };

/** The env of the `capture` server in the config file that `--mcp-config` names. */
async function serverEnv(args: string[]): Promise<NodeJS.ProcessEnv> {
	const file = args[args.indexOf('--mcp-config') + 1];

	if (args.indexOf('--mcp-config') < 0 || !file) throw new Error('The arguments have no --mcp-config.');

	const config = JSON.parse(await readFile(file, 'utf8')) as { mcpServers?: { capture?: { env?: NodeJS.ProcessEnv } } };
	const env = config.mcpServers?.capture?.env;

	if (!env) throw new Error('The MCP config has no capture server.');

	return env;
}

/** `overrides` go to the tool server, such as a `launchVisible` that gives the designer's browser. */
export function fakeClaude(
	script: FakeScript,
	overrides: ToolServerOverrides = {}
): RunClaude & { calls: { args: string[]; cwd: string }[] } {
	const calls: { args: string[]; cwd: string }[] = [];
	const fake: RunClaude = async (args, { cwd, signal }) => {
		calls.push({ args, cwd });

		if (signal.aborted) return stopped;

		let session: ToolSession;

		try {
			session = await startToolServer(await serverEnv(args), overrides);
		} catch (error) {
			return { ok: false, code: 1, stderr: firstLine(error), stdout: '' };
		}

		// The signal may have fired while the server was starting.
		const aborted = new Promise<'aborted'>((done) => {
			if (signal.aborted) done('aborted');
			else signal.addEventListener('abort', () => done('aborted'), { once: true });
		});

		try {
			const prompt = args[1] ?? '';
			const outcome = await Promise.race([
				script({ call: (name, toolArgs = {}) => session.call(name, toolArgs) }, prompt).then((answer) => ({ answer })),
				aborted,
			]);

			if (outcome === 'aborted') return stopped;

			return { ok: true, code: 0, stderr: '', stdout: JSON.stringify({ structured_output: outcome.answer }) };
		} catch (error) {
			return signal.aborted ? stopped : { ok: false, code: 1, stderr: firstLine(error), stdout: '' };
		} finally {
			// A call in flight finishes first, so a screenshot being taken when Cancel came is kept.
			await session.close();
		}
	};

	return Object.assign(fake, { calls });
}
