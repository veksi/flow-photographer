import type { ScreenRow } from './ScreenRows.tsx';

/** Which kinds of screen the editor shows. */
export type KindFilter = 'all' | 'page' | 'state';

/** The keys of the rows to show: those whose name contains `text` (ignoring case and the spaces around it) and that are of `kind`. */
export function filterScreens(
	rows: Pick<ScreenRow, 'key' | 'name' | 'kind'>[],
	text: string,
	kind: KindFilter
): ReadonlySet<string> {
	const wanted = text.trim().toLowerCase();

	return new Set(
		rows
			.filter((row) => (kind === 'all' || row.kind === kind) && row.name.toLowerCase().includes(wanted))
			.map((row) => row.key)
	);
}
