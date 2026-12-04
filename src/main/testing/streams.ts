/**
 * Lines of Claude's streamed output (`--output-format stream-json --verbose`) for tests. Written by
 * hand from the shape the app reads, with made-up numbers: never pasted from a real run, which carries
 * local paths and hook output.
 */

/** 2026-12-03 15:00 UTC, in Unix seconds: when the made-up 5-hour window resets. */
export const fiveHourReset = Date.UTC(2026, 11, 3, 15) / 1000;
/** 2026-12-07 08:00 UTC: when the made-up weekly window resets. */
export const sevenDayReset = Date.UTC(2026, 11, 7, 8) / 1000;

/** A `rate_limit_event` line with exactly this `rate_limit_info`, for the odd shapes. */
export function rawPlanLine(info: unknown): string {
	return JSON.stringify({ type: 'rate_limit_event', rate_limit_info: info });
}

/** A `rate_limit_event` line: how much of the 5-hour (and weekly) window is used, from 0 to 1. */
export function planLine({
	five,
	seven,
	resetsAt = fiveHourReset,
	status = 'allowed',
}: {
	five: number;
	seven?: number;
	/** When the 5-hour window resets, in Unix seconds. */
	resetsAt?: number;
	status?: string;
}): string {
	return rawPlanLine({
		status,
		resetsAt,
		rateLimitType: 'five_hour',
		unifiedWindows: {
			five_hour: { utilization: five, resetsAt, status },
			...(seven === undefined ? {} : { seven_day: { utilization: seven, resetsAt: sevenDayReset, status: 'allowed' } }),
		},
	});
}

/** An `assistant` line: one reply of Claude's, with what it cost in tokens. */
export function assistantLine({
	input,
	output,
	cacheCreate = 0,
	cacheRead = 0,
	id,
}: {
	input: number;
	output: number;
	cacheCreate?: number;
	cacheRead?: number;
	/** The reply's id; one reply can come as several lines with the same id. */
	id?: string;
}): string {
	return JSON.stringify({
		type: 'assistant',
		message: {
			...(id === undefined ? {} : { id }),
			role: 'assistant',
			content: [{ type: 'text', text: 'Looking.' }],
			usage: {
				input_tokens: input,
				output_tokens: output,
				cache_creation_input_tokens: cacheCreate,
				cache_read_input_tokens: cacheRead,
			},
		},
	});
}

/** The `result` line that ends a run: its answer, and the exact usage by model. */
export function resultLine({
	model,
	input,
	output,
	cacheCreate = 0,
	cacheRead = 0,
	costUsd,
	turns,
	structured = {},
}: {
	model: string;
	input: number;
	output: number;
	cacheCreate?: number;
	cacheRead?: number;
	costUsd: number;
	turns: number;
	structured?: object;
}): string {
	return JSON.stringify({
		type: 'result',
		subtype: 'success',
		is_error: false,
		num_turns: turns,
		total_cost_usd: costUsd,
		structured_output: structured,
		usage: {
			input_tokens: input,
			output_tokens: output,
			cache_creation_input_tokens: cacheCreate,
			cache_read_input_tokens: cacheRead,
		},
		modelUsage: {
			[model]: {
				inputTokens: input,
				outputTokens: output,
				cacheCreationInputTokens: cacheCreate,
				cacheReadInputTokens: cacheRead,
				costUSD: costUsd,
			},
		},
	});
}

/** A line the app has no use for: the run's start, or a hook's output. */
export const systemLine = JSON.stringify({ type: 'system', subtype: 'init', tools: ['Read', 'Grep', 'Glob'] });
export const hookLine = JSON.stringify({ type: 'system', subtype: 'hook_response', output: 'done' });

/** An `assistant` line: Claude calls one tool. */
export function toolUseLine({ id, name, input }: { id: string; name: string; input: Record<string, unknown> }): string {
	return JSON.stringify({
		type: 'assistant',
		message: {
			role: 'assistant',
			content: [
				{ type: 'text', text: 'Calling a tool.' },
				{ type: 'tool_use', id, name, input },
			],
		},
	});
}

/**
 * A `user` line: what a tool answered. `content` is a list of text blocks, as the Figma tools answer; `asString` gives
 * the plain string that `create_session`, errors and a hook's refusal come as.
 */
export function toolResultLine({
	toolUseId,
	text,
	isError,
	asString = false,
}: {
	toolUseId: string;
	text: string;
	isError?: boolean;
	asString?: boolean;
}): string {
	return JSON.stringify({
		type: 'user',
		message: {
			role: 'user',
			content: [
				{
					type: 'tool_result',
					tool_use_id: toolUseId,
					content: asString ? text : [{ type: 'text', text }],
					...(isError === undefined ? {} : { is_error: isError }),
				},
			],
		},
	});
}

/** The text of an `upload_assets` result: one made-up address for each node. */
export function uploadsText(entries: { url: string; nodeId: string }[]): string {
	return JSON.stringify({
		uploads: entries.map(({ url, nodeId }) => ({ submitUrl: url, targetNodeId: nodeId })),
		instructions: 'Upload each picture by POSTing it to its address. Each address is used once.',
	});
}

/**
 * The `system`/`init` line that opens a run: the MCP servers and their status, and the tools Claude has. A server is a
 * claude.ai connector (`source: 'claudeai'`) unless it says otherwise; with no `servers` the line has no `mcp_servers`.
 */
export function initLine({
	servers,
	tools,
}: {
	servers?: { name: string; status: string; source?: string }[];
	tools: string[];
}): string {
	return JSON.stringify({
		type: 'system',
		subtype: 'init',
		tools,
		...(servers
			? { mcp_servers: servers.map(({ name, status, source = 'claudeai' }) => ({ name, status, source })) }
			: {}),
	});
}
