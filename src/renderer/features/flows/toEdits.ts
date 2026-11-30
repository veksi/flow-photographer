import type { Flow, FlowEdit } from '../../../shared/types.ts';

/** The editor's form of a flow list: what `saveFlows` takes. It leaves out `access`, so a save keeps the stored one. */
export function toEdits(flows: Flow[]): FlowEdit[] {
	return flows.map((flow) => ({
		id: flow.id,
		name: flow.name,
		start: flow.start,
		state: flow.state,
		screens: flow.screens.map((screen) => ({
			id: screen.id,
			name: screen.name,
			kind: screen.kind,
			deleted: screen.deleted,
		})),
	}));
}
