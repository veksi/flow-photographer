import { useState } from 'react';
import type { Flow, FlowList, FlowState } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { errorText } from '../../lib/text.ts';
import { toEdits } from './toEdits.ts';

/** What the messages call each state change: "Couldn't delete the flow", "The flow couldn't be deleted". */
const changes: Record<FlowState, { verb: string; done: string }> = {
	deleted: { verb: 'delete', done: 'deleted' },
	ignored: { verb: 'ignore', done: 'ignored' },
	active: { verb: 'restore', done: 'restored' },
};

/**
 * Deleting, ignoring and restoring a flow of a project. It saves one edit, the flow with its new state: a save keeps the
 * flows it leaves out. Only deleting asks first. `onSaved` gets the saved list; `onFailed` gets why the flow is unchanged.
 * `saving` is true while the save runs.
 */
export function useSetFlowState(
	projectId: string,
	{ onSaved, onFailed }: { onSaved: (list: FlowList) => void; onFailed: (message: string) => void }
) {
	const bridge = useBridge();
	const [saving, setSaving] = useState(false);

	async function setFlowState(flow: Flow, state: FlowState) {
		const { verb, done } = changes[state];

		if (state === 'deleted' && !confirm(`Delete ${flow.name}? A scan won't add it back.`)) return;
		setSaving(true);

		try {
			const result = await bridge.saveFlows(projectId, toEdits([{ ...flow, state }]));

			setSaving(false);
			if (result.ok) onSaved(result.list);
			else onFailed(Object.values(result.errors)[0] ?? `The flow couldn't be ${done}.`);
		} catch (error) {
			setSaving(false);
			onFailed(`Couldn't ${verb} the flow: ${errorText(error)}`);
		}
	}

	return { setFlowState, saving };
}
