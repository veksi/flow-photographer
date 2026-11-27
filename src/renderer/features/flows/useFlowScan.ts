import { useQueryClient } from '@tanstack/react-query';
import type { FlowList, Project, ScanEvent } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, useFlows, useScan } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';

/** A project's flow list (or why it couldn't be loaded) and its scan, with the way to start one. */
export function useFlowScan(project: Project) {
	const bridge = useBridge();
	const client = useQueryClient();
	const { id } = project;
	const flows = useFlows(id);
	const list: FlowList | undefined = flows.data;
	const loadError = flows.isError && !list ? `Couldn't load the flows: ${errorText(flows.error)}` : null;
	const scan = useScan(id).data ?? null;
	const scanning = scan?.state === 'detecting' || scan?.state === 'scanning' || scan?.state === 'checking';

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

	return { list, loadError, scan, scanning, startScan };
}
