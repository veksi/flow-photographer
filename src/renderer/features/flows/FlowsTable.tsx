import type { Flow, FlowState } from '../../../shared/types.ts';
import { Caption } from '../../ui/Caption.tsx';
import type { FlowMatch } from './flowFilter.ts';
import { FlowItem, flowColumns } from './FlowItem.tsx';

const columnHeads = ['Flow', 'Starts', 'Screens', 'Status'];

function Legend() {
	return (
		<div className="flex flex-wrap items-center gap-4 border-t border-row-line px-2.5 pt-2.5 pb-2 text-xs text-muted">
			<span className="inline-flex items-center gap-1.5">
				<span aria-hidden="true" className="h-1 w-2.5 rounded-[2px] bg-page-bar" />
				Pages
			</span>
			<span className="inline-flex items-center gap-1.5">
				<span aria-hidden="true" className="h-1 w-2.5 rounded-[2px] bg-state-bar" />
				States (modals, errors, empty lists)
			</span>
		</div>
	);
}

/**
 * The flows as a table, one row each, with a legend under it.
 *
 * @param matches The flows to show, each with the screens of it that match the filter.
 * @param max The most live screens any shown flow has, which scales the bars.
 * @param taking A run is going.
 */
export function FlowsTable({
	matches,
	max,
	scannedAt,
	taking,
	onTake,
	onEdit,
	onSetState,
}: {
	matches: FlowMatch[];
	max: number;
	scannedAt: string | null;
	taking: boolean;
	onTake: (flow: Flow) => void;
	onEdit: (flow: Flow) => void;
	onSetState: (flow: Flow, state: FlowState) => void;
}) {
	return (
		<>
			<div className="overflow-x-auto">
				<div role="table" aria-label="Flows" className="min-w-[800px]">
					<div role="row" className={`${flowColumns} px-2.5 py-2`}>
						{columnHeads.map((name) => (
							<Caption key={name} as="span" role="columnheader">
								{name}
							</Caption>
						))}
						<span role="columnheader" className="sr-only">
							Actions
						</span>
					</div>
					{matches.map(({ flow, screens, live }) => (
						<FlowItem
							key={flow.id}
							flow={flow}
							matching={screens.length}
							live={live}
							max={max}
							scannedAt={scannedAt}
							taking={taking}
							onTake={() => onTake(flow)}
							onEdit={() => onEdit(flow)}
							onIgnore={() => onSetState(flow, 'ignored')}
							onDelete={() => onSetState(flow, 'deleted')}
							onRestore={() => onSetState(flow, 'active')}
						/>
					))}
				</div>
			</div>
			<Legend />
		</>
	);
}
