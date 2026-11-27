import { Button } from '../../ui/Button.tsx';
import { Select } from '../../ui/Select.tsx';

/** A screen being edited. `key` identifies the row while it moves; `id` is missing for a screen the designer added. */
export interface ScreenRow {
	key: string;
	id?: string;
	name: string;
	kind: 'page' | 'state';
}

/** The editor's screens in order: a name, page or state, and move up, move down and remove. */
export function ScreenRows({
	rows,
	invalid,
	focusKey,
	onChange,
	onMove,
	onRemove,
}: {
	rows: ScreenRow[];
	/** Keys of the rows the last save refused. */
	invalid: ReadonlySet<string>;
	/** The row whose name takes the focus when it appears. */
	focusKey: { current: string | null };
	onChange: (key: string, change: Partial<Pick<ScreenRow, 'name' | 'kind'>>) => void;
	onMove: (index: number, by: -1 | 1) => void;
	onRemove: (key: string) => void;
}) {
	return (
		<ol className="m-0 grid gap-1.5 pl-6">
			{rows.map((row, index) => (
				<li key={row.key} className="flex items-center gap-1.5">
					<input
						ref={(input) => {
							if (input && focusKey.current === row.key) {
								focusKey.current = null;
								input.focus();
							}
						}}
						value={row.name}
						placeholder="Screen name"
						aria-label="Screen name"
						aria-invalid={invalid.has(row.key) || undefined}
						onChange={(event) => onChange(row.key, { name: event.target.value })}
						className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-2.5 py-[5px] text-text aria-invalid:border-bad"
					/>
					<Select
						aria-label="Page or state"
						value={row.kind}
						onChange={(event) => onChange(row.key, { kind: event.target.value === 'state' ? 'state' : 'page' })}
					>
						<option value="page">Page</option>
						<option value="state">State</option>
					</Select>
					<Button
						variant="ghost"
						size="small"
						aria-label="Move up"
						disabled={index === 0}
						onClick={() => onMove(index, -1)}
					>
						↑
					</Button>
					<Button
						variant="ghost"
						size="small"
						aria-label="Move down"
						disabled={index === rows.length - 1}
						onClick={() => onMove(index, 1)}
					>
						↓
					</Button>
					<Button variant="ghost" size="small" aria-label="Remove screen" onClick={() => onRemove(row.key)}>
						✕
					</Button>
				</li>
			))}
		</ol>
	);
}
