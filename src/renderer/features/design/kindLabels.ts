import type { DifferenceKind } from '../../../shared/types.ts';

/** What a kind of difference is called next to its note. */
export const kindLabels: Record<DifferenceKind, string> = {
	layout: 'Layout',
	spacing: 'Spacing',
	text: 'Text',
	color: 'Color',
	missing: 'Missing',
	extra: 'Extra',
	other: 'Other',
};
