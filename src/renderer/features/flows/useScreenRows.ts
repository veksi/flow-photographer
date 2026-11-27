import { useRef, useState } from 'react';
import type { ScreenEdit } from '../../../shared/types.ts';
import type { ScreenRow } from './ScreenRows.tsx';

/**
 * The flow editor's screens in order, deleted ones included: the rows (with the ids of those the last scan did not find
 * in `missing`), and what the designer does with them. A row added by hand takes the focus. Removing a stored row marks it
 * deleted, with the name and kind it was opened with, and it stays where it is until it is restored; a row added by hand
 * is just dropped.
 */
export function useScreenRows(initial: ScreenEdit[], missing: ReadonlySet<string>) {
	const [stored] = useState(initial);
	const [rows, setRows] = useState<ScreenRow[]>(() =>
		stored.map(({ id, name, kind, deleted }) => ({
			key: crypto.randomUUID(),
			name,
			kind,
			deleted,
			...(id !== undefined && { id }),
			...(id !== undefined && missing.has(id) && { missing: true }),
		}))
	);
	const focusKey = useRef<string | null>(null);

	function addRow() {
		const key = crypto.randomUUID();

		focusKey.current = key;
		setRows((current) => [...current, { key, name: '', kind: 'page', deleted: false }]);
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
		setRows((current) =>
			current.flatMap((row) => {
				if (row.key !== key) return [row];

				const was = stored.find((screen) => row.id !== undefined && screen.id === row.id);

				return was ? [{ ...row, name: was.name, kind: was.kind, deleted: true }] : [];
			})
		);
	}

	function restore(key: string) {
		setRows((current) => current.map((row) => (row.key === key ? { ...row, deleted: false } : row)));
	}

	return { rows, focusKey, addRow, move, change, remove, restore };
}
