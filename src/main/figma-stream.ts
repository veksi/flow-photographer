import { isRecord } from '../shared/is-record.ts';

/**
 * Reads Claude's tool calls and their results from one line of its streamed output (`--output-format stream-json`).
 * A line of a session transcript has the same `message.content` shape, so it reads the same. Imports nothing from
 * Electron: the hook script that checks Figma calls uses it too.
 */

export interface ToolUse {
	id: string;
	name: string;
	input: Record<string, unknown>;
}

export interface ToolResult {
	toolUseId: string;
	/** The result's text blocks joined by a newline; a plain string counts as one block. */
	text: string;
	isError: boolean;
}

/** The blocks of the line's `message.content`; none when the line is no JSON or has no such list. */
function contentBlocks(line: string, type: 'assistant' | 'user'): Record<string, unknown>[] {
	let parsed: unknown;

	try {
		parsed = JSON.parse(line);
	} catch {
		return [];
	}

	if (!isRecord(parsed) || parsed.type !== type || !isRecord(parsed.message) || !Array.isArray(parsed.message.content))
		return [];

	return parsed.message.content.filter(isRecord);
}

/** A result's `content`: a string, or a list of blocks of which only the text ones count. */
function resultText(content: unknown): string {
	if (typeof content === 'string') return content;
	if (!Array.isArray(content)) return '';

	return content
		.filter(isRecord)
		.flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : []))
		.join('\n');
}

export function toolUses(line: string): ToolUse[] {
	return contentBlocks(line, 'assistant').flatMap((block) =>
		block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string'
			? [{ id: block.id, name: block.name, input: isRecord(block.input) ? block.input : {} }]
			: []
	);
}

export function toolResults(line: string): ToolResult[] {
	return contentBlocks(line, 'user').flatMap((block) =>
		block.type === 'tool_result' && typeof block.tool_use_id === 'string'
			? [{ toolUseId: block.tool_use_id, text: resultText(block.content), isError: block.is_error === true }]
			: []
	);
}

/** The tool name without its server prefix: `use_figma` for `mcp__claude_ai_Figma__use_figma`. */
export function bareTool(name: string): string {
	const at = name.lastIndexOf('__');

	return at === -1 ? name : name.slice(at + 2);
}
