import type { Flow, FlowEdit } from '../../../shared/types.ts';

/** The editor's form of a flow list: what `saveFlows` takes. */
export function toEdits(flows: Flow[]): FlowEdit[] {
	return flows.map((flow) => ({
		id: flow.id,
		name: flow.name,
		start: flow.start,
		access: flow.access,
		state: flow.state,
		screens: flow.screens.map((screen) => ({
			id: screen.id,
			name: screen.name,
			kind: screen.kind,
			deleted: screen.deleted,
		})),
	}));
}
