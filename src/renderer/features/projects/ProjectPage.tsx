import type { Project } from '../../../shared/types.ts';
import { FlowsCard } from '../flows/FlowsCard.tsx';
import { LoginCard } from '../login/LoginCard.tsx';
import { ProjectHeader } from './ProjectHeader.tsx';

/**
 * A project: its header with the settings, its environment card and its flows.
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
	return (
		<>
			<ProjectHeader project={project} onEdit={onEdit} />
			<LoginCard project={project} />
			<FlowsCard project={project} onEditFlow={onEditFlow} />
		</>
	);
}
