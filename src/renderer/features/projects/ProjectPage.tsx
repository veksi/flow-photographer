import type { ReactNode } from 'react';
import type { Project } from '../../../shared/types.ts';
import { LoginCard } from '../login/LoginCard.tsx';
import { ProjectSettings } from './ProjectSettings.tsx';

/** A project: its settings, its login and (in `flowsSlot`) its flows. */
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
			<ProjectSettings project={project} onEdit={onEdit} />
			<LoginCard project={project} />
			{flowsSlot}
		</>
	);
}
