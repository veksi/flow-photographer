import { conflictChoices, projectFields } from '../shared/types.ts';
import type { ConflictChoice, FlowEdit, ProjectInput } from '../shared/types.ts';
import { uuidPattern } from './projects.ts';

/**
 * Checks on what the window sends. The window is not trusted: every value it passes over IPC goes
 * through one of these before a handler uses it. No Electron import, so tests can call them.
 */

const inputFields: readonly string[] = ['id', ...projectFields];
const maxFieldLength = 2000;
const maxEditsLength = 200_000;
/** Room for a screen key: three texts of 120 characters, each character escaped by JSON. */
const maxConflictIdLength = 2000;

export function projectId(id: unknown): string {
	if (typeof id !== 'string' || !uuidPattern.test(id)) throw new Error('Not a project id.');

	return id;
}

/**
 * The project form: only known fields, strings or null, of sane length. The store checks what the
 * values mean.
 */
export function projectInput(input: unknown): ProjectInput {
	if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('Not a project.');

	const fields: Record<string, string | null> = {};

	for (const [key, value] of Object.entries(input)) {
		if (!inputFields.includes(key)) throw new Error(`Unknown field: ${key}`);
		if (value !== null && (typeof value !== 'string' || value.length > maxFieldLength)) {
			throw new Error(`Invalid value for ${key}.`);
		}
		fields[key] = value;
	}
	if (fields.id !== undefined && fields.id !== null) projectId(fields.id);

	return {
		...fields,
		id: fields.id ?? undefined,
		name: fields.name ?? '',
		testAddress: fields.testAddress ?? '',
	};
}

/**
 * The flow editor's list: an array of plain objects, of sane size. The store checks the fields.
 */
export function flowEdits(edits: unknown): FlowEdit[] {
	if (!Array.isArray(edits) || edits.some((flow) => typeof flow !== 'object' || flow === null)) {
		throw new Error('Not a list of flows.');
	}
	if (JSON.stringify(edits).length > maxEditsLength) throw new Error('The list of flows is too long.');

	return edits;
}

/** The key of a held-back item (`Conflict.id`): text of sane length. The store looks it up. */
export function conflictId(value: unknown): string {
	if (typeof value !== 'string' || value.length < 1 || value.length > maxConflictIdLength) {
		throw new Error('Not a conflict id.');
	}

	return value;
}

export function conflictChoice(value: unknown): ConflictChoice {
	const choice = conflictChoices.find((known) => known === value);

	if (!choice) throw new Error('Not a choice.');

	return choice;
}
