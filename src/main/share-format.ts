import { gunzipSync, gzipSync } from 'node:zlib';
import type { ShareBundle } from '../shared/types.ts';

/** A shared project as a short code for the clipboard, or as readable JSON for a file, and back. */

export const sharePrefix = 'flowphoto:';
export const codePrefix = 'flowphoto:1:';
/** The text as pasted or read, in UTF-8 bytes. */
export const maxShareBytes = 2 * 1024 * 1024;
/** The bundle JSON once unpacked: unpacking stops here, so a small code can't fill memory. */
export const maxBundleBytes = 10 * 1024 * 1024;
/** Past this, a code is still copied, with a note that it won't fit one Slack message. */
export const maxSlackCode = 35_000;

export const shareMessages = {
	newer: 'This was shared from a newer Flow Photographer. Update the app, then import it again.',
	notShare: "This isn't a Flow Photographer share.",
	tooBig: 'This share is too big.',
};

export type DecodedShare = { ok: true; raw: unknown } | { ok: false; error: string };

const codePattern = /^flowphoto:(\d+):/;
const base64url = /^[A-Za-z0-9_-]+$/;

export function encodeShareCode(bundle: ShareBundle): string {
	return codePrefix + gzipSync(JSON.stringify(bundle)).toString('base64url');
}

export function shareFileText(bundle: ShareBundle): string {
	return `${JSON.stringify(bundle, null, '\t')}\n`;
}

/**
 * A cheap look, not a check: whether text could be a share. It decides only what main hands the window
 * from the clipboard, so a password copied there never reaches it.
 */
export function looksLikeShare(text: string): boolean {
	const trimmed = text.trim();

	return trimmed.startsWith(sharePrefix) || (trimmed.startsWith('{') && trimmed.includes('"format"'));
}

const refuse = (error: string): DecodedShare => ({ ok: false, error });

/** The text as a raw bundle, checked only for its format and version: the fields are `checkBundle`'s job. */
export function decodeShare(text: string): DecodedShare {
	if (Buffer.byteLength(text) > maxShareBytes) return refuse(shareMessages.tooBig);

	const trimmed = text.trim();
	const code = codePattern.exec(trimmed);
	let json: string;

	if (code) {
		const version = Number(code[1]);

		if (version > 1) return refuse(shareMessages.newer);
		if (version !== 1) return refuse(shareMessages.notShare);

		const body = trimmed.slice(code[0].length).replace(/\s+/g, '');

		if (!base64url.test(body)) return refuse(shareMessages.notShare);

		try {
			json = gunzipSync(Buffer.from(body, 'base64url'), { maxOutputLength: maxBundleBytes }).toString('utf8');
		} catch (error) {
			const tooLarge = error instanceof RangeError || (error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE';

			return refuse(tooLarge ? shareMessages.tooBig : shareMessages.notShare);
		}
	} else if (trimmed.startsWith('{')) {
		json = trimmed;
	} else {
		return refuse(shareMessages.notShare);
	}

	let raw: unknown;

	try {
		raw = JSON.parse(json);
	} catch {
		return refuse(shareMessages.notShare);
	}

	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return refuse(shareMessages.notShare);

	const { format, version } = raw as { format?: unknown; version?: unknown };

	if (format !== 'flow-photographer' || typeof version !== 'number' || !Number.isInteger(version)) {
		return refuse(shareMessages.notShare);
	}
	if (version > 1) return refuse(shareMessages.newer);
	if (version !== 1) return refuse(shareMessages.notShare);

	return { ok: true, raw };
}
