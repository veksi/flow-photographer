import { useId, useState, type ReactNode } from 'react';
import type { CaptureRecord, OutdatedReport, Variants } from '../../../shared/types.ts';
import { Card } from '../../ui/Card.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { filterScreens, type KindFilter } from './filterScreens.ts';
import { ScreenRows, type ScreenRow } from './ScreenRows.tsx';
import { screensSummary } from './screensSummary.ts';

const kindOptions: { value: KindFilter; label: string }[] = [
	{ value: 'all', label: 'All' },
	{ value: 'page', label: 'Pages' },
	{ value: 'state', label: 'States' },
];

/**
 * The editor's Screens panel: a count, a filter (by name, and by page, state or deleted), the rows, and "Add screen". The
 * filter only hides rows; the editor still saves them all. "Deleted · N" is offered only while the flow has deleted screens.
 */
export function ScreensPanel({
	rows,
	invalid,
	formError,
	focusKey,
	onAdd,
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
	invalid: ReadonlySet<string>;
	formError: string;
	focusKey: { current: string | null };
	onAdd: () => void;
	onChange: (key: string, change: Partial<Pick<ScreenRow, 'name' | 'kind'>>) => void;
	onMove: (from: number, to: number) => void;
	onRemove: (key: string) => void;
	onRestore: (key: string) => void;
	onTake: (screenId: string) => void;
	takeDisabled: boolean;
	flowId: string | undefined;
	record: CaptureRecord | undefined;
	variants: Variants;
	outdated: OutdatedReport | undefined;
	onView: (screenId: string) => void;
	onOpenChange: (screenId: string) => void;
	/** Extra actions at the end of a saved, live row's buttons. */
	trailing?: (screenId: string) => ReactNode;
}) {
	const titleId = useId();
	const [text, setText] = useState('');
	const [kind, setKind] = useState<KindFilter>('all');
	// Rows edited since the filter last changed stay visible, so a row doesn't vanish (and take the focus) as it is edited.
	const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set());
	const deleting = kind === 'deleted';
	const deletedCount = rows.filter((row) => row.deleted).length;
	// The rows of the current view: the deleted ones under Deleted, the others anywhere else.
	const inView = rows.filter((row) => row.deleted === deleting);
	const matching = filterScreens(rows, text, kind);
	const visible = new Set([...matching, ...[...pinned].filter((key) => inView.some((row) => row.key === key))]);
	const { total, split } = screensSummary(
		rows.filter((row) => !row.deleted),
		0
	);
	const options = deletedCount
		? [...kindOptions, { value: 'deleted' as const, label: `Deleted · ${deletedCount}` }]
		: kindOptions;

	function filter(nextText: string, nextKind: KindFilter) {
		setText(nextText);
		setKind(nextKind);
		setPinned(new Set());
	}

	function edit(key: string, change: Partial<Pick<ScreenRow, 'name' | 'kind'>>) {
		setPinned((current) => new Set(current).add(key));
		onChange(key, change);
	}

	// The last deleted screen is back, so there is nothing left to show under Deleted.
	function restore(key: string) {
		if (deleting && deletedCount === 1) filter(text, 'all');
		onRestore(key);
	}

	// A new row would be hidden by a filter it doesn't match.
	function add() {
		filter('', 'all');
		onAdd();
	}

	return (
		<Card aria-labelledby={titleId} padding="list" className="grid gap-3">
			<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
				<div className="flex items-baseline gap-2.5">
					<h2 id={titleId} className="m-0 text-[17px] font-medium">
						Screens, in order
					</h2>
					<span className="text-muted">{split ? `${total} · ${split}` : total}</span>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<label className="flex h-[34px] items-center gap-2 rounded-full focus-within:outline-2 focus-within:outline-focus border border-input-line bg-input px-3 text-muted">
						<Icon name="search" size={13} />
						<input
							type="search"
							value={text}
							placeholder="Filter screens"
							aria-label="Filter screens"
							onChange={(event) => filter(event.target.value, kind)}
							// Enter would submit the editor's form.
							onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
							className="w-36 border-none bg-transparent text-[13px] text-text outline-none placeholder:text-muted"
						/>
					</label>
					<Segmented label="Show" size="small" options={options} value={kind} onChange={(next) => filter(text, next)} />
				</div>
			</div>
			<ScreenRows
				rows={rows}
				visible={visible}
				invalid={invalid}
				focusKey={focusKey}
				onChange={edit}
				onMove={onMove}
				onRemove={onRemove}
				onRestore={restore}
				onTake={onTake}
				takeDisabled={takeDisabled}
				flowId={flowId}
				record={record}
				variants={variants}
				outdated={outdated}
				onView={onView}
				onOpenChange={onOpenChange}
				trailing={trailing}
			/>
			{formError && (
				<p role="alert" className="m-0 px-1.5 text-[13px] text-bad-fg">
					{formError}
				</p>
			)}
			{inView.length === 0 && !deleting && <p className="m-0 px-1.5 text-muted">No screens yet.</p>}
			{!deleting && (
				<button
					type="button"
					onClick={add}
					className="flex h-10 cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-dashed border-btn-line bg-transparent text-soft hover:bg-card-on focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
				>
					<Icon name="plus" />
					Add screen
				</button>
			)}
			{visible.size < inView.length && (
				<span className="px-1.5 text-[13px] text-muted">{`Showing ${visible.size} of ${inView.length}`}</span>
			)}
		</Card>
	);
}
