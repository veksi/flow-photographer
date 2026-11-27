import { useRef, useState } from 'react';
import type { FlowEdit } from '../../../shared/types.ts';
import type { ScreenRow } from './ScreenRows.tsx';

/** The flow editor's screens in order: the rows, and what the designer does with them. A row added by hand takes the focus. */
export function useScreenRows(initial: FlowEdit['screens']) {
	const [rows, setRows] = useState<ScreenRow[]>(() =>
		initial.map((screen) => ({ ...screen, key: crypto.randomUUID() }))
	);
	const focusKey = useRef<string | null>(null);

	function addRow() {
		const key = crypto.randomUUID();

		focusKey.current = key;
		setRows((current) => [...current, { key, name: '', kind: 'page' }]);
	}

	function move(index: number, by: -1 | 1) {
		setRows((current) => {
			const next = [...current];
			const a = next[index];
			const b = next[index + by];

			if (!a || !b) return current;
			next[index] = b;
			next[index + by] = a;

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
