import type { Access, Flow } from '../../../shared/types.ts';
import { Button } from '../../ui/Button.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { Pill } from '../../ui/Pill.tsx';
import { accessLabels } from './accessLabels.ts';
import { flowStatus } from './flowStatus.ts';
import { screensSummary } from './screensSummary.ts';

/** The columns of the flows table: Flow, Starts, Screens, Status and the actions. */
export const flowColumns = 'grid grid-cols-[minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(0,2.6fr)_minmax(0,2fr)_152px] gap-4';

/** The screens of a flow that were not deleted. */
export const liveScreens = (flow: Flow) => flow.screens.filter((screen) => !screen.deleted);

const accessTone = { 'logged-in': 'info', 'logged-out': 'out', unknown: 'neutral' } as const satisfies Record<
	Access,
	string
>;

/**
 * One flow as a row of the flows table. An active flow can be edited, ignored and deleted; an ignored or deleted one is
 * muted, its name is plain text, and it can only be brought back.
 *
 * @param matching How many of the flow's live screens match the filter.
 * @param live How many live screens the flow has.
 * @param max The screen count of the largest flow, for the length of the bars.
 * @param needsYou A recipe of the flow has a step the designer does by hand.
 * @param scannedAt When the project was last scanned, for the "New" status.
 * @param taking A screenshot run is going, so the flow can't be taken now.
 * @param onTake Open the run sheet for this flow, or for its matching screens when only some match.
 * @param onEdit Open the flow in the editor.
 * @param onIgnore Hide the flow.
 * @param onDelete Delete the flow, after asking.
 * @param onRestore Make the flow active again.
 */
export function FlowItem({
	flow,
	matching,
	live,
	max,
	needsYou = false,
	scannedAt,
	taking,
	onTake,
	onEdit,
	onIgnore,
	onDelete,
	onRestore,
}: {
	flow: Flow;
	matching: number;
	live: number;
	max: number;
	needsYou?: boolean;
	scannedAt: string | null;
	taking: boolean;
	onTake: () => void;
	onEdit: () => void;
	onIgnore: () => void;
	onDelete: () => void;
	onRestore: () => void;
}) {
	const { total, split, pagePct, statePct } = screensSummary(liveScreens(flow), max);
	const status = flowStatus(flow, scannedAt);
	const active = flow.state === 'active';

	return (
		<div
			role="row"
			className={`${flowColumns} items-center border-t border-row-line px-2.5 py-3 ${active ? '' : 'text-muted'}`}
		>
			<div role="cell" className="flex min-w-0 items-center gap-3">
				<span
					aria-hidden="true"
					className="grid size-[34px] flex-none place-items-center rounded-[9px] border border-avatar-line bg-avatar-bg text-[13px] font-bold text-soft"
				>
					{(Array.from(flow.name)[0] ?? '').toUpperCase()}
				</span>
				<div className="grid min-w-0">
					{active ? (
						<button
							type="button"
							onClick={onEdit}
							className="cursor-pointer truncate border-0 bg-transparent p-0 text-left font-medium text-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
						>
							{flow.name}
						</button>
					) : (
						<span className="truncate font-medium">{flow.name}</span>
					)}
					<span className="truncate text-xs leading-4 text-muted">{flow.start}</span>
				</div>
			</div>
			<div role="cell" className="flex flex-wrap items-center gap-1.5">
				<Pill tone={accessTone[flow.access]} dashed={flow.access === 'unknown'}>
					{accessLabels[flow.access]}
				</Pill>
				{needsYou && <Pill tone="neutral">Needs you</Pill>}
			</div>
			<div role="cell" className="grid min-w-0 gap-1.5">
				<div className="flex items-baseline gap-x-1.5">
					<span className="flex-none font-medium whitespace-nowrap tabular-nums">{total}</span>
					{split && <span className="min-w-0 truncate text-xs text-muted">{split}</span>}
				</div>
				{matching < live && <span className="text-xs text-muted">{`${matching} of ${live} screens match`}</span>}
				<div aria-hidden="true" className="flex h-1 max-w-[180px] overflow-hidden rounded-[2px] bg-track">
					<span className="bg-page-bar" style={{ width: `${pagePct}%` }} />
					<span className="bg-state-bar" style={{ width: `${statePct}%` }} />
				</div>
			</div>
			<div role="cell">
				<Pill tone={status.tone} dot>
					{status.label}
				</Pill>
			</div>
			<div role="cell" className="flex justify-end gap-0.5">
				{active ? (
					<>
						<IconButton
							aria-label={
								matching < live
									? `Take the ${matching} matching ${matching === 1 ? 'screen' : 'screens'} of this flow`
									: 'Take screenshots of this flow'
							}
							icon="camera"
							iconSize={16}
							disabled={taking}
							onClick={onTake}
						/>
						<IconButton aria-label="Edit flow" icon="edit" iconSize={15} onClick={onEdit} />
						<IconButton aria-label="Ignore flow" icon="eyeOff" iconSize={15} onClick={onIgnore} />
						<IconButton aria-label="Delete flow" icon="trash" iconSize={15} onClick={onDelete} />
					</>
				) : (
					<Button variant="secondary" size="small" onClick={onRestore}>
						{flow.state === 'ignored' ? 'Include again' : 'Restore'}
					</Button>
				)}
			</div>
		</div>
	);
}
