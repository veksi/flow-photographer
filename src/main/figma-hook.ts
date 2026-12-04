import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isRecord } from '../shared/is-record.ts';
import { deniedMessage, figmaPlaceTools, hookPlanFile } from './figma-hook-plan.ts';
import type { HookPlan } from './figma-hook-plan.ts';
import { checkedResult } from './figma-script.ts';
import { writeAtomic } from './storage.ts';

/**
 * The hook `figma-hook-entry.ts` runs (`ELECTRON_RUN_AS_NODE=1 <the app's runtime> figma-hook-entry.ts <runDir>`) around every Figma call of a placing run, so Claude keeps to
 * the app's plan. Before a call (PreToolUse) it swaps each batch name in `use_figma`'s `code` for the batch's real script,
 * and allows `upload_assets` only with the frame ids that batch's script returned. After a `use_figma` call
 * (PostToolUse) it writes what the script ran and returned to `<runDir>/returned.json`, which the next `upload_assets`
 * check reads: the run keeps no transcript (`--no-session-persistence`). It reads `plan.json` and `returned.json` from
 * the run folder and nothing else. Its imports are `node:` modules, `figma-hook-plan.ts`, `figma-script.ts` and
 * `storage.ts`: never Electron, `claude.ts`, `run.ts` or `figma-tools.ts`. Every call it allows is answered with
 * `updatedInput` holding only the planned keys, so a parameter the app didn't plan never reaches the connector.
 */

export type HookAnswer =
	| { decision: 'allow'; updatedInput?: Record<string, unknown> }
	| { decision: 'deny'; reason: string };

/** The last `use_figma` call that ran: the script as it ran, and the text it returned. */
export interface Returned {
	code: string;
	text: string;
}

export const returnedFile = 'returned.json';

const deny = (): HookAnswer => ({ decision: 'deny', reason: deniedMessage });

/** A tool's response: a string, or a list of blocks of which the text ones count. Null for anything else. */
function responseText(response: unknown): string | null {
	if (typeof response === 'string') return response;
	if (!Array.isArray(response)) return null;

	return response
		.filter(isRecord)
		.flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : []))
		.join('\n');
}

/** What a PostToolUse input of `use_figma` gives to keep; null when it has no script or no readable response. */
export function recordReturned(input: { tool_input?: unknown; tool_response?: unknown }): Returned | null {
	const code = isRecord(input.tool_input) ? input.tool_input.code : undefined;
	const text = responseText(input.tool_response);

	return typeof code === 'string' && text !== null ? { code, text } : null;
}

function sameIds(asked: unknown, returned: string[]): boolean {
	return Array.isArray(asked) && asked.length === returned.length && asked.every((id, index) => id === returned[index]);
}

/**
 * The planned keys of an input and nothing else. `sessionId` (when `needsSession`) and `fileKey` must be strings and
 * `description` a string when present; null otherwise.
 */
function plannedKeys(input: Record<string, unknown>, needsSession: boolean): Record<string, unknown> | null {
	const { sessionId, fileKey, description } = input;

	if (typeof fileKey !== 'string' || (description !== undefined && typeof description !== 'string')) return null;
	if (needsSession && typeof sessionId !== 'string') return null;

	return {
		...(needsSession ? { sessionId } : {}),
		fileKey,
		...(description === undefined ? {} : { description }),
	};
}

/** One PreToolUse decision. `returned` is what the last `use_figma` call returned, if any ran. */
export function decide(
	plan: HookPlan,
	input: { tool_name: string; tool_input: Record<string, unknown> },
	returned: Returned | null
): HookAnswer {
	const { tool_name: name, tool_input: toolInput } = input;
	// The full name must be one the app allowed: `bareTool` alone would let another server's `use_figma` through.
	const tool = figmaPlaceTools.find((bare) => plan.tools[bare]?.includes(name));

	if (!tool || !isRecord(toolInput) || toolInput.fileKey !== plan.fileKey) return deny();

	// `updatedInput` replaces the whole input: the planned keys only, so an extra parameter is dropped.
	const kept = plannedKeys(toolInput, tool !== 'create_session');

	if (!kept) return deny();

	if (tool === 'create_session') return { decision: 'allow', updatedInput: kept };

	if (tool === 'use_figma') {
		const batch = plan.batches.find((candidate) => candidate.name === toolInput.code);

		return batch ? { decision: 'allow', updatedInput: { ...kept, code: batch.code } } : deny();
	}

	if (!returned) return deny();

	// What ran is the replaced input, the full script; the batch name is accepted too.
	const batch = plan.batches.find((candidate) => candidate.code === returned.code || candidate.name === returned.code);
	let value: unknown;

	try {
		value = JSON.parse(returned.text);
	} catch {
		return deny();
	}

	const result = batch ? checkedResult(batch.data, value) : null;

	if (!result) return deny();

	const ids = result.frames.map((frame) => frame.nodeId);

	// `upload_assets` takes no description.
	const { sessionId, fileKey } = kept;

	return sameIds(toolInput.nodeIds, ids) && toolInput.count === ids.length
		? { decision: 'allow', updatedInput: { sessionId, fileKey, count: ids.length, nodeIds: ids } }
		: deny();
}

const preToolUse = (answer: HookAnswer) =>
	JSON.stringify({
		hookSpecificOutput: {
			hookEventName: 'PreToolUse',
			permissionDecision: answer.decision,
			...(answer.decision === 'deny' ? { permissionDecisionReason: answer.reason } : {}),
			...(answer.decision === 'allow' && answer.updatedInput ? { updatedInput: answer.updatedInput } : {}),
		},
	});

async function readPlan(runDir: string): Promise<HookPlan> {
	const plan: unknown = JSON.parse(await readFile(path.join(runDir, hookPlanFile), 'utf8'));

	if (!isRecord(plan) || typeof plan.fileKey !== 'string' || !isRecord(plan.tools) || !Array.isArray(plan.batches)) {
		throw new Error('The plan is damaged.');
	}

	return plan as unknown as HookPlan;
}

/** What the hook prints for what `claude` sent on stdin. Any error is a deny. */
export async function answerFor(runDir: string, stdin: string): Promise<string> {
	let after = false;

	try {
		const input: unknown = JSON.parse(stdin);

		if (!isRecord(input) || typeof input.tool_name !== 'string') return preToolUse(deny());

		after = input.hook_event_name === 'PostToolUse';

		const plan = await readPlan(runDir);

		if (after) {
			const returned = plan.tools.use_figma?.includes(input.tool_name) ? recordReturned(input) : null;

			if (returned) await writeAtomic(path.join(runDir, returnedFile), JSON.stringify(returned), 0o600);

			return '{}';
		}

		if (input.hook_event_name !== 'PreToolUse' || !isRecord(input.tool_input)) return preToolUse(deny());

		let returned: Returned | null = null;

		try {
			const stored: unknown = JSON.parse(await readFile(path.join(runDir, returnedFile), 'utf8'));

			if (isRecord(stored) && typeof stored.code === 'string' && typeof stored.text === 'string') {
				returned = { code: stored.code, text: stored.text };
			}
		} catch {
			// Nothing recorded yet: an upload is denied.
		}

		return preToolUse(decide(plan, { tool_name: input.tool_name, tool_input: input.tool_input }, returned));
	} catch {
		// After a call there is nothing left to deny.
		return after ? '{}' : preToolUse(deny());
	}
}

async function readStdin(): Promise<string> {
	const chunks: Buffer[] = [];

	for await (const chunk of process.stdin) chunks.push(chunk as Buffer);

	return Buffer.concat(chunks).toString('utf8');
}

/**
 * The hook: reads the call from stdin and prints the answer. Resolves once the answer is written, and rejects when it
 * can't be, so the entry can block the call instead of leaving it unchecked.
 */
export async function main(runDir: string): Promise<void> {
	const answer = await answerFor(runDir, await readStdin());

	await new Promise<void>((resolve, reject) => {
		process.stdout.write(answer + '\n', (error) => (error ? reject(error) : resolve()));
	});
}
