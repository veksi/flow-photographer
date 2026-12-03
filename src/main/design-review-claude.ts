import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { differenceKinds } from '../shared/types.ts';
import type { Area, DesignDifference, DesignReview, DifferenceKind, ModelChoice } from '../shared/types.ts';
import { denyRules, streamArgs } from './claude.ts';
import { linkMessages } from './design-link.ts';
import { connectMessage, figmaCompareTools, figmaDeniedTools } from './figma-tools.ts';
import { effortFor } from './settings.ts';

/**
 * Claude's part of a design comparison: the arguments for `claude -p`, the prompt, and the reading of its
 * answer. Claude may read only the temporary folder that holds the screenshot, and call only the Figma
 * connector's session, screenshot and metadata tools. The prompt holds the file key, node id, the screenshot's file name
 * and its size, and nothing else from the Mac.
 */

export const screenshotName = 'screenshot.png';

export const frameMessage = "Claude couldn't open this frame in Figma";

const maxDifferences = 20;
const maxNote = 300;
const maxSummary = 600;

const problems = ['none', 'figma-unavailable', 'frame-not-found', 'not-a-frame'] as const;

const problemMessages: Record<string, string> = {
	'figma-unavailable': connectMessage,
	'frame-not-found': frameMessage,
	'not-a-frame': linkMessages.notFrame,
};

const size = {
	type: 'object',
	properties: { width: { type: 'number' }, height: { type: 'number' } },
	required: ['width', 'height'],
};

export const reviewSchema: object = {
	type: 'object',
	properties: {
		problem: { enum: [...problems] },
		frame: size,
		summary: { type: 'string' },
		differences: {
			type: 'array',
			maxItems: maxDifferences,
			items: {
				type: 'object',
				properties: {
					area: {
						type: 'object',
						properties: {
							x: { type: 'number' },
							y: { type: 'number' },
							width: { type: 'number' },
							height: { type: 'number' },
						},
						required: ['x', 'y', 'width', 'height'],
					},
					kind: { enum: [...differenceKinds] },
					note: { type: 'string' },
				},
				required: ['area', 'kind', 'note'],
			},
		},
	},
	required: ['problem', 'summary', 'differences'],
};

export function reviewPrompt({
	fileKey,
	nodeId,
	width,
	height,
}: {
	fileKey: string;
	nodeId: string;
	width: number;
	height: number;
}): string {
	const grid = `${width} × ${height}`;

	return `You are helping a designer check a built screen against its design in Figma. Only look: change nothing anywhere.

The built screen is ${screenshotName} in the working folder, ${grid} pixels. Read it with Read.

The design is the Figma frame with node id ${nodeId} in the file with file key ${fileKey}. Call create_session first, with that file key and a short description of the task, and pass the session id it returns to the tools below. Then look at the frame with only these two Figma tools, called with that file key and node id:
- get_screenshot, with enableBase64Response: true. Its default answer is a download link this run can't open.
- get_metadata, when you need the frame's size or its layers.
Don't call any other Figma tool: this run can't use them.

Give the frame's size: original_width × original_height from the get_screenshot answer, or the size from get_metadata.

Compare the screenshot with the frame: layout, spacing, text, colors, and missing or extra elements. Ignore the content of data that is clearly test data, such as names, numbers and dates: compare how it is shown, not what it says.

Mark each difference as a rectangle in the screenshot's pixels: x, y, width and height on its full ${grid} grid, even if the picture you see is scaled down. Give at most ${maxDifferences} differences, most important first, each with a kind (layout, spacing, text, color, missing, extra or other) and one sentence saying what differs. Sum the comparison up in one or two sentences.

Answer problem "none" when you could compare. Otherwise:
- "figma-unavailable" when the Figma tools aren't there, or they ask for a sign-in;
- "frame-not-found" when the frame can't be opened;
- "not-a-frame" when the node is a page or a whole file, not a frame.`;
}

const figmaTool = new RegExp(`^(mcp__[A-Za-z0-9_-]*figma[A-Za-z0-9_-]*__)(${figmaCompareTools.join('|')})$`, 'i');
const folderPattern = /^\/[A-Za-z0-9._/-]+$/;
const mcpRule = /^mcp__(.+?)(?:__(.*))?$/;

/**
 * The allow rules in the designer's own Claude settings, which `--setting-sources user` loads into a comparison.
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
 * What to deny of the MCP tools the designer's settings allow, beyond the Figma tools every comparison denies.
 * `--strict-mcp-config` would drop the claude.ai Figma connector too, so other servers are shut out with deny rules,
 * which beat allow rules. A server is Figma only when its prefix is one of `figmaPrefixes`, the ones the run is
 * offered; any other server is denied whole. Of a Figma server, a tool allowed by name that a comparison doesn't call
 * is denied by name, which also catches one missing from `figmaDeniedTools`.
 * Not covered: allow rules in managed (policy) settings, and user or plugin `PreToolUse` hooks that answer allow.
 */
function mcpDenies(allowRules: string[], figmaPrefixes: Set<string>): string[] {
	return allowRules.flatMap((rule) => {
		const match = mcpRule.exec(rule);

		if (!match) return [];

		const [, server, tool] = match;

		if (!figmaPrefixes.has(`mcp__${server}__`)) return [`mcp__${server}`];
		// A whole Figma server, and the tools a comparison calls: the run's own Figma denies cover the rest.
		if (tool === undefined || tool === '*' || (figmaCompareTools as readonly string[]).includes(tool)) return [];

		return [rule];
	});
}

/**
 * The `claude` arguments for a comparison. `--allowedTools` is split on commas and spaces, so the folder may
 * hold neither, and no `.`, `..` or empty part that would point the read rule somewhere else.
 */
export function reviewArgs({
	prompt,
	folder,
	figmaTools,
	allowRules,
	denyFolders,
	model,
	home = homedir(),
}: {
	prompt: string;
	/** The absolute temporary folder that holds the screenshot, and nothing else. */
	folder: string;
	/** The Figma connector's `figmaCompareTools` to allow; any other name is left out. */
	figmaTools: string[];
	/** The allow rules of the designer's own Claude settings: any MCP tool they let in is denied again. */
	allowRules: string[];
	/** The folders Claude may not read: the app's data folder, the project's app repo and its screenshot folder. */
	denyFolders: string[];
	model: ModelChoice;
	/** The designer's home folder; the default is this Mac's. */
	home?: string;
}): string[] {
	const parts = folder.split('/').slice(1);

	if (!folderPattern.test(folder) || parts.some((part) => part === '' || part === '.' || part === '..')) {
		throw new Error('Not a folder for a review.');
	}

	const tools = figmaTools.filter((tool) => figmaTool.test(tool));
	const prefixes = new Set(tools.map((tool) => figmaTool.exec(tool)![1]));
	// `--setting-sources user` brings in the designer's own allow rules; a deny beats them.
	const figmaDenies = [...prefixes].flatMap((prefix) => figmaDeniedTools.map((tool) => prefix + tool));
	// Nor may they let Claude read the home folder, unless the screenshot is in it: a deny would hide it too.
	// A folder that holds the screenshot's own is left out of the denies: a deny would hide the screenshot too.
	const denied = denyFolders.filter((denyFolder) => {
		const root = denyFolder.replace(/\/+$/, '');

		return folder !== root && !folder.startsWith(`${root}/`);
	});
	const homeDenies = folder === home || folder.startsWith(`${home}/`) ? [] : ['Read(~/**)'];

	return [
		'-p',
		prompt,
		...streamArgs(model, effortFor('review')),
		'--json-schema',
		JSON.stringify(reviewSchema),
		'--tools',
		'Read',
		'--allowedTools',
		[`Read(/${folder}/**)`, ...tools].join(','),
		'--permission-mode',
		'dontAsk',
		'--settings',
		JSON.stringify({
			permissions: {
				deny: [...new Set([...denyRules(denied), ...homeDenies, ...figmaDenies, ...mcpDenies(allowRules, prefixes)])],
			},
		}),
		// Only the designer's own settings, which hold the Figma connector; never a project's hooks.
		'--setting-sources',
		'user',
		'--no-session-persistence',
	];
}

export type ReviewAnswer =
	| { ok: true; review: DesignReview }
	/** `unreadable`: no usable answer, so the caller words the failure from the run itself. */
	| { ok: false; message: string; unreadable: boolean };

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** The area cut to the picture and rounded to whole pixels, or null when nothing of it is left. */
function clampedArea(value: any, picture: { width: number; height: number }): Area | null {
	if (![value?.x, value?.y, value?.width, value?.height].every(isCount)) return null;

	const left = Math.round(Math.max(0, value.x));
	const top = Math.round(Math.max(0, value.y));
	const right = Math.round(Math.min(picture.width, value.x + value.width));
	const bottom = Math.round(Math.min(picture.height, value.y + value.height));

	return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

function readDifference(value: any, picture: { width: number; height: number }): DesignDifference | null {
	const area = clampedArea(value?.area, picture);

	if (!area) return null;

	const kind: DifferenceKind = differenceKinds.includes(value.kind) ? value.kind : 'other';

	return { area, kind, note: text(value.note, maxNote) };
}

export function parseReviewResult(stdout: string, picture: { width: number; height: number }): ReviewAnswer {
	const unreadable = { ok: false, message: "Claude's answer couldn't be read.", unreadable: true } as const;
	// What Claude answered is unchecked until the lines below have looked at it.
	let output: any;

	try {
		output = JSON.parse(stdout);
	} catch {
		return unreadable;
	}
	if (output?.is_error) {
		return {
			ok: false,
			message: `Claude stopped: ${text(output.result, 300) || 'no reason given'}`,
			unreadable: false,
		};
	}

	const answer = output?.structured_output;
	const problem = answer?.problem;

	if (typeof problem === 'string' && Object.hasOwn(problemMessages, problem)) {
		return { ok: false, message: problemMessages[problem], unreadable: false };
	}
	if (problem !== 'none') return unreadable;

	const differences = Array.isArray(answer.differences) ? answer.differences : [];
	const frame = answer.frame;

	return {
		ok: true,
		review: {
			summary: text(answer.summary, maxSummary),
			differences: differences
				.flatMap((difference: unknown) => readDifference(difference, picture) ?? [])
				.slice(0, maxDifferences),
			frame:
				isCount(frame?.width) && isCount(frame?.height) && frame.width > 0 && frame.height > 0
					? { width: frame.width, height: frame.height }
					: null,
		},
	};
}
