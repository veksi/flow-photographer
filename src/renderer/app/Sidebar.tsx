import type { Project } from '../../shared/types.ts';
import { Button } from '../ui/Button.tsx';
import { NavButton } from './NavButton.tsx';
import type { View } from './navigation.ts';
import { ProjectNavItem } from './ProjectNavItem.tsx';

export function Sidebar({
	projects,
	view,
	onOpenProject,
	onAddProject,
	onOpenSetup,
}: {
	projects: Project[];
	view: View;
	onOpenProject: (id: string) => void;
	onAddProject: () => void;
	onOpenSetup: () => void;
}) {
	return (
		<aside
			aria-label="Projects"
			className="flex min-h-0 flex-col gap-2 overflow-y-auto border-r border-line p-5 *:flex-none"
		>
			<h2>Projects</h2>
			<ul className="m-0 grid list-none gap-0.5 p-0">
				{projects.map((project) => (
					<ProjectNavItem
						key={project.id}
						project={project}
						current={view.kind !== 'setup' && view.id === project.id}
						onOpen={() => onOpenProject(project.id)}
					/>
				))}
			</ul>
			{projects.length === 0 && <p className="my-3.5 text-muted">No projects yet.</p>}
			<Button variant="ghost" onClick={onAddProject}>
				Add project
			</Button>
			<NavButton className="mt-auto" current={view.kind === 'setup'} onClick={onOpenSetup}>
				Setup
			</NavButton>
		</aside>
	);
}
