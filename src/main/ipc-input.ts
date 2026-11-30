import { captureThemes, captureWidths, conflictChoices, detectors, projectFields } from '../shared/types.ts';
import type { ConflictChoice, FlowEdit, Masking, ProjectInput, Variants } from '../shared/types.ts';
import { uuidPattern } from './projects.ts';

/**
 * Checks on what the window sends. The window is not trusted: every value it passes over IPC goes
 * through one of these before a handler uses it. No Electron import, so tests can call them.
 */

const inputFields: readonly string[] = ['id', ...projectFields];
const maxFieldLength = 2000;
const maxEditsLength = 200_000;
/** The capture settings are short lists; this is far more than the store's limits allow. */
const maxSettingLength = 20_000;
/** Room for a screen key: three texts of 120 characters, each character escaped by JSON. */
const maxConflictIdLength = 2000;

export function projectId(id: unknown): string {
	if (typeof id !== 'string' || !uuidPattern.test(id)) throw new Error('Not a project id.');

	return id;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const hasOnlyKeys = (value: Record<string, unknown>, keys: readonly string[]) =>
	Object.keys(value).length === keys.length && keys.every((key) => key in value);

const isListOf = <T>(value: unknown, isItem: (item: unknown) => item is T): value is T[] =>
	Array.isArray(value) && value.every(isItem);

const isText = (value: unknown): value is string => typeof value === 'string';

/** Whether a value has the shape of `Variants`: lists of known widths and themes, and of text. The store checks what the languages mean. */
export function isVariants(value: unknown): value is Variants {
	return (
		isRecord(value) &&
		hasOnlyKeys(value, ['widths', 'themes', 'languages']) &&
		isListOf(value.widths, (item): item is number => captureWidths.some((width) => width === item)) &&
		isListOf(value.themes, (item): item is string => captureThemes.some((theme) => theme === item)) &&
		isListOf(value.languages, isText)
	);
}

function isMasking(value: unknown): value is Masking {
	return (
		isRecord(value) &&
		hasOnlyKeys(value, ['detectors', 'selectors']) &&
		isRecord(value.detectors) &&
		hasOnlyKeys(value.detectors, detectors) &&
		detectors.every((detector) => typeof (value.detectors as Record<string, unknown>)[detector] === 'boolean') &&
		isListOf(value.selectors, isText)
	);
}

/** The capture settings the form can send, each with the check of its shape. */
const settingShapes: Record<string, (value: unknown) => boolean> = {
	variants: isVariants,
	masking: isMasking,
	allowFormSubmit: (value) => typeof value === 'boolean',
	allowedWritePaths: (value) => isListOf(value, isText),
};

/**
 * The project form: only known fields, of the right shape and sane size. The form fields are strings
 * or null; the capture settings are checked by `settingShapes`. The store checks what the values
 * mean.
 */
export function projectInput(input: unknown): ProjectInput {
	if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('Not a project.');

	const fields: Record<string, string | null> = {};
	const settings: Record<string, unknown> = {};

	for (const [key, value] of Object.entries(input)) {
		const isSetting = Object.hasOwn(settingShapes, key);

		if (!inputFields.includes(key) && !isSetting) throw new Error(`Unknown field: ${key}`);
		if (isSetting) {
			if (!settingShapes[key]?.(value) || JSON.stringify(value).length > maxSettingLength) {
				throw new Error(`Invalid value for ${key}.`);
			}
			settings[key] = value;
			continue;
		}
		if (value !== null && (typeof value !== 'string' || value.length > maxFieldLength)) {
			throw new Error(`Invalid value for ${key}.`);
		}
		fields[key] = value;
	}
	if (fields.id !== undefined && fields.id !== null) projectId(fields.id);

	return {
		...fields,
		...settings,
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
