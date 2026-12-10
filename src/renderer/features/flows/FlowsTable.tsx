import type { Flow, FlowState } from '../../../shared/types.ts';
import { useRecipes } from '../../lib/queries.ts';
import { Caption } from '../../ui/Caption.tsx';
import { flowNeedsYou } from '../capture/needsYou.ts';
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
 * @param projectId The project, for its recipes: a flow with a step by hand carries the Needs you mark.
 * @param taking A run is going.
 */
export function FlowsTable({
	projectId,
	matches,
	max,
	scannedAt,
	taking,
	onTake,
	onEdit,
	onSetState,
}: {
	projectId: string;
	matches: FlowMatch[];
	max: number;
	scannedAt: string | null;
	taking: boolean;
	onTake: (match: FlowMatch) => void;
	onEdit: (flow: Flow) => void;
	onSetState: (flow: Flow, state: FlowState) => void;
}) {
	const book = useRecipes(projectId).data;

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
					{matches.map((match) => (
						<FlowItem
							key={match.flow.id}
							flow={match.flow}
							matching={match.screens.length}
							live={match.live}
							max={max}
							needsYou={flowNeedsYou(match.flow, book)}
							scannedAt={scannedAt}
							taking={taking}
							onTake={() => onTake(match)}
							onEdit={() => onEdit(match.flow)}
							onIgnore={() => onSetState(match.flow, 'ignored')}
							onDelete={() => onSetState(match.flow, 'deleted')}
							onRestore={() => onSetState(match.flow, 'active')}
						/>
					))}
				</div>
			</div>
			<Legend />
		</>
	);
}
