import { access, appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { detectors, screenKinds } from '../../shared/types.ts';
import type {
	BlockedWrite,
	EndCheck,
	MaskReport,
	Masking,
	Recipe,
	RecipeStep,
	ScreenKind,
	TriedStep,
	Variant,
} from '../../shared/types.ts';
import { writeAtomic } from '../storage.ts';
import { isRecipe } from './recipe.ts';

/**
 * The folder one Claude run of a flow works in. Main writes `settings.json`; the tool server writes
 * `captures/<index>.png` and `<index>.json` (index = the screen's place in `settings.screens`, so ids
 * never become file names), `log.jsonl`, `blocked.json`, and `expired` after a real expiry. Main
 * reads it all back with `readRunOutput`, also after a run that failed or was cancelled.
 */

export interface RunSettings {
	flow: { id: string; name: string; start: string; usesSession: boolean };
	/** The only ids `capture()` accepts. */
	screens: { id: string; name: string; kind: ScreenKind }[];
	variant: Variant;
	masking: Masking;
	allowFormSubmit: boolean;
	allowedWritePaths: string[];
	/** Actions per screen: 40. */
	stepBudget: number;
	/** Start in a visible browser: the flow has a step the designer does by hand. */
	visible: boolean;
	/** How long a hand-over waits for the designer, in milliseconds. */
	handWaitMs: number;
	/** The widths and themes of this pass, in one language; the first is `variant`. */
	variants: Variant[];
	/** The stored steps of the screens to take, by screen id, for the replay tool. */
	recipes: Record<string, { steps: RecipeStep[]; end: EndCheck }>;
}

export interface CapturedScreen {
	screenId: string;
	index: number;
	at: string;
	recipe: Recipe;
	report: MaskReport;
	/** The other variants taken in the same capture, in the order of `settings.variants`. */
	others: { variant: string; report: MaskReport }[];
}

/** One tool call, and the screen captured last before it (null before the first capture). */
export type LogLine = TriedStep & { afterCapture: string | null };

export interface RunOutput {
	captured: CapturedScreen[];
	log: LogLine[];
	blocked: BlockedWrite[];
	expired: boolean;
}

const settingsFile = (runDir: string) => path.join(runDir, 'settings.json');
const capturedJson = (runDir: string, index: number) => path.join(runDir, 'captures', `${index}.json`);
const logFile = (runDir: string) => path.join(runDir, 'log.jsonl');
const blockedFile = (runDir: string) => path.join(runDir, 'blocked.json');
const expiredFile = (runDir: string) => path.join(runDir, 'expired');

export function capturedPng(runDir: string, index: number): string {
	return path.join(runDir, 'captures', `${index}.png`);
}

/** The picture of the `place`th of a capture's `others`, counting from 1. */
export function capturedOtherPng(runDir: string, index: number, place: number): string {
	return path.join(runDir, 'captures', `${index}.${place}.png`);
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every(isString);
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

function isVariant(value: unknown): value is Variant {
	return (
		isObject(value) &&
		isString(value['name']) &&
		Number.isInteger(value['width']) &&
		(value['theme'] === 'light' || value['theme'] === 'dark') &&
		(value['language'] === null || isString(value['language']))
	);
}

function isMasking(value: unknown): value is Masking {
	return (
		isObject(value) &&
		isObject(value['detectors']) &&
		detectors.every((detector) => typeof (value['detectors'] as Record<string, unknown>)[detector] === 'boolean') &&
		isStrings(value['selectors'])
	);
}

/** The guardrails read these settings, so a wrong type (`"false"` for a boolean) must not pass as another value. */
function isRunSettings(value: unknown): value is RunSettings {
	if (!isObject(value) || !isObject(value['flow'])) return false;

	const flow = value['flow'];

	return (
		isString(flow['id']) &&
		isString(flow['name']) &&
		isString(flow['start']) &&
		typeof flow['usesSession'] === 'boolean' &&
		Array.isArray(value['screens']) &&
		value['screens'].every(
			(screen: unknown) =>
				isObject(screen) &&
				isString(screen['id']) &&
				isString(screen['name']) &&
				screenKinds.includes(screen['kind'] as ScreenKind)
		) &&
		isVariant(value['variant']) &&
		isMasking(value['masking']) &&
		typeof value['allowFormSubmit'] === 'boolean' &&
		isStrings(value['allowedWritePaths']) &&
		Number.isInteger(value['stepBudget']) &&
		(value['stepBudget'] as number) > 0 &&
		typeof value['visible'] === 'boolean' &&
		Number.isInteger(value['handWaitMs']) &&
		(value['handWaitMs'] as number) > 0 &&
		Array.isArray(value['variants']) &&
		value['variants'].length > 0 &&
		value['variants'].every(isVariant) &&
		isObject(value['recipes']) &&
		Object.values(value['recipes']).every(
			(stored) =>
				isObject(stored) &&
				isRecipe({ steps: stored['steps'], end: stored['end'], language: null, savedAt: '', broken: null })
		)
	);
}

export async function writeRunSettings(runDir: string, settings: RunSettings): Promise<void> {
	await mkdir(path.join(runDir, 'captures'), { recursive: true, mode: 0o700 });
	await writeAtomic(settingsFile(runDir), JSON.stringify(settings, null, '\t'), 0o600);
}

export async function readRunSettings(runDir: string): Promise<RunSettings> {
	const settings: unknown = JSON.parse(await readFile(settingsFile(runDir), 'utf8'));

	if (!isRunSettings(settings)) throw new Error('The run settings are not valid.');

	return settings;
}

/** The PNG first, then its record: a record is only there for a screenshot that was written whole. */
export async function writeCapture(
	runDir: string,
	captured: CapturedScreen,
	png: Buffer,
	others: Buffer[] = []
): Promise<void> {
	await writeAtomic(capturedPng(runDir, captured.index), png, 0o600);

	for (const [position, other] of others.entries()) {
		await writeAtomic(capturedOtherPng(runDir, captured.index, position + 1), other, 0o600);
	}

	await writeAtomic(capturedJson(runDir, captured.index), JSON.stringify(captured), 0o600);
}

export async function appendLog(runDir: string, line: LogLine): Promise<void> {
	await appendFile(logFile(runDir), `${JSON.stringify(line)}\n`, { mode: 0o600 });
}

export async function writeBlocked(runDir: string, blocked: BlockedWrite[]): Promise<void> {
	await writeAtomic(blockedFile(runDir), JSON.stringify(blocked), 0o600);
}

export async function markExpired(runDir: string): Promise<void> {
	await writeFile(expiredFile(runDir), '', { mode: 0o600 });
}

/** A file's text, or null when it is not there. */
async function readIfThere(file: string): Promise<string | null> {
	try {
		return await readFile(file, 'utf8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;

		throw error;
	}
}

const parsed = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
};

function isMaskReport(value: unknown): value is MaskReport {
	return (
		isObject(value) &&
		isObject(value['counts']) &&
		Object.values(value['counts']).every(isCount) &&
		isObject(value['selectors']) &&
		Object.values(value['selectors']).every(isCount) &&
		isStrings(value['invalid']) &&
		Array.isArray(value['areas'])
	);
}

function isLogLine(value: unknown): value is LogLine {
	return (
		isObject(value) &&
		isString(value['tool']) &&
		isString(value['detail']) &&
		(value['refused'] === null || isString(value['refused'])) &&
		(value['afterCapture'] === null || isString(value['afterCapture']))
	);
}

function isBlockedWrite(value: unknown): value is BlockedWrite {
	return isObject(value) && isString(value['method']) && isString(value['path']) && isCount(value['count']);
}

/**
 * What the tool server left in a run folder. A capture whose record or PNG is missing or damaged
 * (a run stopped mid-write) is left out; so is a log line that can't be read.
 */
export async function readRunOutput(runDir: string): Promise<RunOutput> {
	const settings = await readRunSettings(runDir);
	const captured: CapturedScreen[] = [];

	for (const [index, screen] of settings.screens.entries()) {
		const record = parsed((await readIfThere(capturedJson(runDir, index))) ?? '');

		if (
			!isObject(record) ||
			record['screenId'] !== screen.id ||
			record['index'] !== index ||
			!isString(record['at']) ||
			!isRecipe(record['recipe']) ||
			!isMaskReport(record['report'])
		) {
			continue;
		}

		const pngThere = await access(capturedPng(runDir, index)).then(
			() => true,
			() => false
		);

		if (!pngThere) continue;

		// A record from before `others` has none; one whose picture is missing is read without it.
		const listed = Array.isArray(record['others']) ? record['others'] : [];
		const others: CapturedScreen['others'] = [];

		// A picture that is missing ends the list there, so each entry kept is the one its place names.
		for (const [position, other] of listed.entries()) {
			if (!isObject(other) || !isString(other['variant']) || !isMaskReport(other['report'])) break;

			const there = await access(capturedOtherPng(runDir, index, position + 1)).then(
				() => true,
				() => false
			);

			if (!there) break;

			others.push({ variant: other['variant'], report: other['report'] });
		}

		captured.push({ ...(record as unknown as CapturedScreen), others });
	}

	const log = ((await readIfThere(logFile(runDir))) ?? '')
		.split('\n')
		.filter((line) => line.trim() !== '')
		.map(parsed)
		.filter(isLogLine);
	const blocked = parsed((await readIfThere(blockedFile(runDir))) ?? '[]');
	const expired = (await readIfThere(expiredFile(runDir))) !== null;

	return {
		captured,
		log,
		blocked: Array.isArray(blocked) ? blocked.filter(isBlockedWrite) : [],
		expired,
	};
}
