import { Icon } from '../../ui/Icon.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import type { KindFilter } from './filterScreens.ts';

const kindOptions: { value: KindFilter; label: string }[] = [
	{ value: 'all', label: 'All' },
	{ value: 'page', label: 'Pages' },
	{ value: 'state', label: 'States' },
];

/** The Screens panel's heading with the count, and the filter: a name box and the page, state and deleted choice. */
export function ScreensFilterBar({
	titleId,
	total,
	split,
	text,
	kind,
	deletedCount,
	onFilter,
}: {
	titleId: string;
	total: string;
	split: string;
	text: string;
	kind: KindFilter;
	deletedCount: number;
	onFilter: (text: string, kind: KindFilter) => void;
}) {
	const options = deletedCount
		? [...kindOptions, { value: 'deleted' as const, label: `Deleted · ${deletedCount}` }]
		: kindOptions;

	return (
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
						onChange={(event) => onFilter(event.target.value, kind)}
						// Enter would submit the editor's form.
						onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
						className="w-36 border-none bg-transparent text-[13px] text-text outline-none placeholder:text-muted"
					/>
				</label>
				<Segmented label="Show" size="small" options={options} value={kind} onChange={(next) => onFilter(text, next)} />
			</div>
		</div>
	);
}
