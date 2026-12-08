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

/**
 * Starts a run for the whole project, or with a filter for the screens it shows. It needs the app repo and an active
 * flow (or, with a filter, a screen to take), and waits while a run is going.
 *
 * @param count With a filter, how many screens it shows; `null` without one.
 */
function TakeButton({ project, count, onTake }: { project: Project; count: number | null; onTake: () => void }) {
	const list = useFlows(project.id).data;
	const { running } = useCapture(project);
	const hasFlows = list?.flows.some((flow) => flow.state === 'active') ?? false;

	return (
		<Button variant="secondary" disabled={!project.appRepo || !hasFlows || running || count === 0} onClick={onTake}>
			<Icon name="camera" size={16} />
			{count === null ? 'Take screenshots' : `Take screenshots (${count} ${count === 1 ? 'screen' : 'screens'})`}
		</Button>
	);
}

/**
 * The project's name and app repo with Edit project, Take screenshots, the outdated link (when some screens are) and Scan,
 * and under them its other settings in one line.
 *
 * @param onTake Open the run sheet for the whole project, or for the screens the filter shows.
 * @param takeCount How many screens the Flows filter shows; `null` with no filter.
 * @param outdatedCount How many screens are outdated or maybe outdated.
 * @param onShowOutdated Set the Flows filter to the outdated screens.
 */
export function ProjectHeader({
	project,
	onEdit,
	onTake,
	takeCount,
	outdatedCount,
	onShowOutdated,
}: {
	project: Project;
	onEdit: () => void;
	onTake: () => void;
	takeCount: number | null;
	outdatedCount: number;
	onShowOutdated: () => void;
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
					<TakeButton project={project} count={takeCount} onTake={onTake} />
					{outdatedCount > 0 && (
						<Button
							variant="ghost"
							size="small"
							aria-label={`Show the ${outdatedCount} outdated ${outdatedCount === 1 ? 'screen' : 'screens'}`}
							onClick={onShowOutdated}
						>
							{`${outdatedCount} outdated`}
						</Button>
					)}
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
