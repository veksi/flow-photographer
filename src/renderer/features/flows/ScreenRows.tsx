import { Button } from '../../ui/Button.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import type { ScreenKind } from '../../../shared/types.ts';
import { Pill } from '../../ui/Pill.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { TextInput } from '../../ui/TextInput.tsx';

/** A screen being edited. `key` identifies the row while it moves; `id` is missing for a screen the designer added. */
export interface ScreenRow {
	key: string;
	id?: string;
	name: string;
	kind: ScreenKind;
	/** Taken out of the flow: shown only under Deleted, with a Restore button. */
	deleted: boolean;
	/** The last scan did not find this screen. */
	missing?: boolean;
}

const kindOptions: { value: ScreenKind; label: string }[] = [
	{ value: 'page', label: 'Page' },
	{ value: 'state', label: 'State' },
];

/**
 * The editor's screens in order: the number, a name, page or state, and take, move up, move down and remove. Take is for a saved screen only. Only the rows in `visible` are shown, but they keep their number and move among the visible rows. The number counts only the rows that are not deleted. A deleted row has its name as text and a Restore button instead.
 */
export function ScreenRows({
	rows,
	visible,
	invalid,
	focusKey,
	onChange,
	onMove,
	onRemove,
	onRestore,
	onTake,
	takeDisabled,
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
	onRestore: (key: string) => void;
	/** Take the saved screen with this id. Rows the designer has not saved yet have no button. */
	onTake: (screenId: string) => void;
	/** A run is going. */
	takeDisabled: boolean;
}) {
	const numbers = rows.reduce<number[]>(
		(all, row, index) => [...all, (all[index - 1] ?? 0) + (row.deleted ? 0 : 1)],
		[]
	);
	const shown = rows.flatMap((row, index) => (visible.has(row.key) ? [index] : []));

	return (
		<ol className="m-0 grid list-none p-0">
			{shown.map((index, place) => {
				const row = rows[index];
				const above = shown[place - 1];
				const below = shown[place + 1];

				if (!row) return null;

				if (row.deleted) {
					return (
						<li
							key={row.key}
							className="flex items-center gap-3 rounded-[10px] border-t border-row-line px-1.5 py-2 first:border-t-transparent"
						>
							<span className="w-[26px]" />
							<span
								aria-hidden="true"
								className={`size-2 flex-none opacity-50 ${row.kind === 'state' ? 'rounded-[2px] bg-state-bar' : 'rounded-full bg-page-bar'}`}
							/>
							<span className="min-w-0 flex-1 truncate px-2.5 text-muted">{row.name}</span>
							<Button variant="secondary" size="small" onClick={() => onRestore(row.key)}>
								Restore
							</Button>
						</li>
					);
				}

				return (
					<li
						key={row.key}
						className={`flex items-center gap-3 rounded-[10px] border-t border-row-line px-1.5 py-2 first:border-t-transparent ${invalid.has(row.key) ? 'bg-bad-bg/35' : ''}`}
					>
						<span className="w-[26px] text-xs text-faint tabular-nums">{numbers[index]}</span>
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
							options={kindOptions}
							value={row.kind}
							onChange={(kind) => onChange(row.key, { kind })}
						/>
						<span className="flex gap-0.5">
							{row.id !== undefined && (
								<IconButton
									aria-label="Take this screen"
									icon="camera"
									iconSize={16}
									size="small"
									disabled={takeDisabled}
									onClick={() => row.id !== undefined && onTake(row.id)}
								/>
							)}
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
