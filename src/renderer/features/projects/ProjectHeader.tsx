import { useState } from 'react';
import type { Project } from '../../../shared/types.ts';
import { useFlows } from '../../lib/queries.ts';
import { useCapture } from '../capture/useCapture.ts';
import { ScanButton } from '../flows/ScanButton.tsx';
import { Button } from '../../ui/Button.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { stackLabels, stackText } from './stackLabels.ts';
import { ShareMenu, ShareMessageLine, type ShareMessage } from '../share/ShareMenu.tsx';

const notSet = (value: string | null) => value ?? 'Not set';

/** Starts a run for the whole project. It needs the app repo and an active flow, and waits while a run is going. */
function TakeButton({ project, onTake }: { project: Project; onTake: () => void }) {
	const list = useFlows(project.id).data;
	const { running } = useCapture(project);
	const hasFlows = list?.flows.some((flow) => flow.state === 'active') ?? false;

	return (
		<Button variant="secondary" disabled={!project.appRepo || !hasFlows || running} onClick={onTake}>
			<Icon name="camera" size={16} />
			Take screenshots
		</Button>
	);
}

/** Starts a run for the screens that no longer match the code; waits while a run is going. */
function RetakeButton({ project, count, onRetake }: { project: Project; count: number; onRetake: () => void }) {
	const { running } = useCapture(project);

	return (
		<Button variant="secondary" size="small" disabled={running} onClick={onRetake}>
			{`Re-take outdated (${count})`}
		</Button>
	);
}

/**
 * The project's name and app repo with Edit project, Take screenshots, Re-take outdated (when some screens are) and Scan, and under them its other settings in one
 * line.
 *
 * @param onTake Open the run sheet for the whole project.
 * @param outdatedCount How many screens are outdated or maybe outdated.
 * @param onRetakeOutdated Open the run sheet for those screens.
 */
export function ProjectHeader({
	project,
	onEdit,
	onTake,
	outdatedCount,
	onRetakeOutdated,
}: {
	project: Project;
	onEdit: () => void;
	onTake: () => void;
	outdatedCount: number;
	onRetakeOutdated: () => void;
}) {
	const folder = project.figmaPage
		? `${project.screenshotFolder} (used without a Figma page)`
		: project.screenshotFolder;
	const [shareMessage, setShareMessage] = useState<ShareMessage>(null);
	const settings = [
		['Stack', stackText(project)],
		['E2E repo', notSet(project.e2eRepo)],
		['Figma page', notSet(project.figmaPage)],
		['Screenshot folder', folder],
	];

	return (
		<header className="grid gap-2">
			<div className="flex flex-wrap items-center justify-between gap-5">
				<div className="flex min-w-0 flex-wrap items-baseline gap-x-3.5 gap-y-1">
					<h1 className="m-0 text-[30px] leading-[34px] font-bold tracking-[-0.3px]">{project.name}</h1>
					{project.stacks?.map((stack) => (
						<span
							key={stack}
							className="inline-flex h-[26px] items-center rounded-full bg-red-tint px-2.5 text-xs font-medium text-red-ink"
						>
							{stackLabels[stack]}
						</span>
					))}
					<span className="text-muted wrap-anywhere">{project.appRepo ?? 'No app repo'}</span>
				</div>
				<div className="flex items-center gap-3">
					<Button variant="secondary" onClick={onEdit}>
						Edit project
					</Button>
					<ShareMenu project={project} onMessage={setShareMessage} />
					<TakeButton project={project} onTake={onTake} />
					{outdatedCount > 0 && <RetakeButton project={project} count={outdatedCount} onRetake={onRetakeOutdated} />}
					<ScanButton project={project} />
				</div>
			</div>
			<p className="m-0 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
				{settings.map(([label, value]) => (
					<span key={label} className="wrap-anywhere">{`${label}: ${value}`}</span>
				))}
			</p>
			<ShareMessageLine message={shareMessage} />
		</header>
	);
}
