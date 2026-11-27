import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FlowEditorPage } from '../features/flows/FlowEditorPage.tsx';
import { FlowsCard } from '../features/flows/FlowsCard.tsx';
import { ProjectForm } from '../features/projects/ProjectForm.tsx';
import { ProjectPage } from '../features/projects/ProjectPage.tsx';
import { SetupCheck } from '../features/setup/SetupCheck.tsx';
import { keys } from '../lib/queries.ts';
import { Notice } from '../ui/Notice.tsx';
import { useNavigation } from './navigation.ts';
import { Sidebar } from './Sidebar.tsx';
import { TopBar } from './TopBar.tsx';

/** The window: top bar, sidebar, and the page for the current view. */
export function App() {
	const client = useQueryClient();
	const { view, setView, openStart, projects, notice } = useNavigation();
	// Flow ids shown expanded, so they stay open while the designer is in the editor and back.
	const [openFlows, setOpenFlows] = useState<Set<string>>(() => new Set());
	const currentProject = view.kind === 'project' ? projects.find((project) => project.id === view.id) : undefined;
	const flowProject = view.kind === 'flow' ? projects.find((project) => project.id === view.id) : undefined;
	const editing = view.kind === 'form' && view.id ? projects.find((project) => project.id === view.id) : undefined;

	function toggleFlow(flowId: string, open: boolean) {
		setOpenFlows((current) => {
			if (current.has(flowId) === open) return current;

			const next = new Set(current);

			if (open) next.add(flowId);
			else next.delete(flowId);

			return next;
		});
	}

	return (
		<div className="flex h-screen flex-col bg-bg text-text">
			<TopBar />
			<div className="grid min-h-0 flex-1 grid-cols-[240px_1fr]">
				<Sidebar
					projects={projects}
					view={view}
					onOpenProject={(id) => setView({ kind: 'project', id })}
					onAddProject={() => setView({ kind: 'form', id: null })}
					onOpenSetup={() => setView({ kind: 'setup' })}
				/>
				<main className="grid content-start gap-4 overflow-y-auto p-5">
					{notice && <Notice>{notice}</Notice>}
					<div className="grid content-start gap-4" aria-live="polite">
						{view.kind === 'setup' && <SetupCheck />}
						{currentProject && (
							<ProjectPage
								key={currentProject.id}
								project={currentProject}
								onEdit={() => setView({ kind: 'form', id: currentProject.id })}
								flowsSlot={
									<FlowsCard
										project={currentProject}
										openFlows={openFlows}
										onToggle={toggleFlow}
										onEditFlow={(flowId) => setView({ kind: 'flow', id: currentProject.id, flowId })}
									/>
								}
							/>
						)}
						{view.kind === 'form' && (
							<ProjectForm
								key={editing?.id ?? 'new'}
								project={editing ?? null}
								onSaved={(project) => setView({ kind: 'project', id: project.id })}
								onCancel={() => setView(view.id ? { kind: 'project', id: view.id } : { kind: 'setup' })}
								onDeleted={() => void openStart()}
							/>
						)}
						{view.kind === 'flow' && flowProject && (
							<FlowEditorPage
								key={`${view.id}:${view.flowId ?? 'new'}`}
								project={flowProject}
								flowId={view.flowId}
								onSaved={(saved) => {
									client.setQueryData(keys.flows(flowProject.id), saved);
									setView({ kind: 'project', id: flowProject.id });
								}}
								onCancel={() => setView({ kind: 'project', id: flowProject.id })}
							/>
						)}
					</div>
				</main>
			</div>
		</div>
	);
}
