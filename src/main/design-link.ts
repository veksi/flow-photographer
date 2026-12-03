import type { LinkDesignResult } from '../shared/types.ts';

/**
 * Reads a pasted Figma frame link into its file key and node id. No import from `projects.ts`:
 * that file imports `figmaUrl` from here.
 */

export const maxLinkLength = 2000;

export const linkMessages = {
	notFigma: 'Paste a Figma link, starting with https://www.figma.com/design/.',
	notFrame: 'Link to a frame: right-click it in Figma, Copy link to selection.',
};

const fileKeyPattern = /^[A-Za-z0-9]{22,128}$/;
const nodeIdPattern = /^(\d+)[-:](\d+)$/;

/** The address as a URL when it is a plain https figma.com one with no username or password; else null. */
export function figmaUrl(text: string): URL | null {
	if (text.length > maxLinkLength) return null;

	try {
		const url = new URL(text);

		if (url.protocol !== 'https:' || !['figma.com', 'www.figma.com'].includes(url.hostname)) return null;
		if (url.username || url.password) return null;

		return url;
	} catch {
		return null;
	}
}

/** The file key of `/design/<key>/…`, `/design/<key>/branch/<branchKey>/…` (the branch's) or `/file/<key>/…`. */
function fileKeyOf(pathname: string): string | null {
	const [, kind, key, branch, branchKey] = pathname.split('/');

	if (kind !== 'design' && kind !== 'file') return null;

	const fileKey = kind === 'design' && branch === 'branch' ? branchKey : key;

	return fileKey !== undefined && fileKeyPattern.test(fileKey) ? fileKey : null;
}

/**
 * The file and node of a Figma page link (`/design/…` only, as `isFigmaPage` in `projects.ts` has it; the check is
 * repeated here because that file imports this one). A branch link gives the branch's key. `nodeId` is null when the
 * link has no node, or one that is not two numbers.
 */
export function figmaPageOf(text: string): { fileKey: string; nodeId: string | null } | null {
	const url = figmaUrl(text);

	if (!url?.pathname.startsWith('/design/')) return null;

	const fileKey = fileKeyOf(url.pathname);

	if (!fileKey) return null;

	const node = nodeIdPattern.exec(url.searchParams.get('node-id') ?? '');

	return { fileKey, nodeId: node ? `${node[1]}:${node[2]}` : null };
}

export function parseDesignLink(text: string): LinkDesignResult {
	const url = figmaUrl(text.trim());
	const fileKey = url && fileKeyOf(url.pathname);

	if (!url || !fileKey) return { ok: false, error: linkMessages.notFigma };

	const node = nodeIdPattern.exec(url.searchParams.get('node-id') ?? '');

	// 0:1 is the page itself, not a frame.
	if (!node || (node[1] === '0' && node[2] === '1')) return { ok: false, error: linkMessages.notFrame };

	return {
		ok: true,
		link: {
			fileKey,
			nodeId: `${node[1]}:${node[2]}`,
			url: `https://www.figma.com${url.pathname}?node-id=${node[1]}-${node[2]}`,
		},
	};
}
