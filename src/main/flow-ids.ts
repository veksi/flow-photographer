/**
 * A short kebab-case id from a name: lowercase ASCII letters and digits, at most 48 characters.
 */
export function slug(name: string): string {
	const id = name
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 48)
		.replace(/-+$/, '');

	return id || 'item';
}

/**
 * Every name a plain object has before anything is stored in it, plus `prototype`. Made ids never take
 * one, so an id can index a plain object without reading a value from `Object.prototype`. Stored ids
 * are free text and may still be one of these, so code that reads by id uses a `Map`.
 */
export const reservedIds: ReadonlySet<string> = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype']);

/**
 * `wanted` when free, otherwise `wanted-2`, `wanted-3`, …
 *
 * An id in `reservedIds` counts as taken. `taken` is updated with the id returned.
 */
export function uniqueId(wanted: string, taken: Set<string>): string {
	let id = wanted;

	for (let n = 2; taken.has(id) || reservedIds.has(id); n++) id = `${wanted}-${n}`;
	taken.add(id);

	return id;
}
