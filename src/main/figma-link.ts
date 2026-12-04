import { screenStoreKey } from '../shared/screen-key.ts';
import type { FigmaPlacements, ScreenRef, Variants } from '../shared/types.ts';
import { variantList } from '../shared/variants.ts';
import { figmaPageOf } from './design-link.ts';
import { isFigmaPage } from './projects.ts';

/**
 * The addresses the window may ask main to open. The window never sends one: main builds each from the project's own
 * Figma page and from the frames it stored, and opens it only when both agree on the file.
 */

const nodeIdPattern = /^(\d+):(\d+)$/;

const own = <T>(record: Record<string, T>, key: string): T | undefined =>
	Object.hasOwn(record, key) ? record[key] : undefined;

/** Whether `name` is the name of one of the project's variants. */
export function isProjectVariant(variants: Variants, name: string): boolean {
	return variantList(variants).some((variant) => variant.name === name);
}

/** `/design/<fileKey>/`, with `node-id=1-2` when there is a node: built from the checked parts, nothing else kept. */
function designAddress(fileKey: string, nodeId: string | null): string | null {
	const node = nodeId === null ? null : nodeIdPattern.exec(nodeId);
	const url = new URL('https://www.figma.com');

	if (nodeId !== null && !node) return null;

	url.pathname = `/design/${fileKey}/`;
	if (node) url.searchParams.set('node-id', `${node[1]}-${node[2]}`);

	return url.href;
}

/**
 * The project's Figma page as an address to open, or null when it has none or it isn't a Figma design link. Built
 * from the page's file key and node id; any other path or query the stored link has is dropped.
 */
export function pageAddress(figmaPage: string | null): string | null {
	const page = figmaPage && isFigmaPage(figmaPage) ? figmaPageOf(figmaPage) : null;

	return page && designAddress(page.fileKey, page.nodeId);
}

/**
 * The address of the frame stored for a screen and variant, in the file of the project's Figma page: `/design/<key>/`
 * with `node-id=1-2`. Null when the project has no page, no frame is stored for the variant, or the stored frame is
 * in another file (the page was changed since): the file key in the address is the page's, never an unchecked one.
 */
export function frameAddress(
	figmaPage: string | null,
	frames: FigmaPlacements['frames'],
	ref: ScreenRef,
	variant: string
): string | null {
	const page = figmaPage ? figmaPageOf(figmaPage) : null;
	const stored = page && own(frames, screenStoreKey(ref.flowId, ref.screenId));
	const frame = stored ? own(stored, variant) : undefined;

	if (!page || !frame || frame.fileKey !== page.fileKey) return null;

	return designAddress(page.fileKey, frame.nodeId);
}
