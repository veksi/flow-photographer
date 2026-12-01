import type { ScreenChange } from '../../../shared/changes.ts';
import type { ScreenOutdated } from '../../../shared/types.ts';

/** Said under every Outdated mark: the files behind a flow come from Claude's reading of the code. */
export const bestEffort =
	'Claude listed the files behind each flow, so a change deep in an import chain can be missed.';

/** The changed pill's text: the share of pixels that changed, "new size" when the picture changed size. */
export function changeLabel({ changedShare, sizeChanged }: ScreenChange): string {
	if (sizeChanged) return 'Changed · new size';
	if (changedShare === null) return 'Changed';

	const percent = changedShare * 100;

	// Under 1% one decimal, but never "0%": a changed screen changed at least a little.
	return `Changed · ${percent >= 1 ? Math.round(percent) : Math.max(0.1, Math.round(percent * 10) / 10)}%`;
}

/** The tooltip of an Outdated mark: why, then how far to trust it. */
export function outdatedTitle({ reason }: ScreenOutdated): string {
	return reason ? `${reason} ${bestEffort}` : bestEffort;
}
