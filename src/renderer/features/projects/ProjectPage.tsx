import type { ReactNode } from 'react';
import type { Project } from '../../../shared/types.ts';
import { LoginCard } from '../login/LoginCard.tsx';
import { ProjectHeader } from './ProjectHeader.tsx';

/** A project: its header with the settings, its environment card and (in `flowsSlot`) its flows. */
export function ProjectPage({
	project,
	onEdit,
	flowsSlot,
}: {
	project: Project;
	onEdit: () => void;
	flowsSlot?: ReactNode;
}) {
	return (
		<>
			<ProjectHeader project={project} onEdit={onEdit} />
			<LoginCard project={project} />
			{flowsSlot}
		</>
	);
}
