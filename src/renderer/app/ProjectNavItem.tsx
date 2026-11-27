import type { Project } from '../../shared/types.ts';
import { useLoginStatus } from '../features/login/loginStatus.ts';
import { StatusDot } from '../features/login/StatusDot.tsx';
import { NavButton } from './NavButton.tsx';

/** A project in the sidebar, with the dot for its saved login. The dot only shows what is already known: the sidebar never starts a check. */
export function ProjectNavItem({
	project,
	current,
	onOpen,
}: {
	project: Project;
	current: boolean;
	onOpen: () => void;
}) {
	const status = useLoginStatus(project.id, false);

	return (
		<li>
			<NavButton current={current} onClick={onOpen}>
				<StatusDot status={status} />
				{project.name}
			</NavButton>
		</li>
	);
}
