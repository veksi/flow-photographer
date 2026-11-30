import { detectors } from './types.ts';
import type { CaptureSettings, Detector } from './types.ts';
import { defaultVariants } from './variants.ts';

/** What a new project takes: the default variant, every detector on, nothing else covered, no forms, no writes. */
export function defaultCaptureSettings(): CaptureSettings {
	return {
		variants: { widths: [...defaultVariants.widths], themes: [...defaultVariants.themes], languages: [] },
		masking: {
			detectors: Object.fromEntries(detectors.map((detector) => [detector, true])) as Record<Detector, boolean>,
			selectors: [],
		},
		allowFormSubmit: false,
		allowedWritePaths: [],
	};
}
