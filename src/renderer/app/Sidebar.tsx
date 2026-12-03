import { useState } from 'react';
import type { Project } from '../../shared/types.ts';
import { Caption } from '../ui/Caption.tsx';
import { Icon } from '../ui/Icon.tsx';
import type { View } from './navigation.ts';
import { ProjectNavItem } from './ProjectNavItem.tsx';
import { SidebarFooter } from './SidebarFooter.tsx';
import { SidebarHeader } from './SidebarHeader.tsx';

export function Sidebar({
	projects,
	view,
	onOpenProject,
	onAddProject,
	onImport,
	onOpenSetup,
	onOpenUsage,
	onOpenSettings,
}: {
	projects: Project[];
	view: View;
	onOpenProject: (id: string) => void;
	onAddProject: () => void;
	/** Open the import modal. */
	onImport: () => void;
	onOpenSetup: () => void;
	onOpenUsage: () => void;
	onOpenSettings: () => void;
}) {
	// The search only narrows the list: the page being shown, and its highlight, don't depend on it.
	const [search, setSearch] = useState('');
	const needle = search.trim().toLowerCase();
	const shown = needle ? projects.filter((project) => project.name.toLowerCase().includes(needle)) : projects;

	return (
		<aside
			aria-label="Projects"
			className="flex min-h-0 max-w-[264px] flex-[1_1_248px] flex-col gap-[22px] overflow-y-auto border-r border-line bg-side px-3.5 py-5 *:flex-none"
		>
			<SidebarHeader />
			<label className="flex h-[38px] items-center gap-2.5 rounded-[10px] border border-input-line bg-input px-3 text-muted focus-within:outline-2 focus-within:outline-focus">
				<Icon name="search" size={15} />
				<input
					type="search"
					aria-label="Search projects"
					placeholder="Search projects"
					value={search}
					onChange={(event) => setSearch(event.target.value)}
					className="min-w-0 flex-1 border-none bg-transparent text-text outline-none placeholder:text-muted"
				/>
			</label>
			<div className="grid gap-1">
				<Caption className="px-2.5 pb-1.5">Projects</Caption>
				<ul className="m-0 grid list-none gap-1 p-0">
					{shown.map((project) => (
						<ProjectNavItem
							key={project.id}
							project={project}
							current={'id' in view && view.id === project.id}
							onOpen={() => onOpenProject(project.id)}
						/>
					))}
				</ul>
				{projects.length === 0 && <p className="m-0 px-2.5 text-muted">No projects yet.</p>}
				{projects.length > 0 && shown.length === 0 && <p className="m-0 px-2.5 text-muted">No projects match.</p>}
			</div>
			<button
				type="button"
				onClick={onAddProject}
				className="flex h-[38px] w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-dashed border-dash-line bg-transparent text-soft hover:text-text focus-visible:outline-2 focus-visible:outline-focus"
			>
				<Icon name="plus" size={12} />
				Add project
			</button>
			<button
				type="button"
				onClick={onImport}
				className="flex h-[38px] w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-dashed border-dash-line bg-transparent text-soft hover:text-text focus-visible:outline-2 focus-visible:outline-focus"
			>
				Import project
			</button>
			<SidebarFooter
				current={view.kind}
				onOpenSetup={onOpenSetup}
				onOpenUsage={onOpenUsage}
				onOpenSettings={onOpenSettings}
			/>
		</aside>
	);
}
