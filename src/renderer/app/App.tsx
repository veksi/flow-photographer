import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FlowEditorPage } from '../features/flows/FlowEditorPage.tsx';
import { ProjectForm } from '../features/projects/ProjectForm.tsx';
import { ProjectPage } from '../features/projects/ProjectPage.tsx';
import { SettingsPage } from '../features/settings/SettingsPage.tsx';
import { SetupCheck } from '../features/setup/SetupCheck.tsx';
import { ImportModal } from '../features/share/ImportModal.tsx';
import { UsagePage } from '../features/usage/UsagePage.tsx';
import { UsageWarnings } from '../features/usage/UsageWarnings.tsx';
import { keys } from '../lib/queries.ts';
import { Notice } from '../ui/Notice.tsx';
import { useNavigation } from './navigation.ts';
import type { View } from './navigation.ts';
import { Sidebar } from './Sidebar.tsx';

/** The window: the sidebar, and the page for the current view. */
export function App() {
	const client = useQueryClient();
	const { view, setView, openStart, projects, notice } = useNavigation();
	const currentProject = view.kind === 'project' ? projects.find((project) => project.id === view.id) : undefined;
	const flowProject = view.kind === 'flow' ? projects.find((project) => project.id === view.id) : undefined;
	const editing = view.kind === 'form' && view.id ? projects.find((project) => project.id === view.id) : undefined;
	const [importing, setImporting] = useState(false);
	// Said once on the project it is about; leaving the project clears it.
	const [projectNotice, setProjectNotice] = useState<{ id: string; text: string } | null>(null);

	function open(next: View) {
		if (projectNotice && !(next.kind === 'project' && next.id === projectNotice.id)) setProjectNotice(null);
		setView(next);
	}

	return (
		<div className="flex h-screen bg-page text-text">
			<Sidebar
				projects={projects}
				view={view}
				onOpenProject={(id) => open({ kind: 'project', id })}
				onAddProject={() => open({ kind: 'form', id: null })}
				onImport={() => setImporting(true)}
				onOpenSetup={() => open({ kind: 'setup' })}
				onOpenUsage={() => open({ kind: 'usage' })}
				onOpenSettings={() => open({ kind: 'settings' })}
			/>
			{importing && (
				<ImportModal
					onClose={() => setImporting(false)}
					onImported={(project, text) => {
						setImporting(false);
						void client.invalidateQueries({ queryKey: keys.projects });
						setProjectNotice({ id: project.id, text });
						setView({ kind: 'project', id: project.id });
					}}
				/>
			)}
			<main className="grid min-w-0 flex-[999_1_560px] content-start gap-6 overflow-y-auto px-9 pt-7 pb-12">
				<UsageWarnings />
				{notice && <Notice>{notice}</Notice>}
				<div className="grid content-start gap-6" aria-live="polite">
					{view.kind === 'setup' && <SetupCheck />}
					{view.kind === 'settings' && <SettingsPage />}
					{view.kind === 'usage' && <UsagePage />}
					{currentProject && (
						<ProjectPage
							key={currentProject.id}
							project={currentProject}
							onEdit={() => open({ kind: 'form', id: currentProject.id })}
							onEditFlow={(flowId) => open({ kind: 'flow', id: currentProject.id, flowId })}
							notice={projectNotice?.id === currentProject.id ? projectNotice.text : null}
							onDismissNotice={() => setProjectNotice(null)}
						/>
					)}
					{view.kind === 'form' && (
						<ProjectForm
							key={view.id ?? 'new'}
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
	);
}
