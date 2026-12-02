import { useState } from 'react';
import type { FlowList, Project } from '../../../shared/types.ts';
import { Modal } from '../../ui/Modal.tsx';
import { ConflictReview } from './ConflictReview.tsx';
import { pendingConflicts } from './useDuplicatesReview.ts';

/**
 * The review of possible duplicates, one at a time, in a modal dialog. The first conflict of the list is the one shown:
 * a choice takes it off the list, so the next one comes up. Escape, a click on the backdrop and Decide later close it
 * without deciding.
 *
 * @param list The project's flow list, with its conflicts.
 * @param onClose Close the review.
 */
export function DuplicatesModal({ project, list, onClose }: { project: Project; list: FlowList; onClose: () => void }) {
	const all = pendingConflicts(list);
	const [first] = all;
	// The count starts when the modal opens. A list that changes under it counts what is pending now.
	const [decided, setDecided] = useState(0);

	return (
		<Modal open onClose={onClose} labelledBy="duplicates-title" size="lg">
			{first && (
				<div className="grid gap-5 p-7">
					<ConflictReview
						key={first.conflict.id}
						project={project}
						pending={first}
						position={`Duplicate ${decided + 1} of ${decided + all.length}`}
						onDecided={() => setDecided((count) => count + 1)}
						onClose={onClose}
					/>
				</div>
			)}
		</Modal>
	);
}
