import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { explainFailed } from '../shared/run-summary.ts';
import type { ModelChoice, ScreenRef } from '../shared/types.ts';
import { readOnlyArgs } from './claude.ts';
import type { RunClaude } from './claude.ts';
import { effortFor } from './settings.ts';

/**
 * "Explain changes": one headless Claude run looks at the before and after images of the screens a run
 * found changed, and writes one line per screen on what visibly changed.
 *
 * It runs only when the designer asks for it, since it costs them tokens. Claude works in a temporary
 * folder that holds only copies of the images, named by number; the prompt names each screen by its flow
 * and screen names and no folder, and the deny rules keep it out of the folders the caller names.
 */

export { explainFailed };

export const maxExplained = 20;
export const notExplained = 'Not explained (limit of 20 per run).';

const maxLine = 200;
const timeoutMs = 5 * 60_000;

export interface ExplainItem {
	ref: ScreenRef;
	variant: string;
	flowName: string;
	screenName: string;
	changedShare: number | null;
	sizeChanged: boolean;
	/** Reads the before and after images; null when either can't be read. Read only for the screens Claude is asked about. */
	images: () => Promise<Images | null>;
}

interface Images {
	before: Buffer;
	after: Buffer;
}

const schema = {
	type: 'object',
	properties: {
		screens: {
			type: 'array',
			items: {
				type: 'object',
				properties: { n: { type: 'integer' }, line: { type: 'string' } },
				required: ['n', 'line'],
			},
		},
	},
	required: ['screens'],
};

export function explainPrompt(screens: { n: number; flowName: string; screenName: string }[]): string {
	const list = screens.map(({ n, flowName, screenName }) => ({
		n,
		flow: flowName,
		screen: screenName,
		before: `${n}-before.png`,
		after: `${n}-after.png`,
	}));

	return `This folder holds screenshots of a web app's screens, before and after a code change. Each numbered pair is one screen: <n>-before.png is how it looked, <n>-after.png how it looks now. The list below names each screen by its flow and screen name.

For each screen, look at both images with Read, then write one short line on what visibly changed, in the words of the UI, such as "The total moved below the table; a 'Discount' row is new." Ignore pixel noise, such as anti-aliasing or a slightly different shadow. Only read the images in this folder.

Return a line for every number in the list.

Screens (JSON):
${JSON.stringify(list)}`;
}

/** The `claude` arguments for an explain run: read-only, answering in JSON that fits the schema. */
export function explainArgs(prompt: string, denyFolders: string[], model: ModelChoice): string[] {
	return readOnlyArgs({ prompt, schema, denyFolders, model, effort: effortFor('explain') });
}

/** Claude's line for each screen number from 1 to `count`, on one line and cut to 200 characters; null when unreadable. */
export function parseExplainResult(stdout: string, count: number): Map<number, string> | null {
	// What Claude answered is unchecked until the loop below has looked at it.
	let output: any;

	try {
		output = JSON.parse(stdout);
	} catch {
		return null;
	}

	const screens = output?.is_error ? null : output?.structured_output?.screens;

	if (!Array.isArray(screens)) return null;

	const lines = new Map<number, string>();

	for (const screen of screens) {
		const n = screen?.n;
		const line = typeof screen?.line === 'string' ? screen.line.replace(/\s+/g, ' ').trim().slice(0, maxLine) : '';

		if (Number.isInteger(n) && n >= 1 && n <= count && line && !lines.has(n)) lines.set(n, line);
	}

	return lines;
}

/** A size change or an unknown share counts as most changed. */
const weight = ({ changedShare, sizeChanged }: ExplainItem) =>
	sizeChanged || changedShare === null ? Infinity : changedShare;

/**
 * Asks Claude about the 20 most changed items whose images can be read; an item whose images can't be read is left
 * out, and the rest get `notExplained`. Images are read only for the items asked about. On success, `lines` holds
 * Claude's line for each item it answered for, and `notExplained` for the rest; it is empty only when nothing could be
 * asked about. On failure (including an answer with no usable line), no lines.
 */
export async function explainChanges({
	items,
	denyFolders,
	model,
	runClaude,
	signal,
	tmpRoot = tmpdir(),
}: {
	items: ExplainItem[];
	denyFolders: string[];
	model: ModelChoice;
	runClaude: RunClaude;
	signal: AbortSignal;
	tmpRoot?: string;
}): Promise<
	{ ok: true; lines: { ref: ScreenRef; variant: string; explanation: string }[] } | { ok: false; message: string }
> {
	// Two items that both count as most changed keep their order (`Infinity - Infinity` is not a number).
	const ranked = [...items].sort((a, b) => (weight(a) === weight(b) ? 0 : weight(b) > weight(a) ? 1 : -1));
	const asked: (ExplainItem & Images)[] = [];
	let next = 0;

	for (; next < ranked.length && asked.length < maxExplained; next++) {
		const item = ranked[next] as ExplainItem;
		const images = await item.images().catch(() => null);

		if (images) asked.push({ ...item, ...images });
	}

	const notAsked = ranked.slice(next).map(({ ref, variant }) => ({ ref, variant, explanation: notExplained }));

	if (!asked.length) return { ok: true, lines: [] };

	async function ask(): Promise<Map<number, string> | null> {
		const folder = await mkdtemp(path.join(tmpRoot, 'flow-explain-'));

		try {
			for (const [index, item] of asked.entries()) {
				await writeFile(path.join(folder, `${index + 1}-before.png`), item.before);
				await writeFile(path.join(folder, `${index + 1}-after.png`), item.after);
			}

			const prompt = explainPrompt(
				asked.map(({ flowName, screenName }, index) => ({ n: index + 1, flowName, screenName }))
			);
			const result = await runClaude(explainArgs(prompt, denyFolders, model), { cwd: folder, signal, timeoutMs });

			return result.ok ? parseExplainResult(result.stdout, asked.length) : null;
		} finally {
			await rm(folder, { recursive: true, force: true });
		}
	}

	const answer = await ask().catch(() => null);

	if (!answer) return { ok: false, message: explainFailed };

	const explained = asked.flatMap(({ ref, variant }, index) => {
		const explanation = answer.get(index + 1);

		return explanation ? [{ ref, variant, explanation }] : [];
	});

	if (!explained.length) return { ok: false, message: explainFailed };

	return { ok: true, lines: [...explained, ...notAsked] };
}
