import { timeAgo } from '../../lib/text.ts';
import type { DuplicateView } from './DuplicateCard.tsx';
import { liveScreens } from './FlowItem.tsx';
import { flowStatus } from './flowStatus.ts';
import type { Pending } from './useDuplicatesReview.ts';

/** The new card and the old card of a conflict. */
export function viewsOf(pending: Pending): { fresh: DuplicateView; old: DuplicateView } {
	const pill = { label: 'New from the scan', tone: 'info' as const };
	const keepOld = 'Keeps your list as it is. The new one is dropped.';

	if (pending.kind === 'flow') {
		const { conflict, hidden } = pending;
		const status = flowStatus(hidden, null);
		const word = hidden.state === 'ignored' ? 'ignored' : 'deleted';

		return {
			fresh: {
				pill,
				name: conflict.item.name,
				start: conflict.item.start,
				screens: conflict.item.screens,
				note: `Adds it as an active flow. The ${word} one stays ${word}.`,
			},
			old: {
				pill: { ...status, label: hidden.hiddenAt ? `${status.label} ${timeAgo(hidden.hiddenAt)}` : status.label },
				name: hidden.name,
				start: hidden.start,
				screens: liveScreens(hidden),
				note: keepOld,
			},
		};
	}

	const { conflict, hidden } = pending;

	return {
		fresh: {
			pill,
			name: conflict.item.name,
			kind: conflict.item.kind,
			note: 'Adds it to the flow. The deleted one stays deleted.',
		},
		old: { pill: { label: 'Deleted', tone: 'bad' }, name: hidden.name, kind: hidden.kind, note: keepOld },
	};
}
