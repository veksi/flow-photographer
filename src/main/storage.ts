import { randomUUID } from 'node:crypto';
import { chmod, rename, writeFile } from 'node:fs/promises';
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
