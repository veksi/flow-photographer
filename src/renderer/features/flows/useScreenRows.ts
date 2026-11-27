import { useRef, useState } from 'react';
import type { FlowEdit } from '../../../shared/types.ts';
import type { ScreenRow } from './ScreenRows.tsx';

/** The flow editor's screens in order: the rows (with the ids of those the last scan did not find in `missing`), and what the designer does with them. A row added by hand takes the focus. */
export function useScreenRows(initial: FlowEdit['screens'], missing: ReadonlySet<string>) {
	const [rows, setRows] = useState<ScreenRow[]>(() =>
		initial.map((screen) => ({
			...screen,
			key: crypto.randomUUID(),
			...(screen.id !== undefined && missing.has(screen.id) && { missing: true }),
		}))
	);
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
		setRows((current) => current.filter((row) => row.key !== key));
	}

	return { rows, focusKey, addRow, move, change, remove };
}
