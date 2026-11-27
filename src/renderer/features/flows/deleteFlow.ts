import type { Flow, FlowEdit } from '../../../shared/types.ts';
import { toEdits } from './toEdits.ts';

/** Asks whether to delete the flow. */
export function confirmDeleteFlow(flow: Flow): boolean {
	return confirm(`Delete ${flow.name}? A scan won't add it back.`);
}

/** The flow list as edits, without `flow`: what a delete saves. */
export function editsWithout(flows: Flow[], flow: Flow): FlowEdit[] {
	return toEdits(flows.filter((other) => other.id !== flow.id));
}
