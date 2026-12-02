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
import { Segmented } from '../../ui/Segmented.tsx';
import { liveScreens } from './FlowItem.tsx';
import { FlowsTable } from './FlowsTable.tsx';
import { ScanStatus } from './ScanStatus.tsx';
import { useFlowScan } from './useFlowScan.ts';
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
				<FlowsTable
					flows={shown}
					max={largest}
					scannedAt={list.scannedAt}
					taking={running}
					onTake={(flow) => onTake({ kind: 'flows', flowIds: [flow.id] })}
					onEdit={(flow) => onEditFlow(flow.id)}
					onSetState={(flow, state) => void setFlowState(flow, state)}
				/>
			)}
		</Card>
	);
}
