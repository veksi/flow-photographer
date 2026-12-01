import type { CaptureEntry, DesignLink, StoredDesignReview, Variant } from './types.ts';

/**
 * The variant a comparison with a Figma frame uses: among `variants` (default first) with the default's theme and
 * language and a capture, the one whose width is closest to the frame's (a tie goes to the earlier); the first of
 * them when the frame's width is not known. Only the project's current variants are looked at, so a capture of a
 * variant the project no longer takes is never compared.
 */
export function compareVariant(
	variants: Variant[],
	captures: Record<string, CaptureEntry> | undefined,
	frameWidth: number | null
): Variant | null {
	const [first] = variants;

	if (!first || !captures) return null;

	const candidates = variants.filter(
		(variant) =>
			variant.theme === first.theme && variant.language === first.language && Object.hasOwn(captures, variant.name)
	);

	if (frameWidth === null) return candidates[0] ?? null;

	let best: Variant | null = null;

	for (const variant of candidates) {
		if (!best || Math.abs(variant.width - frameWidth) < Math.abs(best.width - frameWidth)) best = variant;
	}

	return best;
}

/** Whether a stored comparison no longer describes the screen: another frame, another screenshot, or none. */
export function reviewIsStale(
	review: StoredDesignReview,
	link: DesignLink | null,
	entry: CaptureEntry | undefined
): boolean {
	return (
		!link ||
		link.fileKey !== review.fileKey ||
		link.nodeId !== review.nodeId ||
		!entry ||
		entry.sha256 !== review.sha256
	);
}
