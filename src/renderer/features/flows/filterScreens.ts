import type { ScreenRow } from './ScreenRows.tsx';

/** Which screens the editor shows: the ones that are not deleted (all, or only pages, or only states), or the deleted ones. */
export type KindFilter = 'all' | 'page' | 'state' | 'deleted';

/**
 * The keys of the rows to show: those whose name contains `text` (ignoring case and the spaces around it) and that are of
 * `kind`. A deleted row shows only under `deleted`.
 */
export function filterScreens(
	rows: Pick<ScreenRow, 'key' | 'name' | 'kind' | 'deleted'>[],
	text: string,
	kind: KindFilter
): ReadonlySet<string> {
	const wanted = text.trim().toLowerCase();
	const ofKind = (row: Pick<ScreenRow, 'kind' | 'deleted'>) =>
		kind === 'deleted' ? row.deleted : !row.deleted && (kind === 'all' || row.kind === kind);

	return new Set(rows.filter((row) => ofKind(row) && row.name.toLowerCase().includes(wanted)).map((row) => row.key));
}
