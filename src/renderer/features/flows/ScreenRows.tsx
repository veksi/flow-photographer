import type { ReactNode } from 'react';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type { CaptureRecord, OutdatedReport, ScreenKind, Variants } from '../../../shared/types.ts';
import { Segmented } from '../../ui/Segmented.tsx';
import { DeletedScreenRow } from './DeletedScreenRow.tsx';
import type { ScreenRow } from './screenRow.ts';
import { ScreenNameInput } from './ScreenNameInput.tsx';
import { ScreenRowButtons } from './ScreenRowButtons.tsx';
import { ScreenRowStatus } from './ScreenRowStatus.tsx';

const kindOptions: { value: ScreenKind; label: string }[] = [
	{ value: 'page', label: 'Page' },
	{ value: 'state', label: 'State' },
];

/**
 * The editor's screens in order: the number, a name with what the last run did to it, page or state, and take, move up, move down and remove. Take and the status are for a saved screen only; a status that is not "Not tried" opens the screen's viewer. Only the rows in `visible` are shown, but they keep their number and move among the visible rows. The number counts only the rows that are not deleted. A deleted row has its name as text and a Restore button instead.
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
	flowId,
	record,
	variants,
	outdated,
	onView,
	onOpenChange,
	trailing,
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
	/** The flow's id; missing while the flow is not saved, and then no row has a status. */
	flowId: string | undefined;
	/** What the project's runs have taken so far. */
	record: CaptureRecord | undefined;
	/** The project's variants; captures of others are left out of the marks. */
	variants: Variants;
	/** Which screenshots no longer match the code. */
	outdated: OutdatedReport | undefined;
	/** Open the viewer of the saved screen with this id. */
	onView: (screenId: string) => void;
	/** Open what changed on the saved screen with this id. */
	onOpenChange: (screenId: string) => void;
	/** Extra actions at the end of a saved, live row's buttons. */
	trailing?: (screenId: string) => ReactNode;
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
						<DeletedScreenRow key={row.key} name={row.name} kind={row.kind} onRestore={() => onRestore(row.key)} />
					);
				}

				const saved =
					flowId !== undefined && row.id !== undefined
						? { flowId, screenId: row.id, storeKey: screenStoreKey(flowId, row.id) }
						: null;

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
							<ScreenNameInput
								rowKey={row.key}
								name={row.name}
								invalid={invalid.has(row.key)}
								focusRef={focusKey}
								onChange={(name) => onChange(row.key, { name })}
							/>
							<ScreenRowStatus
								missing={row.missing === true}
								saved={saved}
								record={record}
								variants={variants}
								outdated={outdated}
								onView={onView}
								onOpenChange={onOpenChange}
							/>
						</div>
						<Segmented
							label="Page or state"
							size="small"
							options={kindOptions}
							value={row.kind}
							onChange={(kind) => onChange(row.key, { kind })}
						/>
						<ScreenRowButtons
							canTake={row.id !== undefined}
							takeDisabled={takeDisabled}
							onTake={() => row.id !== undefined && onTake(row.id)}
							onUp={above === undefined ? undefined : () => onMove(index, above)}
							onDown={below === undefined ? undefined : () => onMove(index, below)}
							onRemove={() => onRemove(row.key)}
						>
							{saved && trailing?.(saved.screenId)}
						</ScreenRowButtons>
					</li>
				);
			})}
		</ol>
	);
}
