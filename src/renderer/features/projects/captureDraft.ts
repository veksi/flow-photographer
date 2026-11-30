import { captureThemes, captureWidths, detectors } from '../../../shared/types.ts';
import type { CaptureSettings, CaptureWidth, Detector } from '../../../shared/types.ts';

/** The themes the form offers: the two of them, or both. */
export type ThemeChoice = 'light' | 'dark' | 'both';

/** The capture settings as the form holds them while the designer types: lists are text until they are saved. */
export interface CaptureDraft {
	widths: CaptureWidth[];
	theme: ThemeChoice;
	/** Browser locales, separated by commas. */
	languages: string;
	detectors: Record<Detector, boolean>;
	/** One CSS selector per line. */
	selectors: string;
	/** One path prefix per line. */
	allowedWritePaths: string;
	allowFormSubmit: boolean;
}

/** The keys of a failed save that belong to the capture settings. */
export const captureErrorKeys = [
	'variants.widths',
	'variants.themes',
	'variants.languages',
	'masking.selectors',
	'allowedWritePaths',
] as const;

export function toDraft(settings: CaptureSettings): CaptureDraft {
	const { variants, masking } = settings;

	return {
		widths: [...variants.widths],
		theme: variants.themes.length > 1 ? 'both' : (variants.themes[0] ?? 'light'),
		languages: variants.languages.join(', '),
		detectors: { ...masking.detectors },
		selectors: masking.selectors.join('\n'),
		allowedWritePaths: settings.allowedWritePaths.join('\n'),
		allowFormSubmit: settings.allowFormSubmit,
	};
}

const split = (text: string, separator: string) =>
	text
		.split(separator)
		.map((part) => part.trim())
		.filter(Boolean);

/** What a save sends: widths and themes in their canonical order, lists split, trimmed and emptied of blanks. */
export function toSettings(draft: CaptureDraft): CaptureSettings {
	return {
		variants: {
			widths: captureWidths.filter((width) => draft.widths.includes(width)),
			themes: captureThemes.filter((theme) => draft.theme === 'both' || draft.theme === theme),
			languages: split(draft.languages, ','),
		},
		masking: {
			detectors: Object.fromEntries(detectors.map((detector) => [detector, draft.detectors[detector]])) as Record<
				Detector,
				boolean
			>,
			selectors: split(draft.selectors, '\n'),
		},
		allowFormSubmit: draft.allowFormSubmit,
		allowedWritePaths: split(draft.allowedWritePaths, '\n'),
	};
}
