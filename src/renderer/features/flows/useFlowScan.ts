import { useQueryClient } from '@tanstack/react-query';
import type { FlowEdit, FlowList, Project, ScanEvent } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, useFlows, useScan } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';

/** A project's flow list and scan, and what to do with them: start a scan, or save an edited list. */
export function useFlowScan(project: Project) {
	const bridge = useBridge();
	const client = useQueryClient();
	const { id } = project;
	const flows = useFlows(id);
	const list: FlowList | undefined = flows.data;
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

	return { list, scan, scanning, startScan, save };
}
