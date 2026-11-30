import { randomUUID } from 'node:crypto';
import { chmod, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** What the stores share for keeping their JSON files safe. */

/**
 * Writes through a temporary file in the same folder, so a crash never leaves half a file.
 */
export async function writeAtomic(file: string, text: string | Uint8Array, mode = 0o644): Promise<void> {
	const temp = `${file}.${randomUUID()}.tmp`;

	await writeFile(temp, text, { mode });
	await chmod(temp, mode);
	await rename(temp, file);
}

/**
 * Where a damaged file is kept aside: next to it, as `<name>.damaged-<time>-<random><ext>`. The
 * random part keeps two copies made in the same millisecond apart.
 */
export function damagedPath(file: string): string {
	const { dir, name, ext } = path.parse(file);

	return path.join(dir, `${name}.damaged-${Date.now()}-${randomUUID().slice(0, 8)}${ext}`);
}

/**
 * A queue that runs changes one at a time, so two quick saves can't overwrite each other. A change
 * that fails rejects for its caller only.
 */
export function createQueue(): <T>(change: () => Promise<T>) => Promise<T> {
	let queue: Promise<unknown> = Promise.resolve();

	return (change) => {
		const result = queue.then(change, change);

		queue = result.catch(() => undefined);

		return result;
	};
}

/**
 * Reads a JSON file a store wrote. A missing file reads as `empty()`. A file that is not JSON, or
 * that `check` does not accept (it returns null), is moved aside as damaged and reads as `empty()`.
 * Any other read error (no permission, a folder in its place, too many open files) is thrown and the
 * file stays as it is, so the next save can't replace data that was only unreadable for the moment.
 */
export async function readStored<T>(file: string, check: (stored: unknown) => T | null, empty: () => T): Promise<T> {
	let content: string;

	try {
		content = await readFile(file, 'utf8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty();

		throw error;
	}
	try {
		const stored = check(JSON.parse(content));

		if (stored) return stored;
	} catch {
		// Not JSON, or a shape `check` could not take: kept aside below.
	}
	await rename(file, damagedPath(file)).catch(() => undefined);

	return empty();
}
