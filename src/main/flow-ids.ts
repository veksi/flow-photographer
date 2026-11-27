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
 * `wanted` when free, otherwise `wanted-2`, `wanted-3`, …
 *
 * `taken` is updated with the id returned.
 */
export function uniqueId(wanted: string, taken: Set<string>): string {
	let id = wanted;

	for (let n = 2; taken.has(id); n++) id = `${wanted}-${n}`;
	taken.add(id);

	return id;
}
