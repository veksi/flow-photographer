import { useState } from 'react';
import type { Flow, FlowList } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { errorText } from '../../lib/text.ts';
import { toEdits } from './toEdits.ts';

/**
 * Deleting a flow of a project: asks first, then saves the flow list with the flow marked deleted. `onDeleted` gets the saved list;
 * `onFailed` gets why the flow is still there. `deleting` is true while the save runs.
 */
export function useDeleteFlow(
	projectId: string,
	{ onDeleted, onFailed }: { onDeleted: (list: FlowList) => void; onFailed: (message: string) => void }
) {
	const bridge = useBridge();
	const [deleting, setDeleting] = useState(false);

	/** @param flows The project's flows, `flow` among them. */
	async function deleteFlow(flows: Flow[], flow: Flow) {
		if (!confirm(`Delete ${flow.name}? A scan won't add it back.`)) return;
		setDeleting(true);

		try {
			const result = await bridge.saveFlows(
				projectId,
				toEdits(flows.map((other) => (other.id === flow.id ? { ...other, state: 'deleted' as const } : other)))
			);

			setDeleting(false);
			if (result.ok) onDeleted(result.list);
			else onFailed(Object.values(result.errors)[0] ?? "The flow couldn't be deleted.");
		} catch (error) {
			setDeleting(false);
			onFailed(`Couldn't delete the flow: ${errorText(error)}`);
		}
	}

	return { deleteFlow, deleting };
}
