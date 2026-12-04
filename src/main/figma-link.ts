import { screenStoreKey } from '../shared/screen-key.ts';
import type { FigmaPlacements, ScreenRef } from '../shared/types.ts';
import { figmaPageOf, figmaUrl } from './design-link.ts';
import { isFigmaPage } from './projects.ts';

/**
 * The addresses the window may ask main to open. The window never sends one: main builds each from the project's own
 * Figma page and from the frames it stored, and opens it only when both agree on the file.
 */

const nodeIdPattern = /^(\d+):(\d+)$/;

const own = <T>(record: Record<string, T>, key: string): T | undefined =>
	Object.hasOwn(record, key) ? record[key] : undefined;

/** The project's Figma page as an address to open, or null when it has none or it isn't a Figma design link. */
export function pageAddress(figmaPage: string | null): string | null {
	if (!figmaPage || !isFigmaPage(figmaPage)) return null;

	return figmaUrl(figmaPage)?.href ?? null;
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
	const node = frame && nodeIdPattern.exec(frame.nodeId);

	if (!page || !frame || frame.fileKey !== page.fileKey || !node) return null;

	const url = new URL('https://www.figma.com');

	url.pathname = `/design/${page.fileKey}/`;
	url.searchParams.set('node-id', `${node[1]}-${node[2]}`);

	return url.href;
}
