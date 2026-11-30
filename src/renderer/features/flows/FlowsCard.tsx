import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CaptureScope, Flow, Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { CaptureStatus } from '../capture/CaptureStatus.tsx';
import { useCapture } from '../capture/useCapture.ts';
import { keys } from '../../lib/queries.ts';
import { Caption } from '../../ui/Caption.tsx';
import { Card } from '../../ui/Card.tsx';
import { Button } from '../../ui/Button.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { FlowItem, flowColumns, liveScreens } from './FlowItem.tsx';
import { ScanStatus } from './ScanStatus.tsx';
import { useFlowScan } from './useFlowScan.ts';
import { useSetFlowState } from './useSetFlowState.ts';

const columnHeads = ['Flow', 'Starts', 'Screens', 'Status'];

const screenCount = (flows: Flow[]) => flows.reduce((sum, flow) => sum + liveScreens(flow).length, 0);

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
 * @param onTake Open the run sheet for a scope (a flow's camera button).
 */
export function FlowsCard({
	project,
	onEditFlow,
	onTake,
}: {
	project: Project;
	onEditFlow: (flowId: string | null) => void;
	onTake: (scope: CaptureScope) => void;
}) {
	const bridge = useBridge();
	const { running } = useCapture(project);
	const client = useQueryClient();
	const { list, loadError, scan } = useFlowScan(project);
	const [saveError, setSaveError] = useState('');
	const [show, setShow] = useState<'active' | 'hidden'>('active');
	const { setFlowState } = useSetFlowState(project.id, {
		onSaved: (saved) => {
			client.setQueryData(keys.flows(project.id), saved);
			setSaveError('');
			// The switch goes away with the last hidden flow, so the next one starts on Active.
			if (saved.flows.every((flow) => flow.state === 'active')) setShow('active');
		},
		onFailed: setSaveError,
	});
	const active = list?.flows.filter((flow) => flow.state === 'active') ?? [];
	const hidden = list?.flows.filter((flow) => flow.state !== 'active') ?? [];
	// With nothing hidden there is no switch, so the panel is on Active whatever the switch was set to.
	const shown = show === 'hidden' && hidden.length ? hidden : active;
	const largest = Math.max(0, ...shown.map((flow) => liveScreens(flow).length));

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
					{hidden.length > 0 && (
						<Segmented
							label="Show"
							size="small"
							options={[
								{ value: 'active', label: 'Active' },
								{ value: 'hidden', label: `Hidden · ${hidden.length}` },
							]}
							value={shown === hidden ? 'hidden' : 'active'}
							onChange={setShow}
						/>
					)}
					<Button variant="secondary" size="small" onClick={() => onEditFlow(null)} disabled={!list}>
						<Icon name="plus" size={12} />
						Add flow
					</Button>
				</div>
			</div>
			{saveError && <Notice>{saveError}</Notice>}
			{loadError ? (
				<Notice>{loadError}</Notice>
			) : !list ? (
				<p className="m-0 text-muted">Loading flows…</p>
			) : !shown.length ? (
				<p className="m-0 text-muted">
					{hidden.length
						? 'No active flows. Switch to Hidden to bring one back.'
						: 'No flows yet. Scan the project to have Claude suggest them from the app repo, or add one yourself.'}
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
							{shown.map((flow) => (
								<FlowItem
									key={flow.id}
									flow={flow}
									max={largest}
									scannedAt={list.scannedAt}
									taking={running}
									onTake={() => onTake({ kind: 'flows', flowIds: [flow.id] })}
									onEdit={() => onEditFlow(flow.id)}
									onIgnore={() => void setFlowState(flow, 'ignored')}
									onDelete={() => void setFlowState(flow, 'deleted')}
									onRestore={() => void setFlowState(flow, 'active')}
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
