import { Icon } from '../../ui/Icon.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { Pill } from '../../ui/Pill.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { TextInput } from '../../ui/TextInput.tsx';

/** A screen being edited. `key` identifies the row while it moves; `id` is missing for a screen the designer added. */
export interface ScreenRow {
	key: string;
	id?: string;
	name: string;
	kind: 'page' | 'state';
	/** The last scan did not find this screen. */
	missing?: boolean;
}

const kindOptions = [
	{ value: 'page', label: 'Page' },
	{ value: 'state', label: 'State' },
] as const;

/**
 * The editor's screens in order: a drag handle (decoration), the number, a name, page or state, and move up, move down
 * and remove. Only the rows in `visible` are shown, but they keep their number and move among the visible rows.
 */
export function ScreenRows({
	rows,
	visible,
	invalid,
	focusKey,
	onChange,
	onMove,
	onRemove,
}: {
	rows: ScreenRow[];
	/** Keys of the rows to show. */
	visible: ReadonlySet<string>;
	/** Keys of the rows the last save refused. */
	invalid: ReadonlySet<string>;
	/** The row whose name takes the focus when it appears. */
	focusKey: { current: string | null };
	onChange: (key: string, change: Partial<Pick<ScreenRow, 'name' | 'kind'>>) => void;
	/** Puts the row at index `from` at index `to` of the whole list. */
	onMove: (from: number, to: number) => void;
	onRemove: (key: string) => void;
}) {
	const shown = rows.flatMap((row, index) => (visible.has(row.key) ? [index] : []));

	return (
		<ol className="m-0 grid list-none p-0">
			{shown.map((index, place) => {
				const row = rows[index];
				const above = shown[place - 1];
				const below = shown[place + 1];

				if (!row) return null;

				return (
					<li
						key={row.key}
						className={`flex items-center gap-3 rounded-[10px] border-t border-row-line px-1.5 py-2 first:border-t-transparent ${invalid.has(row.key) ? 'bg-bad-bg/35' : ''}`}
					>
						<span aria-hidden="true" className="grid w-[18px] place-items-center text-faint">
							<Icon name="drag" />
						</span>
						<span className="w-[26px] text-xs text-faint tabular-nums">{index + 1}</span>
						<span
							aria-hidden="true"
							className={`size-2 flex-none ${row.kind === 'state' ? 'rounded-[2px] bg-state-bar' : 'rounded-full bg-page-bar'}`}
						/>
						<div className="grid min-w-0 flex-1 justify-items-start gap-0.5">
							<TextInput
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
								variant="inline"
								className="w-full"
							/>
							{row.missing && (
								<span className="ml-2.5">
									<Pill tone="warn" dot>
										Not found in last scan
									</Pill>
								</span>
							)}
						</div>
						<Segmented
							label="Page or state"
							size="small"
							options={[...kindOptions]}
							value={row.kind}
							onChange={(kind) => onChange(row.key, { kind })}
						/>
						<span className="flex gap-0.5">
							<IconButton
								aria-label="Move up"
								icon="chevronUp"
								iconSize={12}
								size="small"
								disabled={above === undefined}
								onClick={() => above !== undefined && onMove(index, above)}
							/>
							<IconButton
								aria-label="Move down"
								icon="chevronDown"
								iconSize={12}
								size="small"
								disabled={below === undefined}
								onClick={() => below !== undefined && onMove(index, below)}
							/>
							<IconButton aria-label="Remove screen" icon="trash" size="small" onClick={() => onRemove(row.key)} />
						</span>
					</li>
				);
			})}
		</ol>
	);
}
