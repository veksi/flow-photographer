import { fileURLToPath } from 'node:url';
import type { ModelChoice } from '../shared/types.ts';
import { effortFor, streamArgs } from './claude.ts';
import { figmaDenyRules, figmaPlaceTools } from './figma-tools.ts';
import type { ScriptData } from './figma-script.ts';
import { bareTool } from './figma-stream.ts';

/**
 * Claude's part of placing screenshots in Figma: the arguments for `claude -p`, the prompt, and what the hook that
 * holds the run to the app's plan reads. Claude has no built-in tool and may call only the Figma connector's
 * `create_session`, `use_figma` and `upload_assets`; a hook from the app's own folder checks every call. The prompt holds
 * the file key, the batch names and the picture counts, and nothing else.
 */

/** What the hook reads from the run folder: written by main only, before the run starts. */
export interface HookPlan {
	fileKey: string;
	/** Full tool names allowed, by bare name. */
	tools: Record<(typeof figmaPlaceTools)[number], string[]>;
	batches: { name: string; code: string; data: ScriptData }[];
}

export const hookPlanFile = 'plan.json';

/** What the placement fails with. A hook's refusal reaches the stream as `PreToolUse:<tool> hook error: <this>`. */
export const deniedMessage = "Claude tried a Figma call the app didn't plan; nothing more was placed.";

export const hookPath = fileURLToPath(new URL('./figma-hook.ts', import.meta.url));

/** Single-quoted for the shell `claude` runs hooks with. */
export function shellQuote(text: string): string {
	return `'${text.replaceAll("'", `'\\''`)}'`;
}

export function placePrompt({
	fileKey,
	batches,
}: {
	fileKey: string;
	batches: { name: string; count: number }[];
}): string {
	const steps = batches.map(
		({ name, count }) =>
			`- use_figma with fileKey "${fileKey}", sessionId, a short description, and code set to exactly "${name}". Its answer is JSON with a "frames" list. Then upload_assets with fileKey "${fileKey}", sessionId, count ${count}, and nodeIds set to the nodeId of each entry of that "frames" list, in the order given (not the section's id).`
	);

	return `You are placing prepared screenshots into a Figma file. Do exactly these calls, in this order, and nothing else. Never write your own code for use_figma: the app swaps in the real script for each name.

1. create_session with fileKey "${fileKey}" and a short description of the task. Pass the sessionId it returns to every call below.
2. For each batch, one after the other, finishing a batch before the next:
${steps.join('\n')}

Call no other tool. If a call is refused or fails, stop and say so. When every call is done, answer done.`;
}

export function placeArgs({
	prompt,
	runDir,
	tools,
	prefixes,
	allowRules,
	model,
}: {
	prompt: string;
	/** The temporary folder that holds the hook's plan; the hook is told only this path. */
	runDir: string;
	/** Every allowed full tool name. */
	tools: string[];
	prefixes: string[];
	/** The allow rules of the designer's own Claude settings: any MCP tool they let in is denied again. */
	allowRules: string[];
	model: ModelChoice;
}): string[] {
	const command = `node ${shellQuote(hookPath)} ${shellQuote(runDir)}`;
	const hooks = [{ type: 'command', command }];
	const useFigma = tools.filter((tool) => bareTool(tool) === 'use_figma');
	const deny = [...new Set(figmaDenyRules({ prefixes, allowed: figmaPlaceTools, allowRules }))];

	return [
		'-p',
		prompt,
		...streamArgs(model, effortFor('figma')),
		'--tools',
		'',
		'--allowedTools',
		tools.join(','),
		'--permission-mode',
		'dontAsk',
		'--settings',
		JSON.stringify({
			permissions: { deny },
			hooks: {
				// Every call is checked; the result of a script is recorded for the upload that follows it.
				PreToolUse: [{ matcher: '*', hooks }],
				PostToolUse: [{ matcher: useFigma.join('|'), hooks }],
			},
		}),
		// Only the designer's own settings, which hold the Figma connector; never a project's hooks.
		'--setting-sources',
		'user',
		'--no-session-persistence',
	];
}
