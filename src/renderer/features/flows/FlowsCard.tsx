import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Flow, Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys } from '../../lib/queries.ts';
import { Caption } from '../../ui/Caption.tsx';
import { Card } from '../../ui/Card.tsx';
import { Button } from '../../ui/Button.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { FlowItem, flowColumns } from './FlowItem.tsx';
import { ScanStatus } from './ScanStatus.tsx';
import { useDeleteFlow } from './useDeleteFlow.ts';
import { useFlowScan } from './useFlowScan.ts';

const columnHeads = ['Flow', 'Starts', 'Screens', 'Status'];

/** The screens of a flow that were not deleted. */
const liveScreens = (flow: Flow) => flow.screens.filter((screen) => !screen.deleted).length;
const screenCount = (flows: Flow[]) => flows.reduce((sum, flow) => sum + liveScreens(flow), 0);

function Summary({ flows }: { flows: Flow[] }) {
	const screens = screenCount(flows);

	return (
		<span className="text-muted">{`${flows.length} active · ${screens} ${screens === 1 ? 'screen' : 'screens'}`}</span>
	);
}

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
 * The Flows panel on the project page: the project's flows as a table, with the scan's progress and what to do with each flow.
 *
 * @param onEditFlow Open the flow editor; `null` for a new flow.
 */
export function FlowsCard({ project, onEditFlow }: { project: Project; onEditFlow: (flowId: string | null) => void }) {
	const bridge = useBridge();
	const client = useQueryClient();
	const { list, loadError, scan } = useFlowScan(project);
	const [deleteError, setDeleteError] = useState('');
	const { deleteFlow } = useDeleteFlow(project.id, {
		onDeleted: (saved) => {
			client.setQueryData(keys.flows(project.id), saved);
			setDeleteError('');
		},
		onFailed: setDeleteError,
	});
	const active = list?.flows.filter((flow) => flow.state === 'active') ?? [];
	const largest = Math.max(0, ...active.map(liveScreens));

	return (
		<Card aria-labelledby="flows-title" padding="list" className="grid gap-3">
			<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
				<div className="flex items-baseline gap-2.5">
					<h2 id="flows-title" className="m-0 text-[17px] font-medium">
						Flows
					</h2>
					{list && <Summary flows={active} />}
				</div>
				<ScanStatus project={project} list={list} scan={scan} onCancel={() => void bridge.cancelScan()} />
				<Button variant="secondary" size="small" onClick={() => onEditFlow(null)} disabled={!list}>
					<Icon name="plus" size={12} />
					Add flow
				</Button>
			</div>
			{deleteError && <Notice>{deleteError}</Notice>}
			{loadError ? (
				<Notice>{loadError}</Notice>
			) : !list ? (
				<p className="m-0 text-muted">Loading flows…</p>
			) : !active.length ? (
				<p className="m-0 text-muted">
					No flows yet. Scan the project to have Claude suggest them from the app repo, or add one yourself.
				</p>
			) : (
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
							{active.map((flow) => (
								<FlowItem
									key={flow.id}
									flow={flow}
									max={largest}
									onEdit={() => onEditFlow(flow.id)}
									onDelete={() => void deleteFlow(list.flows, flow)}
								/>
							))}
						</div>
					</div>
					<Legend />
				</>
			)}
		</Card>
	);
}
