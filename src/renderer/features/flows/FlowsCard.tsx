import { useQueryClient } from '@tanstack/react-query';
import type { FlowEdit, Project, ScanEvent } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, useFlows, useScan } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Card, CardHead } from '../../ui/Card.tsx';
import { FlowItem } from './FlowItem.tsx';
import { ScanStatus } from './ScanStatus.tsx';

/**
 * The Flows card on the project page: scan, the project's flows and what to do with each.
 *
 * @param openFlows Flow ids shown expanded.
 * @param onToggle A flow was expanded or collapsed.
 * @param onEditFlow Open the flow editor; `null` for a new flow.
 */
export function FlowsCard({
	project,
	openFlows,
	onToggle,
	onEditFlow,
}: {
	project: Project;
	openFlows: ReadonlySet<string>;
	onToggle: (flowId: string, open: boolean) => void;
	onEditFlow: (flowId: string | null) => void;
}) {
	const bridge = useBridge();
	const client = useQueryClient();
	const { id } = project;
	const flows = useFlows(id);
	const list = flows.data;
	const scanEvent = useScan(id).data;
	// A list that can't be loaded is reported where scan problems are.
	const loadFailure: ScanEvent | null =
		flows.isError && !list
			? { projectId: id, state: 'failed', message: `Couldn't load the flows: ${errorText(flows.error)}` }
			: null;
	const scan = scanEvent ?? loadFailure;
	const scanning = scan?.state === 'scanning' || scan?.state === 'checking';

	const setScan = (state: ScanEvent['state'], message: string) =>
		client.setQueryData<ScanEvent>(keys.scan(id), { projectId: id, state, message });

	async function startScan() {
		setScan('scanning', 'Starting the scan…');
		try {
			await bridge.startScan(id);
		} catch (error) {
			setScan('failed', `Couldn't start the scan: ${errorText(error)}`);
		}
	}

	async function save(edits: FlowEdit[]) {
		try {
			const result = await bridge.saveFlows(id, edits);

			if (result.ok) client.setQueryData(keys.flows(id), result.list);
			else setScan('failed', Object.values(result.errors)[0] ?? 'The scan failed.');
		} catch (error) {
			setScan('failed', `Couldn't save the flows: ${errorText(error)}`);
		}
	}

	return (
		<Card>
			<CardHead>
				<h2>Flows</h2>
				<Button variant="ghost" disabled={scanning || !project.appRepo} onClick={() => void startScan()}>
					{list?.scannedAt ? 'Scan again' : 'Scan project'}
				</Button>
			</CardHead>
			<ScanStatus project={project} list={list} scan={scan} onCancel={() => void bridge.cancelScan()} />
			{!list ? (
				<p className="my-3.5 text-muted">Loading flows…</p>
			) : (
				<>
					{!list.flows.length && (
						<p className="my-3.5 text-muted">
							No flows yet. Scan the project to have Claude suggest them from the app repo, or add one yourself.
						</p>
					)}
					<div className="grid gap-1.5">
						{list.flows.map((flow) => (
							<FlowItem
								key={flow.id}
								flow={flow}
								list={list}
								open={openFlows.has(flow.id)}
								onToggle={(open) => onToggle(flow.id, open)}
								onSave={(edits) => void save(edits)}
								onEdit={() => onEditFlow(flow.id)}
							/>
						))}
					</div>
					<Button variant="ghost" onClick={() => onEditFlow(null)}>
						Add flow
					</Button>
				</>
			)}
		</Card>
	);
}
