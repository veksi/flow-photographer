import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CaptureScope, Flow, Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { CaptureStatus } from '../capture/CaptureStatus.tsx';
import { useCapture } from '../capture/useCapture.ts';
import { keys } from '../../lib/queries.ts';
import { Card } from '../../ui/Card.tsx';
import { Button } from '../../ui/Button.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { emptyFilter, type FlowFilter } from './flowFilter.ts';
import { liveScreens } from './FlowItem.tsx';
import { FlowsFilterBar } from './FlowsFilterBar.tsx';
import { FlowsTable } from './FlowsTable.tsx';
import { ScanStatus } from './ScanStatus.tsx';
import { useFlowScan } from './useFlowScan.ts';
import { useFlowsView } from './useFlowsView.ts';
import { useSetFlowState } from './useSetFlowState.ts';

const screenCount = (flows: Flow[]) => flows.reduce((sum, flow) => sum + liveScreens(flow).length, 0);

function Summary({ flows }: { flows: Flow[] }) {
	const screens = screenCount(flows);

	return (
		<span className="text-muted">{`${flows.length} active · ${screens} ${screens === 1 ? 'screen' : 'screens'}`}</span>
	);
}

/**
 * The Flows panel on the project page: the project's flows as a table, with the scan's progress and what to do with each flow.
 *
 * @param onEditFlow Open the flow editor; `null` for a new flow.
 * @param onTake Open the run sheet for a scope (a flow's camera button). `filtered` is true when the scope is the
 * matching screens of a flow that only partly matches.
 */
export function FlowsCard({
	project,
	onEditFlow,
	onTake,
}: {
	project: Project;
	onEditFlow: (flowId: string | null) => void;
	onTake: (scope: CaptureScope, filtered: boolean) => void;
}) {
	const bridge = useBridge();
	const { running } = useCapture(project);
	const client = useQueryClient();
	const { list, loadError, scan } = useFlowScan(project);
	const [saveError, setSaveError] = useState('');
	const { filter, setFilter, filtering, matches, counts, total } = useFlowsView(project);
	const { setFlowState } = useSetFlowState(project.id, {
		onSaved: (saved) => {
			client.setQueryData(keys.flows(project.id), saved);
			setSaveError('');
			// With no hidden flow left, Ignored and Deleted are no longer choices, so they leave the filter.
			if (saved.flows.every((flow) => flow.state === 'active')) {
				// Read what is stored now, not what this render had: the search box may have changed during the save.
				const current = client.getQueryData<FlowFilter>(keys.flowsFilter(project.id)) ?? emptyFilter;

				setFilter({
					...current,
					status: current.status.filter((choice) => choice !== 'ignored' && choice !== 'deleted'),
				});
			}
		},
		onFailed: setSaveError,
	});
	const active = list?.flows.filter((flow) => flow.state === 'active') ?? [];
	const largest = Math.max(0, ...matches.map(({ live }) => live));

	return (
		<Card aria-labelledby="flows-title" padding="list" className="grid gap-3">
			<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
				<div className="flex items-baseline gap-2.5">
					<h2 id="flows-title" className="m-0 text-[17px] font-medium">
						Flows
					</h2>
					{list && <Summary flows={active} />}
				</div>
				{!running && <ScanStatus project={project} list={list} scan={scan} onCancel={() => void bridge.cancelScan()} />}
				<CaptureStatus project={project} />
				<div className="flex items-center gap-2.5">
					<Button variant="secondary" size="small" onClick={() => onEditFlow(null)} disabled={!list}>
						<Icon name="plus" size={12} />
						Add flow
					</Button>
				</div>
			</div>
			{counts && list && list.flows.length > 0 && (
				<FlowsFilterBar
					filter={filter}
					counts={counts}
					hasFigmaPage={project.figmaPage !== null}
					summary={
						filtering
							? { flows: matches.length, total, screens: matches.reduce((sum, { screens }) => sum + screens.length, 0) }
							: null
					}
					onChange={setFilter}
				/>
			)}
			{saveError && <Notice>{saveError}</Notice>}
			{loadError ? (
				<Notice>{loadError}</Notice>
			) : !list ? (
				<p className="m-0 text-muted">Loading flows…</p>
			) : !matches.length ? (
				filtering ? (
					<div className="flex flex-wrap items-center gap-3">
						<p className="m-0 text-muted">No flows match these filters.</p>
						<Button variant="secondary" size="small" onClick={() => setFilter(emptyFilter)}>
							Clear filters
						</Button>
					</div>
				) : (
					<p className="m-0 text-muted">
						{list.flows.length > active.length
							? 'No active flows. Choose Ignored or Deleted under Status to bring one back.'
							: 'No flows yet. Scan the project to have Claude suggest them from the app repo, or add one yourself.'}
					</p>
				)
			) : (
				<FlowsTable
					matches={matches}
					max={largest}
					scannedAt={list.scannedAt}
					taking={running}
					onTake={({ flow, screens, live }) =>
						screens.length < live
							? onTake(
									{ kind: 'screens', screens: screens.map((screen) => ({ flowId: flow.id, screenId: screen.id })) },
									true
								)
							: onTake({ kind: 'flows', flowIds: [flow.id] }, false)
					}
					onEdit={(flow) => onEditFlow(flow.id)}
					onSetState={(flow, state) => void setFlowState(flow, state)}
				/>
			)}
		</Card>
	);
}
