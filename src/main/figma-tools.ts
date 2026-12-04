import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { denyRules } from './claude.ts';
import { run, runStreaming } from './run.ts';
import type { RunResult } from './run.ts';
import { createQueue, readStored, writeAtomic } from './storage.ts';

/**
 * Whether the designer's Figma connector is connected, and which of its tools a comparison may call, both found
 * without using any Claude tokens. The Settings check reads the `init` line of a zero-token `claude` run, which
 * lists the claude.ai connectors too. The tools a comparison may call come from `claude mcp list` (it does not always
 * show claude.ai connectors), a run's `permission_denials` name the tools it was refused, and one conventional prefix
 * is always tried. Only the `figmaCompareTools` of a server whose name contains `figma` are ever allowed.
 */

/**
 * The connector's tools a comparison calls: `create_session` opens the file first, as Figma asks even for reading,
 * and changes no design; the other two read the frame.
 */
export const figmaCompareTools = ['create_session', 'get_screenshot', 'get_metadata'] as const;

export { figmaPlaceTools } from './figma-hook-plan.ts';

/**
 * Every other tool of the claude.ai Figma connector. A run denies them all but its own, so a Figma server the designer
 * allows whole keeps only what the run calls. A tool Figma adds later is not on this list and stays a leftover risk.
 */
export const figmaDeniedTools = [
	'add_code_connect_map',
	'create_branch',
	'create_generative_plugin',
	'create_new_file',
	'create_shader',
	'download_assets',
	'export_video',
	'generate_diagram',
	'generate_figma_design',
	'generate_image',
	'generate_vector_illustration',
	'get_code_connect_map',
	'get_code_connect_suggestions',
	'get_comments',
	'get_context_for_code_connect',
	'get_design_context',
	'get_figjam',
	'get_figma_skill',
	'get_generative_plugin',
	'get_libraries',
	'get_motion_context',
	'get_shader',
	'get_variable_defs',
	'html_to_figma',
	'list_file_shaders',
	'list_generative_plugins',
	'list_shaders',
	'search_design_system',
	'send_code_connect_mappings',
	'send_code_to_figma',
	'send_feedback',
	'update_generative_plugin',
	'update_shader',
	'upload_assets',
	'use_figma',
	'whoami',
	'weave_build_workflow',
	'weave_cancel_tool_run',
	'weave_find_model',
	'weave_get_model_run_output',
	'weave_get_node_catalog',
	'weave_get_tool_inputs',
	'weave_get_tool_run_output',
	'weave_get_workflow',
	'weave_list_tools',
	'weave_request_report',
	'weave_run_model',
	'weave_run_tool',
	'weave_search_workspace',
	'weave_upload_asset',
] as const;

/** The prefix of the claude.ai Figma connector's tools, tried even when nothing lists it. */
export const fallbackPrefix = 'mcp__claude_ai_Figma__';

export const connectMessage = 'Connect Figma to Claude: claude.ai, Settings, Connectors';

export interface McpServerLine {
	name: string;
	status: 'connected' | 'needs-auth' | 'failed';
}

export type FigmaCheck =
	| { state: 'connected'; server: string }
	| { state: 'connecting'; server: string }
	| { state: 'not-connected'; server: string }
	| { state: 'missing' }
	| { state: 'unknown' };

export interface FigmaTools {
	/**
	 * Reads the `init` line of a zero-token `claude` run (see `checkArgs`) and stops the run there. `missing` means the
	 * line shows no claude.ai Figma connector; `unknown` means no init line came (not installed, not signed in, slow).
	 * Never throws.
	 */
	check(): Promise<FigmaCheck>;
	/**
	 * The tool names to allow: the tools `names` (default `figmaCompareTools`) of every Figma server listed or
	 * learned, and of the fallback. `{ list: false }` skips `claude mcp list` and offers the fallback and the learned
	 * ones only: a placing run learns from its own init line and denials, and must not wait for the list.
	 */
	allowed(names?: readonly string[], options?: { list?: boolean }): Promise<string[]>;
	/**
	 * Keeps the Figma prefixes among `prefixes`. True when one was new: neither learned before nor among the tool
	 * names `offered` (what `allowed()` gave the run), so another run would have different tools.
	 */
	learn(prefixes: string[], offered: string[]): Promise<boolean>;
	markWorked(at: string): Promise<void>;
	workedAt(): Promise<string | null>;
}

type RunCommand = (
	command: string,
	args: string[],
	options?: { cwd?: string; timeoutMs?: number }
) => Promise<RunResult>;

interface CheckRunOptions {
	cwd: string;
	signal: AbortSignal;
	timeoutMs: number;
	onLine: (line: string) => void;
}

type RunCheck = (args: string[], options: CheckRunOptions) => Promise<RunResult>;

/** How long the check waits for the init line: the connectors start first, which takes about 8 seconds. */
const checkTimeoutMs = 30_000;

const prefixPattern = /^mcp__[A-Za-z0-9_-]+__$/;
const statusPattern = / - \S*\s*(Connected|Needs authentication|Failed to connect)\s*$/;
const statuses: Record<string, McpServerLine['status']> = {
	Connected: 'connected',
	'Needs authentication': 'needs-auth',
	'Failed to connect': 'failed',
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The `claude` arguments of the Settings check: a run of `/cost`, a local command that makes no model call and spends
 * no tokens, only to get Claude Code to print its `init` line with the connectors' status. The run is stopped at that
 * line: its `result` line holds the designer's account usage, which must never be kept. No `--strict-mcp-config`: it
 * would drop the claude.ai connector. `--setting-sources user` keeps a repo's own settings and hooks out.
 */
export function checkArgs(): string[] {
	return [
		'-p',
		'/cost',
		'--output-format',
		'stream-json',
		'--verbose',
		'--tools',
		'',
		'--permission-mode',
		'dontAsk',
		'--settings',
		JSON.stringify({ permissions: { deny: denyRules([]) } }),
		'--setting-sources',
		'user',
		'--no-session-persistence',
	];
}

/**
 * What a run's `system`/`init` line says about Figma, or null when the line is not that line. Only the claude.ai
 * connectors (`source: 'claudeai'`) whose name contains `figma` count: a plugin's Figma server or a local one is not
 * the connector the app places with. A connected one wins over one that needs signing in.
 */
export function figmaInInit(line: string): FigmaCheck | null {
	if (!line.includes('"init"')) return null;

	let parsed: unknown;

	try {
		parsed = JSON.parse(line);
	} catch {
		return null;
	}

	if (!isRecord(parsed) || parsed.type !== 'system' || parsed.subtype !== 'init') return null;

	const servers = Array.isArray(parsed.mcp_servers) ? parsed.mcp_servers : [];
	const ours = servers.flatMap((server: unknown) =>
		isRecord(server) && server.source === 'claudeai' && typeof server.name === 'string' && /figma/i.test(server.name)
			? [{ name: server.name, status: server.status }]
			: []
	);
	const connected = ours.find(({ status }) => status === 'connected');
	const pending = ours.find(({ status }) => status === 'pending');

	if (connected) return { state: 'connected', server: connected.name };
	if (pending) return { state: 'connecting', server: pending.name };

	return ours.length ? { state: 'not-connected', server: ours[0].name } : { state: 'missing' };
}

const isFigmaPrefix = (prefix: string) => prefixPattern.test(prefix) && /figma/i.test(prefix);

/** The servers `claude mcp list` printed. Lines that are not a server line (the heading, blanks) are skipped. */
export function parseMcpList(stdout: string): McpServerLine[] {
	return stdout.split('\n').flatMap((line) => {
		const status = statusPattern.exec(line);
		const split = line.indexOf(': ');

		if (!status || split < 1) return [];

		return [{ name: line.slice(0, split), status: statuses[status[1]] }];
	});
}

/** The prefix of a server's tools: `claude.ai Figma` gives `mcp__claude_ai_Figma__`. */
export const toolPrefix = (serverName: string) => `mcp__${serverName.replace(/[^A-Za-z0-9_-]/g, '_')}__`;

/** The Figma prefixes whose `figmaCompareTools` a run's `permission_denials` names. Not JSON gives none. */
export function prefixesFromDenials(stdout: string): string[] {
	let denials: unknown;

	try {
		denials = (JSON.parse(stdout) as { permission_denials?: unknown } | null)?.permission_denials;
	} catch {
		return [];
	}
	if (!Array.isArray(denials)) return [];

	const prefixes = denials.flatMap((denial: unknown) => {
		const name = (denial as { tool_name?: unknown } | null)?.tool_name;
		const match =
			typeof name === 'string' ? new RegExp(`^(mcp__.+__)(${figmaCompareTools.join('|')})$`).exec(name) : null;

		return match && isFigmaPrefix(match[1]) ? [match[1]] : [];
	});

	return [...new Set(prefixes)];
}

const mcpRule = /^mcp__(.+?)(?:__(.*))?$/;

/**
 * The allow rules in the designer's own Claude settings, which `--setting-sources user` loads into a headless run.
 * A file that is missing or can't be read gives none: Claude can't load it either.
 */
export async function userAllowRules(
	configDir = process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude')
): Promise<string[]> {
	try {
		const allow = JSON.parse(await readFile(path.join(configDir, 'settings.json'), 'utf8'))?.permissions?.allow;

		return Array.isArray(allow) ? allow.filter((rule): rule is string => typeof rule === 'string') : [];
	} catch {
		return [];
	}
}

/**
 * The deny rules for a run that may call only the Figma tools `allowed` (names without a prefix) of the servers
 * under `prefixes`: every other tool of the connector, and what to deny of the MCP tools the designer's settings
 * (`allowRules`) allow. `--strict-mcp-config` would drop the claude.ai Figma connector too, so other servers are shut
 * out with deny rules, which beat allow rules. A server is Figma only when its prefix is one of `prefixes`, the ones
 * the run is offered; any other server is denied whole. Of a Figma server, a tool allowed by name that the run
 * doesn't call is denied by name, which also catches one missing from `figmaDeniedTools`.
 * Not covered: allow rules in managed (policy) settings, and user or plugin `PreToolUse` hooks that answer allow.
 */
export function figmaDenyRules({
	prefixes,
	allowed,
	allowRules,
}: {
	prefixes: string[];
	allowed: readonly string[];
	allowRules: string[];
}): string[] {
	const figmaPrefixes = new Set(prefixes);
	const denied = [...figmaDeniedTools, ...figmaCompareTools].filter((tool) => !allowed.includes(tool));
	const fromSettings = allowRules.flatMap((rule) => {
		const match = mcpRule.exec(rule);

		if (!match) return [];

		const [, server, tool] = match;

		if (!figmaPrefixes.has(`mcp__${server}__`)) return [`mcp__${server}`];
		// A whole Figma server, and the tools the run calls: the denies above cover the rest.
		if (tool === undefined || tool === '*' || allowed.includes(tool)) return [];

		return [rule];
	});

	return [...figmaPrefixes].flatMap((prefix) => denied.map((tool) => prefix + tool)).concat(fromSettings);
}

interface Stored {
	prefixes: string[];
	workedAt: string | null;
}

function checkedStored(value: unknown): Stored | null {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;

	const { prefixes, workedAt } = value as Record<string, unknown>;

	if (!Array.isArray(prefixes) || !(workedAt === null || typeof workedAt === 'string')) return null;

	return {
		prefixes: prefixes.filter((prefix): prefix is string => typeof prefix === 'string' && isFigmaPrefix(prefix)),
		workedAt,
	};
}

/**
 * `<dataDir>/figma-tools.json` keeps the prefixes learned from denials and when a comparison last worked.
 * `claude mcp list` and the check run in an empty temporary folder, so no project's own MCP servers are read or started.
 */
export function createFigmaTools(options: {
	dataDir: string;
	runList?: () => Promise<RunResult>;
	runCommand?: RunCommand;
	/** Runs `claude` for the check; the default streams its output line by line and keeps no line. */
	runCheck?: RunCheck;
}): FigmaTools {
	const file = path.join(options.dataDir, 'figma-tools.json');
	const queue = createQueue();
	const runCommand = options.runCommand ?? run;
	const runList =
		options.runList ??
		(async () => {
			const folder = await mkdtemp(path.join(tmpdir(), 'flow-mcp-list-'));

			try {
				return await runCommand('claude', ['mcp', 'list'], { cwd: folder, timeoutMs: 20_000 });
			} finally {
				await rm(folder, { recursive: true, force: true });
			}
		});

	// `keep` keeps no line: the run's `result` line holds the designer's account usage.
	const runCheck: RunCheck =
		options.runCheck ?? ((args, runOptions) => runStreaming('claude', args, { ...runOptions, keep: () => false }));

	const read = () => readStored(file, checkedStored, () => ({ prefixes: [], workedAt: null }));
	const write = (stored: Stored) => writeAtomic(file, JSON.stringify(stored, null, 2) + '\n', 0o600);

	/** The Figma servers `claude mcp list` shows, or null when the list could not be read. */
	async function listedServers(): Promise<McpServerLine[] | null> {
		const result = await runList();

		return result.ok ? parseMcpList(result.stdout).filter((server) => /figma/i.test(server.name)) : null;
	}

	return {
		async check() {
			const controller = new AbortController();
			let answer: FigmaCheck | null = null;
			let folder: string | null = null;

			try {
				folder = await mkdtemp(path.join(tmpdir(), 'flow-figma-check-'));
				await runCheck(checkArgs(), {
					cwd: folder,
					signal: controller.signal,
					timeoutMs: checkTimeoutMs,
					onLine: (line) => {
						if (answer) return;

						answer = figmaInInit(line);

						// The init line is all that is needed; the rest of the run would only print the usage.
						if (answer) controller.abort();
					},
				});
			} catch {
				// Never throws: an answer already read still stands, otherwise it is unknown.
			} finally {
				if (folder) await rm(folder, { recursive: true, force: true });
			}

			return answer ?? { state: 'unknown' };
		},
		async allowed(names = figmaCompareTools, { list = true } = {}) {
			const [servers, stored] = await Promise.all([list ? listedServers() : null, read()]);
			const prefixes = new Set([
				fallbackPrefix,
				...stored.prefixes,
				...(servers ?? []).map((server) => toolPrefix(server.name)).filter(isFigmaPrefix),
			]);

			return [...prefixes].flatMap((prefix) => names.map((tool) => prefix + tool)).sort();
		},
		learn: (prefixes, offered) =>
			queue(async () => {
				const stored = await read();
				const fresh = [...new Set(prefixes.filter(isFigmaPrefix))].filter(
					(prefix) => !stored.prefixes.includes(prefix) && !offered.some((name) => name.startsWith(prefix))
				);

				if (!fresh.length) return false;

				await write({ ...stored, prefixes: [...stored.prefixes, ...fresh].sort() });

				return true;
			}),
		markWorked: (at) => queue(async () => write({ ...(await read()), workedAt: at })),
		workedAt: async () => (await read()).workedAt,
	};
}
