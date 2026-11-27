import { useRef, useState } from 'react';
import type { ScreenEdit } from '../../../shared/types.ts';
import type { ScreenRow } from './ScreenRows.tsx';

/**
 * The flow editor's screens in order: the rows (with the ids of those the last scan did not find in `missing`), and what
 * the designer does with them. Screens stored as deleted get no row. A row added by hand takes the focus. Removing a row
 * that was stored moves it to `removed`, as it was stored, marked deleted; a row added by hand is just dropped.
 */
export function useScreenRows(initial: ScreenEdit[], missing: ReadonlySet<string>) {
	const [stored] = useState(initial);
	const [rows, setRows] = useState<ScreenRow[]>(() =>
		stored
			.filter((screen) => !screen.deleted)
			.map(({ id, name, kind }) => ({
				key: crypto.randomUUID(),
				name,
				kind,
				...(id !== undefined && { id }),
				...(id !== undefined && missing.has(id) && { missing: true }),
			}))
	);
	const [removed, setRemoved] = useState<ScreenEdit[]>([]);
	const focusKey = useRef<string | null>(null);

	function addRow() {
		const key = crypto.randomUUID();

		focusKey.current = key;
		setRows((current) => [...current, { key, name: '', kind: 'page' }]);
	}

	/** Takes the row at `from` and puts it at `to`; the rows in between shift by one. */
	function move(from: number, to: number) {
		setRows((current) => {
			const next = [...current];
			const [row] = next.splice(from, 1);

			if (!row || to < 0 || to >= current.length) return current;
			next.splice(to, 0, row);

			return next;
		});
	}

	function change(key: string, change: Partial<Pick<ScreenRow, 'name' | 'kind'>>) {
		setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));
	}

	function remove(key: string) {
		const gone = rows.find((row) => row.key === key);
		const was = stored.find((screen) => gone?.id !== undefined && screen.id === gone.id);

		if (was) setRemoved((current) => [...current, { ...was, deleted: true }]);
		setRows((current) => current.filter((row) => row.key !== key));
	}

	return { rows, removed, focusKey, addRow, move, change, remove };
}
