import { isRecord } from '../shared/is-record.ts';

/**
 * The pictures of a Figma placing travel outside Claude: Figma's `upload_assets` hands out addresses, and the app posts
 * the PNGs to them itself, so the bytes never pass through the model.
 */

/** Where Figma's upload addresses live, as the probe found them: `https://mcp.figma.com/mcp/upload/<id>/submit?...`. */
export const uploadHost = 'mcp.figma.com';
/** The largest picture the app posts. */
export const maxImageBytes = 10 * 1024 * 1024;

const uploadPath = '/mcp/upload/';

/**
 * The upload addresses and their target nodes from `upload_assets`' result text. An entry without both is left out;
 * null when the text is not that shape.
 */
export function uploadTargets(text: string): { url: string; nodeId: string }[] | null {
	let parsed: unknown;

	try {
		parsed = JSON.parse(text);
	} catch {
		return null;
	}

	if (!isRecord(parsed) || !Array.isArray(parsed.uploads)) return null;

	return parsed.uploads.flatMap((entry: unknown) =>
		isRecord(entry) && typeof entry.submitUrl === 'string' && typeof entry.targetNodeId === 'string'
			? [{ url: entry.submitUrl, nodeId: entry.targetNodeId }]
			: []
	);
}

/** Whether `url` is an upload address of Figma's: https, exactly `host`, no credentials, no port, an upload path. */
export function isUploadAddress(url: string, host: string = uploadHost): boolean {
	let parsed: URL;

	try {
		parsed = new URL(url);
	} catch {
		return false;
	}

	return (
		parsed.protocol === 'https:' &&
		parsed.hostname === host &&
		parsed.username === '' &&
		parsed.password === '' &&
		parsed.port === '' &&
		parsed.pathname.startsWith(uploadPath)
	);
}

export type PostPng = (url: string, bytes: Uint8Array, signal: AbortSignal) => Promise<boolean>;

/** POSTs the picture as `image/png`; true on 2xx. One retry on a failure, never after `signal` aborted. */
export function postPng(fetchFn: typeof fetch = fetch): PostPng {
	return async (url, bytes, signal) => {
		for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
			try {
				const response = await fetchFn(url, {
					method: 'POST',
					headers: { 'Content-Type': 'image/png' },
					// Always backed by a plain ArrayBuffer here (a file's bytes); the type just does not say so.
					body: bytes as Uint8Array<ArrayBuffer>,
					signal,
					// A redirect would send the picture to a host nobody checked: it counts as a failed try.
					redirect: 'error',
				});

				if (response.ok) return true;
			} catch {
				// A network error is a failed try like any other.
			}
		}

		return false;
	};
}
