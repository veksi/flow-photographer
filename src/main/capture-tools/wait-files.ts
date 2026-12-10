import { randomUUID } from 'node:crypto';
import { readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { writeAtomic } from '../storage.ts';

/**
 * The hand-over between a run's tool process and the app, as small files in the run folder. The tool
 * process (started by `claude`) writes the wait and reads the answer; the app's main process reads the
 * wait and writes the answer. So this imports nothing from Playwright or `electron`. A wait holds only
 * what the designer needs to see, never the page's address.
 */

export interface WaitFile {
	/** A new UUID per wait. */
	id: string;
	kind: 'asked' | 'paused';
	/** Claude's line; '' for a pause. */
	reason: string;
	/** The screen being reached, when known. */
	screenId: string | null;
	lastNote: string | null;
	inexact: boolean;
	/** ISO; null for a pause. */
	deadline: string | null;
	/** Why the last Done was refused. */
	error: string | null;
	/** How many Dones this wait refused: a second refusal with the same sentence still changes the file. */
	refused: number;
}

export interface AnswerFile {
	id: string;
	how: 'done' | 'skip' | 'continue';
	note: string;
}

const waitFile = (runDir: string) => path.join(runDir, 'wait.json');
const answerFile = (runDir: string) => path.join(runDir, 'answer.json');
const pauseFile = (runDir: string) => path.join(runDir, 'pause');

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isNullableString = (value: unknown): value is string | null => value === null || typeof value === 'string';

function isWaitFile(value: unknown): value is WaitFile {
	return (
		isObject(value) &&
		typeof value['id'] === 'string' &&
		(value['kind'] === 'asked' || value['kind'] === 'paused') &&
		typeof value['reason'] === 'string' &&
		isNullableString(value['screenId']) &&
		isNullableString(value['lastNote']) &&
		typeof value['inexact'] === 'boolean' &&
		isNullableString(value['deadline']) &&
		isNullableString(value['error']) &&
		typeof value['refused'] === 'number'
	);
}

function isAnswerFile(value: unknown): value is AnswerFile {
	return (
		isObject(value) &&
		typeof value['id'] === 'string' &&
		(value['how'] === 'done' || value['how'] === 'skip' || value['how'] === 'continue') &&
		typeof value['note'] === 'string'
	);
}

export async function writeWait(runDir: string, wait: WaitFile): Promise<void> {
	await writeAtomic(waitFile(runDir), JSON.stringify(wait), 0o600);
}

/** Null: no file, or one that is not a WaitFile. */
export async function readWait(runDir: string): Promise<WaitFile | null> {
	try {
		const value: unknown = JSON.parse(await readFile(waitFile(runDir), 'utf8'));

		return isWaitFile(value) ? value : null;
	} catch {
		return null;
	}
}

export async function clearWait(runDir: string): Promise<void> {
	await rm(waitFile(runDir), { force: true });
}

export async function writeAnswer(runDir: string, answer: AnswerFile): Promise<void> {
	await writeAtomic(answerFile(runDir), JSON.stringify(answer), 0o600);
}

/**
 * Reads and removes the answer. Null when there is none, it is not an AnswerFile, or it is for another
 * wait. The file is claimed by a rename first, so two readers never both get it, and an answer meant
 * for an earlier wait is gone for good once looked at.
 */
export async function takeAnswer(runDir: string, id: string): Promise<AnswerFile | null> {
	const claimed = `${answerFile(runDir)}.${randomUUID()}.taking`;

	try {
		await rename(answerFile(runDir), claimed);
	} catch {
		return null;
	}

	try {
		const value: unknown = JSON.parse(await readFile(claimed, 'utf8'));

		return isAnswerFile(value) && value.id === id ? value : null;
	} catch {
		return null;
	} finally {
		// A file that can't be removed never costs the answer just read.
		await rm(claimed, { force: true }).catch(() => undefined);
	}
}

export async function requestPause(runDir: string): Promise<void> {
	await writeAtomic(pauseFile(runDir), '', 0o600);
}

/** True once per request. */
export async function takePause(runDir: string): Promise<boolean> {
	try {
		await rm(pauseFile(runDir));

		return true;
	} catch {
		return false;
	}
}
