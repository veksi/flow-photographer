import type { ReactNode } from 'react';
import { Button } from '../../ui/Button.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { screenChange } from '../../../shared/changes.ts';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type { CaptureRecord, OutdatedReport, ScreenKind, Variants } from '../../../shared/types.ts';
import { Pill } from '../../ui/Pill.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { TextInput } from '../../ui/TextInput.tsx';
import { captureStatus } from '../capture/captureStatus.ts';
import { ScreenMarks } from '../capture/ScreenMarks.tsx';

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

				const saved =
					flowId !== undefined && row.id !== undefined
						? { flowId, screenId: row.id, storeKey: screenStoreKey(flowId, row.id) }
						: null;
				const status = saved ? captureStatus(record, saved) : null;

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
							{(row.missing || status) && (
								<span className="ml-2.5 flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1">
									{row.missing && (
										<Pill tone="warn" dot>
											Not found in last scan
										</Pill>
									)}
									{status && (
										<>
											{status.tone === 'neutral' ? (
												<Pill tone="neutral">{status.label}</Pill>
											) : (
												<button
													type="button"
													onClick={() => row.id !== undefined && onView(row.id)}
													className="cursor-pointer rounded-full border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
												>
													<Pill tone={status.tone} dot>
														{status.label}
													</Pill>
												</button>
											)}
											{status.detail && (
												<span title={status.detail} className="min-w-0 truncate text-xs text-muted">
													{status.detail}
												</span>
											)}
											{saved && (
												<ScreenMarks
													change={screenChange(record?.screens[saved.storeKey]?.captures ?? {}, variants)}
													outdated={outdated?.screens[saved.storeKey]}
													onOpenChange={() => onOpenChange(saved.screenId)}
												/>
											)}
										</>
									)}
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
							{saved && trailing?.(saved.screenId)}
						</span>
					</li>
				);
			})}
		</ol>
	);
}
