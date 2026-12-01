import type { CaptureCompare, CaptureEntry, CaptureRecord, CompareResult, Variants } from './types.ts';
import { variantList } from './variants.ts';

export interface ScreenChange {
	result: CompareResult;
	variant: string;
	changedShare: number | null;
	sizeChanged: boolean;
	explanation: string | null;
}

/** Changed counts for more than New, and New for more than Same; a size change or an unknown share is the most. */
function weight({ result, changedShare, sizeChanged }: CaptureCompare): number {
	if (result === 'same') return 0;
	if (result === 'new') return 1;

	return 2 + (sizeChanged || changedShare === null ? Infinity : changedShare);
}

/**
 * A screen's captures of the project's current variants. A capture of a variant the project no longer has (its
 * widths, themes or languages changed since) is never taken again, so it would keep its old state for good. When
 * the screen has no capture of a current variant, all of its captures count.
 */
export function currentCaptures(
	captures: Record<string, CaptureEntry>,
	variants: Variants
): Record<string, CaptureEntry> {
	const names = new Set(variantList(variants).map((variant) => variant.name));
	const current = Object.entries(captures).filter(([name]) => names.has(name));

	return current.length ? Object.fromEntries(current) : captures;
}

/**
 * The screen's change over its latest captures of the project's current variants: the most changed variant; null
 * when none has a comparison.
 */
export function screenChange(captures: Record<string, CaptureEntry>, variants: Variants): ScreenChange | null {
	const compared = Object.entries(currentCaptures(captures, variants)).flatMap(([variant, entry]) =>
		entry.compare ? [{ variant, compare: entry.compare }] : []
	);
	let best: (typeof compared)[number] | undefined;

	for (const item of compared) {
		if (!best || weight(item.compare) > weight(best.compare)) best = item;
	}
	if (!best) return null;

	// A line is written for the default variant only, so it may sit on another variant than the one shown.
	const explanation =
		best.compare.explanation ??
		compared.find(({ compare }) => compare.result === 'changed' && compare.explanation !== null)?.compare.explanation ??
		null;

	return {
		result: best.compare.result,
		variant: best.variant,
		changedShare: best.compare.changedShare,
		sizeChanged: best.compare.sizeChanged,
		explanation,
	};
}

/** Screens with a capture taken at or after `since`: changed when any such capture is, else new when any is. */
export function countChanges(record: CaptureRecord, since: string): { changed: number; newScreens: number } {
	const from = Date.parse(since);
	let changed = 0;
	let newScreens = 0;

	for (const screen of Object.values(record.screens)) {
		const results = Object.values(screen.captures).flatMap((entry) =>
			entry.compare && Date.parse(entry.takenAt) >= from ? [entry.compare.result] : []
		);

		if (results.includes('changed')) changed++;
		else if (results.includes('new')) newScreens++;
	}

	return { changed, newScreens };
}
