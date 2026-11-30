import { useState } from 'react';
import type { CaptureScope, Project } from '../../../shared/types.ts';
import { CaptureSheet } from '../capture/CaptureSheet.tsx';
import { DuplicatesBanner } from '../flows/DuplicatesBanner.tsx';
import { DuplicatesModal } from '../flows/DuplicatesModal.tsx';
import { FlowsCard } from '../flows/FlowsCard.tsx';
import { useDuplicatesReview } from '../flows/useDuplicatesReview.ts';
import { LoginCard } from '../login/LoginCard.tsx';
import { ProjectHeader } from './ProjectHeader.tsx';

/**
 * A project: its header with the settings, its environment card, the possible duplicates of the last scan and its flows. The
 * run sheet opens from the header (the whole project) and from a flow's row (that flow).
 *
 * @param onEditFlow Open the flow editor; `null` for a new flow.
 */
export function ProjectPage({
	project,
	onEdit,
	onEditFlow,
}: {
	project: Project;
	onEdit: () => void;
	onEditFlow: (flowId: string | null) => void;
}) {
	const { list, conflicts, open, review, close } = useDuplicatesReview(project);
	const [taking, setTaking] = useState<CaptureScope | null>(null);

	return (
		<>
			<ProjectHeader project={project} onEdit={onEdit} onTake={() => setTaking({ kind: 'project' })} />
			<LoginCard project={project} />
			{conflicts.length > 0 && <DuplicatesBanner count={conflicts.length} onReview={review} />}
			<FlowsCard project={project} onEditFlow={onEditFlow} onTake={setTaking} />
			{taking && list && <CaptureSheet project={project} list={list} scope={taking} onClose={() => setTaking(null)} />}
			{open && list && <DuplicatesModal project={project} list={list} onClose={close} />}
		</>
	);
}
