import { useState } from 'react';
import type { Conflict, Flow, FlowList, Project, Screen } from '../../../shared/types.ts';
import { useFlows, useScan } from '../../lib/queries.ts';

type FlowConflict = Extract<Conflict, { kind: 'flow' }>;
type ScreenConflict = Extract<Conflict, { kind: 'screen' }>;

/** A pending conflict with the hidden item it may duplicate. */
export type Pending =
	| { kind: 'flow'; conflict: FlowConflict; hidden: Flow }
	| { kind: 'screen'; conflict: ScreenConflict; hidden: Screen };

/**
 * The conflicts of a list whose hidden item is still there and still hidden. A stored conflict is only checked to be
 * a list, so one that points at nothing is skipped instead of crashing the page.
 */
export function pendingConflicts(list: FlowList): Pending[] {
	const found: Pending[] = [];

	for (const conflict of list.conflicts) {
		if (conflict.kind === 'flow') {
			const hidden = list.flows.find((flow) => flow.id === conflict.hiddenId);

			if (hidden && hidden.state !== 'active') found.push({ kind: 'flow', conflict, hidden });
		} else {
			const flow = list.flows.find((other) => other.id === conflict.flowId);
			const hidden = flow?.screens.find((screen) => screen.id === conflict.hiddenId);

			if (hidden?.deleted) found.push({ kind: 'screen', conflict, hidden });
		}
	}

	return found;
}

/**
 * The review of a project's possible duplicates. It opens by itself when a scan ends while the page is shown, and when
 * `review` is called; it stays shut while nothing is pending.
 */
export function useDuplicatesReview(project: Project) {
	const list: FlowList | undefined = useFlows(project.id).data;
	const scanState = useScan(project.id).data?.state;
	const [wanted, setWanted] = useState(false);
	const [lastScanState, setLastScanState] = useState(scanState);

	// A scan that ended while the page was shown; one that ended before it was opened does not count.
	if (scanState !== lastScanState) {
		setLastScanState(scanState);
		if (scanState === 'done') setWanted(true);
	}

	const conflicts = list ? pendingConflicts(list).map(({ conflict }) => conflict) : [];

	return {
		list,
		conflicts,
		open: wanted && conflicts.length > 0,
		review: () => setWanted(true),
		close: () => setWanted(false),
	};
}
