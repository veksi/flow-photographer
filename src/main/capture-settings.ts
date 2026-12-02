import { defaultCaptureSettings } from '../shared/capture-defaults.ts';
import { captureThemes, captureWidths, detectors } from '../shared/types.ts';
import type { CaptureSettings, Masking, Variants } from '../shared/types.ts';

/**
 * The capture settings of a project: reading what is stored, and checking what the form sends.
 * Defaults live in `src/shared/`, because the window needs them too.
 */

export { defaultCaptureSettings };

export const maxLanguages = 5;
export const maxSelectors = 50;
export const maxWritePaths = 50;
export const maxRuleLength = 200;
/** Long enough for `en-GB`, short enough that a name made from it stays a file name. */
const maxLanguageLength = 12;

const languagePattern = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const strings = (value: unknown): string[] =>
	Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];

const isLanguage = (value: string) => languagePattern.test(value) && value.length <= maxLanguageLength;
const isSelector = (value: string) => value.trim() !== '' && value.length <= maxRuleLength;
const isWritePath = (value: string) => /^\/\S+$/.test(value) && value.length <= maxRuleLength;

/** Names are made from the lowercased code, so `en-GB` and `en-gb` are the same language. */
function distinctLanguages(languages: string[]): boolean {
	return new Set(languages.map((language) => language.toLowerCase())).size === languages.length;
}

function storedVariants(value: unknown): Variants {
	const defaults = defaultCaptureSettings().variants;

	if (!isRecord(value)) return defaults;

	const widths = captureWidths.filter((width) => Array.isArray(value.widths) && value.widths.includes(width));
	const themes = captureThemes.filter((theme) => Array.isArray(value.themes) && value.themes.includes(theme));
	const languages: string[] = [];

	for (const language of strings(value.languages).filter(isLanguage)) {
		if (distinctLanguages([...languages, language])) languages.push(language);
	}

	return {
		widths: widths.length ? widths : defaults.widths,
		themes: themes.length ? themes : defaults.themes,
		languages: languages.slice(0, maxLanguages),
	};
}

function storedMasking(value: unknown): Masking {
	const masking = defaultCaptureSettings().masking;

	if (!isRecord(value)) return masking;

	const stored = isRecord(value.detectors) ? value.detectors : {};

	for (const detector of detectors) {
		if (stored[detector] === false) masking.detectors[detector] = false;
	}
	masking.selectors = strings(value.selectors).filter(isSelector).slice(0, maxSelectors);

	return masking;
}

/** Reads the settings of a stored project. Anything missing or wrong falls back to the default, so an old or edited file still loads. */
export function normalizeCaptureSettings(stored: Record<string, unknown>): CaptureSettings {
	return {
		variants: storedVariants(stored.variants),
		masking: storedMasking(stored.masking),
		allowFormSubmit: stored.allowFormSubmit === true,
		allowedWritePaths: strings(stored.allowedWritePaths).filter(isWritePath).slice(0, maxWritePaths),
	};
}

/**
 * What is wrong with the settings a form sends, by field. A field left out is not checked. The shape
 * (lists of the right kind) was checked in `ipc-input.ts`; this checks what the values mean.
 */
export function checkCaptureSettings(input: Partial<CaptureSettings>): Record<string, string> {
	const errors: Record<string, string> = {};
	const { variants, masking, allowedWritePaths } = input;

	if (variants) {
		const { widths, themes, languages } = variants;

		if (!widths.length) errors['variants.widths'] = 'Pick at least one width.';
		if (!themes.length) errors['variants.themes'] = 'Pick at least one theme.';
		if (languages.length > maxLanguages || !languages.every(isLanguage) || !distinctLanguages(languages)) {
			errors['variants.languages'] = `Use language codes such as en, hr or en-GB, at most ${maxLanguages}.`;
		}
	}
	if (masking && (masking.selectors.length > maxSelectors || !masking.selectors.every(isSelector))) {
		errors['masking.selectors'] = `Use at most ${maxSelectors} selectors of up to ${maxRuleLength} characters.`;
	}
	if (allowedWritePaths) {
		if (allowedWritePaths.length > maxWritePaths || allowedWritePaths.some((path) => path.length > maxRuleLength)) {
			errors.allowedWritePaths = `Use at most ${maxWritePaths} paths of up to ${maxRuleLength} characters.`;
		} else if (!allowedWritePaths.every(isWritePath)) {
			errors.allowedWritePaths = 'Start each path with /, e.g. /api/search.';
		}
	}

	return errors;
}
