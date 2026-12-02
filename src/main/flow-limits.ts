import { isLocalPath } from './capture-tools/recipe.ts';

export const maxName = 120;
/** The longest start path a flow may have, one limit for the scan, the editor and a share. */
export const maxStart = 2000;
/** What one flow, or the shared list, may name: the longest file list and path the store keeps. */
export const maxFiles = 30;
const maxPath = 300;

/** A start is a path on the test address: one slash first, no host, backslash or control character. */
export const isStartPath = (value: unknown): value is string => isLocalPath(value) && value.length <= maxStart;

/**
 * The file paths in a scan answer, cleaned so they can be matched against `git diff` output: strings
 * only, trimmed, a leading `./` and trailing slashes dropped. Refused: an absolute path, one with a `.`
 * or `..` segment (a lone `.` would be the whole repo) or a backslash (git names files with `/`), an
 * empty one and one over 300 characters. Repeats are dropped and the first 30 kept. Anything that is
 * not a list gives `[]`.
 */
export function repoPaths(value: unknown): string[] {
	if (!Array.isArray(value)) return [];

	const paths = new Set<string>();

	for (const entry of value) {
		if (typeof entry !== 'string') continue;

		const file = entry
			.trim()
			.replace(/^(\.\/)+/, '')
			.replace(/\/+$/, '');

		if (!file || file.length > maxPath || file.startsWith('/') || file.includes('\\')) continue;
		if (file.split('/').some((part) => part === '.' || part === '..')) continue;
		paths.add(file);
		if (paths.size === maxFiles) break;
	}

	return [...paths];
}
