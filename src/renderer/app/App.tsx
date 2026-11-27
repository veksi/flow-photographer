import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FlowBridge } from '../../shared/bridge.ts';
import { ProjectForm } from '../features/projects/ProjectForm.tsx';
import { ProjectPage } from '../features/projects/ProjectPage.tsx';
import { SetupCheck } from '../features/setup/SetupCheck.tsx';
import { useBridge } from '../lib/bridge.tsx';
import { keys, useProjects, useSetupCheck } from '../lib/queries.ts';
import { Notice } from '../ui/Notice.tsx';
import type { View } from './navigation.ts';
import { Sidebar } from './Sidebar.tsx';
import { TopBar } from './TopBar.tsx';

/** The window: top bar, sidebar, and the page for the current view. */
export function App() {
	const bridge = useBridge();
	const client = useQueryClient();
	const projects = useProjects();
	const setup = useSetupCheck();
	const [view, setView] = useState<View>({ kind: 'setup' });
	// Flow ids shown expanded, so they stay open while the designer is in the editor and back. The project page reads them.
	const [_openFlows, _setOpenFlows] = useState<Set<string>>(() => new Set());
	const [started, setStarted] = useState(false);
	const list = projects.data?.projects ?? [];
	// A project that is gone (deleted, or never there) falls back to setup.
	const gone =
		(view.kind === 'project' || view.kind === 'flow') && !!projects.data && !list.some((p) => p.id === view.id);
	const current: View = gone ? { kind: 'setup' } : view;
	const currentProject = current.kind === 'project' ? list.find((project) => project.id === current.id) : undefined;
	const editing = current.kind === 'form' && current.id ? list.find((project) => project.id === current.id) : undefined;

	// Start on setup; once the check is all ok and there are projects, open the newest, unless the designer went elsewhere
	// meanwhile. Only once: later visits to setup stay on setup.
	if (!started && setup.data && projects.data) {
		const newest = projects.data.projects[0];

		setStarted(true);
		if (newest && view.kind === 'setup' && setup.data.every((item) => item.ok)) {
			setView({ kind: 'project', id: newest.id });
		}
	}

	/** After a project is deleted: Setup is checked again, then the newest project opens if all is ok. */
	async function openStart() {
		setView({ kind: 'setup' });

		const items = await client
			.fetchQuery({ queryKey: keys.setup, queryFn: () => bridge.checkSetup(), staleTime: 0 })
			.catch(() => null);
		const newest = client.getQueryData<Awaited<ReturnType<FlowBridge['listProjects']>>>(keys.projects)?.projects[0];

		// Only if the designer hasn't gone elsewhere while the check ran.
		if (newest && items?.every((item) => item.ok)) {
			setView((now) => (now.kind === 'setup' ? { kind: 'project', id: newest.id } : now));
		}
	}

	return (
		<div className="flex h-screen flex-col bg-bg text-text">
			<TopBar />
			<div className="grid min-h-0 flex-1 grid-cols-[240px_1fr]">
				<Sidebar
					projects={list}
					view={current}
					onOpenProject={(id) => setView({ kind: 'project', id })}
					onAddProject={() => setView({ kind: 'form', id: null })}
					onOpenSetup={() => setView({ kind: 'setup' })}
				/>
				<main className="grid content-start gap-4 overflow-y-auto p-5">
					{projects.data?.notice && <Notice>{projects.data.notice}</Notice>}
					<div className="grid content-start gap-4" aria-live="polite">
						{current.kind === 'setup' && <SetupCheck />}
						{currentProject && (
							<ProjectPage
								key={currentProject.id}
								project={currentProject}
								onEdit={() => setView({ kind: 'form', id: currentProject.id })}
							/>
						)}
						{current.kind === 'form' && (
							<ProjectForm
								key={editing?.id ?? 'new'}
								project={editing ?? null}
								onSaved={(project) => setView({ kind: 'project', id: project.id })}
								onCancel={() => setView(current.id ? { kind: 'project', id: current.id } : { kind: 'setup' })}
								onDeleted={() => void openStart()}
							/>
						)}
						{current.kind === 'flow' && <h1>Flow</h1>}
					</div>
				</main>
			</div>
		</div>
	);
}
