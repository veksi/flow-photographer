import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from './run.ts';
import type { RunResult } from './run.ts';
import { createQueue, readStored, writeAtomic } from './storage.ts';

/**
 * Which tools of the designer's Figma connector a comparison may call, found without using any Claude tokens.
 * `claude mcp list` names the servers Claude Code knows (it does not always show claude.ai connectors), a run's
 * `permission_denials` name the tools it was refused, and one conventional prefix is always tried. Only the
 * `figmaCompareTools` of a server whose name contains `figma` are ever allowed.
 */

/**
 * The connector's tools a comparison calls: `create_session` opens the file first, as Figma asks even for reading,
 * and changes no design; the other two read the frame.
 */
export const figmaCompareTools = ['create_session', 'get_screenshot', 'get_metadata'] as const;

/**
 * Every other tool of the claude.ai Figma connector. A comparison denies them all, so a Figma server the designer
 * allows whole keeps only `figmaCompareTools`. A tool Figma adds later is not on this list and stays a leftover risk.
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
	| { state: 'not-connected'; server: string }
	| { state: 'missing' }
	| { state: 'unknown' };

export interface FigmaTools {
	/** Runs `claude mcp list`. `missing` only means the list shows no Figma server, not that there is none. */
	check(): Promise<FigmaCheck>;
	/** The tool names to allow: the `figmaCompareTools` of every Figma server listed or learned, and of the fallback. */
	allowed(): Promise<string[]>;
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

const prefixPattern = /^mcp__[A-Za-z0-9_-]+__$/;
const statusPattern = / - \S*\s*(Connected|Needs authentication|Failed to connect)\s*$/;
const statuses: Record<string, McpServerLine['status']> = {
	Connected: 'connected',
	'Needs authentication': 'needs-auth',
	'Failed to connect': 'failed',
};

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
 * `claude mcp list` runs in an empty temporary folder, so no project's own MCP servers are read or started.
 */
export function createFigmaTools(options: {
	dataDir: string;
	runList?: () => Promise<RunResult>;
	runCommand?: RunCommand;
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

	const read = () => readStored(file, checkedStored, () => ({ prefixes: [], workedAt: null }));
	const write = (stored: Stored) => writeAtomic(file, JSON.stringify(stored, null, 2) + '\n', 0o600);

	/** The Figma servers `claude mcp list` shows, or null when the list could not be read. */
	async function listedServers(): Promise<McpServerLine[] | null> {
		const result = await runList();

		return result.ok ? parseMcpList(result.stdout).filter((server) => /figma/i.test(server.name)) : null;
	}

	return {
		async check() {
			const servers = await listedServers();

			if (!servers) return { state: 'unknown' };

			const connected = servers.find((server) => server.status === 'connected');

			if (connected) return { state: 'connected', server: connected.name };

			return servers.length ? { state: 'not-connected', server: servers[0].name } : { state: 'missing' };
		},
		async allowed() {
			const [servers, stored] = await Promise.all([listedServers(), read()]);
			const prefixes = new Set([
				fallbackPrefix,
				...stored.prefixes,
				...(servers ?? []).map((server) => toolPrefix(server.name)).filter(isFigmaPrefix),
			]);

			return [...prefixes].flatMap((prefix) => figmaCompareTools.map((tool) => prefix + tool)).sort();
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
