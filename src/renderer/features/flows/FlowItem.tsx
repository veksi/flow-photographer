import type { Access, Flow } from '../../../shared/types.ts';
import { Icon } from '../../ui/Icon.tsx';
import { Pill } from '../../ui/Pill.tsx';
import { accessLabels } from './accessLabels.ts';
import { screensSummary } from './screensSummary.ts';

/** The columns of the flows table: Flow, Starts, Screens, Status and the actions. */
export const flowColumns =
	'grid grid-cols-[minmax(0,2.6fr)_minmax(0,1.2fr)_minmax(0,2.3fr)_minmax(0,1.9fr)_72px] gap-4';

const accessTone = { 'logged-in': 'info', 'logged-out': 'out', unknown: 'neutral' } as const satisfies Record<
	Access,
	string
>;

const iconButton =
	'grid size-8 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-soft hover:bg-card-on focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/**
 * One flow as a row of the flows table.
 *
 * @param max The screen count of the largest flow, for the length of the bars.
 * @param onEdit Open the flow in the editor.
 * @param onDelete Delete the flow, after asking.
 */
export function FlowItem({
	flow,
	max,
	onEdit,
	onDelete,
}: {
	flow: Flow;
	max: number;
	onEdit: () => void;
	onDelete: () => void;
}) {
	const { total, split, pagePct, statePct } = screensSummary(flow.screens, max);

	return (
		<div role="row" className={`${flowColumns} items-center border-t border-row-line px-2.5 py-3`}>
			<div role="cell" className="flex min-w-0 items-center gap-3">
				<span
					aria-hidden="true"
					className="grid size-[34px] flex-none place-items-center rounded-[9px] border border-avatar-line bg-avatar-bg text-[13px] font-bold text-soft"
				>
					{(Array.from(flow.name)[0] ?? '').toUpperCase()}
				</span>
				<div className="grid min-w-0">
					<button
						type="button"
						onClick={onEdit}
						className="cursor-pointer truncate border-0 bg-transparent p-0 text-left font-medium text-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
					>
						{flow.name}
					</button>
					<span className="truncate font-mono text-xs leading-4 text-muted">{flow.start}</span>
				</div>
			</div>
			<div role="cell">
				<Pill tone={accessTone[flow.access]} dashed={flow.access === 'unknown'}>
					{accessLabels[flow.access]}
				</Pill>
			</div>
			<div role="cell" className="grid min-w-0 gap-1.5">
				<div className="flex flex-wrap items-baseline gap-x-1.5">
					<span className="font-medium whitespace-nowrap tabular-nums">{total}</span>
					<span className="text-xs whitespace-nowrap text-muted">{split}</span>
				</div>
				<div aria-hidden="true" className="flex h-1 max-w-[180px] overflow-hidden rounded-[2px] bg-track">
					<span className="bg-page-bar" style={{ width: `${pagePct}%` }} />
					<span className="bg-state-bar" style={{ width: `${statePct}%` }} />
				</div>
			</div>
			<div role="cell">
				{flow.missing ? (
					<Pill tone="warn" dot>
						Not found in last scan
					</Pill>
				) : (
					<Pill tone="ok" dot>
						Ready
					</Pill>
				)}
			</div>
			<div role="cell" className="flex justify-end gap-0.5">
				<button type="button" aria-label="Edit flow" onClick={onEdit} className={iconButton}>
					<Icon name="edit" size={15} />
				</button>
				<button type="button" aria-label="Delete flow" onClick={onDelete} className={iconButton}>
					<Icon name="trash" size={15} />
				</button>
			</div>
		</div>
	);
}
