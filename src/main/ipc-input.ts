import {
	captureThemes,
	captureWidths,
	claudeJobs,
	conflictChoices,
	detectors,
	imageKinds,
	importModes,
	modelChoices,
	projectFields,
	shareChoices,
} from '../shared/types.ts';
import type {
	AppSettings,
	CaptureScope,
	ClaudeJob,
	ConflictChoice,
	FlowEdit,
	ImageKind,
	ImportMode,
	Masking,
	ModelChoice,
	ProjectInput,
	RunAnswer,
	ScreenRef,
	ShareChoice,
	Variants,
} from '../shared/types.ts';
import { variantList } from '../shared/variants.ts';
import { maxLinkLength } from './design-link.ts';
import { uuidPattern } from './projects.ts';
import { maxShareBytes } from './share-format.ts';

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

const isOptionalText = (value: unknown) => value === undefined || typeof value === 'string';

function isScreenEdit(value: unknown): boolean {
	return (
		isRecord(value) &&
		isOptionalText(value.id) &&
		typeof value.name === 'string' &&
		typeof value.kind === 'string' &&
		typeof value.deleted === 'boolean'
	);
}

function isFlowEdit(value: unknown): value is FlowEdit {
	return (
		isRecord(value) &&
		isOptionalText(value.id) &&
		typeof value.name === 'string' &&
		typeof value.start === 'string' &&
		isOptionalText(value.access) &&
		typeof value.state === 'string' &&
		isOptionalText(value.notes) &&
		Array.isArray(value.screens) &&
		value.screens.every(isScreenEdit)
	);
}

/**
 * The flow editor's list: an array of flows, each field of the right type, of sane size. The store
 * checks what the values mean.
 */
export function flowEdits(edits: unknown): FlowEdit[] {
	if (!Array.isArray(edits) || !edits.every(isFlowEdit)) throw new Error('Not a list of flows.');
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

const maxItemIdLength = 120;
const maxScopeFlows = 500;
const maxScopeScreens = 5000;
const variantNamePattern = /^[a-z0-9-]{1,40}$/;

/** A flow or screen id: text of sane length. The stores look it up and turn it into a file name safely. */
export function itemId(value: unknown): string {
	if (typeof value !== 'string' || value.length < 1 || value.length > maxItemIdLength) throw new Error('Not an id.');

	return value;
}

const isItemId = (value: unknown): value is string =>
	typeof value === 'string' && value.length >= 1 && value.length <= maxItemIdLength;

const isScreenRef = (value: unknown): value is ScreenRef =>
	isRecord(value) && hasOnlyKeys(value, ['flowId', 'screenId']) && isItemId(value.flowId) && isItemId(value.screenId);

/** What a run takes: a known kind with only its own keys, and a bounded list. */
export function captureScope(value: unknown): CaptureScope {
	if (isRecord(value)) {
		if (value.kind === 'project' && hasOnlyKeys(value, ['kind'])) return { kind: 'project' };
		if (
			value.kind === 'flows' &&
			hasOnlyKeys(value, ['kind', 'flowIds']) &&
			isListOf(value.flowIds, isItemId) &&
			value.flowIds.length <= maxScopeFlows
		) {
			return { kind: 'flows', flowIds: value.flowIds };
		}
		if (
			value.kind === 'screens' &&
			hasOnlyKeys(value, ['kind', 'screens']) &&
			isListOf(value.screens, isScreenRef) &&
			value.screens.length <= maxScopeScreens
		) {
			return { kind: 'screens', screens: value.screens };
		}
	}

	throw new Error('Not a scope.');
}

const maxRunNote = 2000;
const runAnswerHows: readonly RunAnswer['how'][] = ['done', 'skip', 'continue'];

/** The designer's answer to a wait: its two keys only. The desk checks what the note says. */
export function runAnswer(value: unknown): RunAnswer {
	if (isRecord(value) && hasOnlyKeys(value, ['how', 'note']) && typeof value.note === 'string') {
		const how = runAnswerHows.find((known) => known === value.how);

		if (how && value.note.length <= maxRunNote) return { how, note: value.note };
	}

	throw new Error('Not an answer.');
}

/**
 * The screens a comparison is asked for: a list of `{ flowId, screenId }` with nothing else in it, at most `limit` long
 * (the project's screen count). The handler checks that the screens exist and are linked.
 */
export function screenRefs(value: unknown, limit: number): ScreenRef[] {
	if (!isListOf(value, isScreenRef) || value.length > limit) throw new Error('Not screens.');

	return value;
}

/** The variants a run is asked to take: the shape of `Variants`, of sane size, and at least one variant. The manager checks it against the project's. */
export function variantsChoice(value: unknown): Variants {
	if (!isVariants(value) || JSON.stringify(value).length > maxSettingLength || !variantList(value).length) {
		throw new Error('Not a choice of variants.');
	}

	return value;
}

/** The name of a variant, which becomes a file name. */
export function variantName(value: unknown): string {
	if (typeof value !== 'string' || !variantNamePattern.test(value)) throw new Error('Not a variant.');

	return value;
}

/** A pasted design link: text of sane length. `parseDesignLink` checks what it says. */
export function linkText(value: unknown): string {
	if (typeof value !== 'string' || value.length < 1 || value.length > maxLinkLength) throw new Error('Not a link.');

	return value;
}

export function imageKind(value: unknown): ImageKind {
	const kind = imageKinds.find((known) => known === value);

	if (!kind) throw new Error('Not an image.');

	return kind;
}

export function flag(value: unknown): boolean {
	if (typeof value !== 'boolean') throw new Error('Not true or false.');

	return value;
}

/** Share text (a code or a file's JSON) of sane size. `decodeShare` and `checkBundle` in main read it. */
export function shareText(value: unknown): string {
	if (typeof value !== 'string' || value.length < 1 || value.length > maxShareBytes) throw new Error('Not a share.');

	return value;
}

export function importMode(value: unknown): ImportMode {
	const mode = importModes.find((item) => item === value);

	if (!mode) throw new Error('Not an import mode.');

	return mode;
}

const maxChoices = 20_000;
const maxChoiceKey = 2000;

/** The review's choices: a plain map of item ids to choices, rebuilt so no prototype or extra comes through. */
export function shareChoiceMap(value: unknown): Record<string, ShareChoice> {
	const fail = () => new Error('Not a list of choices.');

	if (!isRecord(value)) throw fail();

	const entries = Object.entries(value);

	if (entries.length > maxChoices) throw fail();

	return Object.fromEntries(
		entries.map(([key, choice]) => {
			const known = shareChoices.find((item) => item === choice);

			if (!known || key.length < 1 || key.length > maxChoiceKey) throw fail();

			return [key, known];
		})
	);
}

const settingsKeys = [
	'version',
	'models',
	'opusRetry',
	'warnRunPercent',
	'warnPlanPercent',
	'stopRunPercent',
	'stopEnabled',
] as const;

/**
 * The settings form: exactly the known fields, a known model for exactly the known jobs, whole
 * numbers and switches. Rebuilt, so nothing extra comes through. The store checks the ranges and
 * answers with a message per field.
 */
export function appSettingsInput(value: unknown): AppSettings {
	const fail = () => new Error('Not settings.');

	if (!isRecord(value) || !hasOnlyKeys(value, settingsKeys) || value.version !== 1) throw fail();

	const { models, opusRetry, warnRunPercent, warnPlanPercent, stopRunPercent, stopEnabled } = value;
	const model = (job: string) => {
		const choice = isRecord(models) ? modelChoices.find((known) => known === models[job]) : undefined;

		if (!choice) throw fail();

		return choice;
	};
	const whole = (percent: unknown) => {
		if (typeof percent !== 'number' || !Number.isInteger(percent)) throw fail();

		return percent;
	};
	const onOff = (value: unknown) => {
		if (typeof value !== 'boolean') throw fail();

		return value;
	};

	if (!isRecord(models) || !hasOnlyKeys(models, claudeJobs)) throw fail();

	return {
		version: 1,
		models: Object.fromEntries(claudeJobs.map((job) => [job, model(job)])) as Record<ClaudeJob, ModelChoice>,
		opusRetry: onOff(opusRetry),
		warnRunPercent: whole(warnRunPercent),
		warnPlanPercent: whole(warnPlanPercent),
		stopRunPercent: whole(stopRunPercent),
		stopEnabled: onOff(stopEnabled),
	};
}

/** How far back the usage page looks. */
export function usageDays(value: unknown): 7 | 30 {
	if (value !== 7 && value !== 30) throw new Error('Not a number of days.');

	return value;
}
