import type { Project } from '../../../shared/types.ts';
import { ScanButton } from '../flows/ScanButton.tsx';
import { Button } from '../../ui/Button.tsx';
import { stackLabels, stackText } from './stackLabels.ts';

const notSet = (value: string | null) => value ?? 'Not set';

/** The project's name and app repo with Edit project and Scan, and under them its other settings in one line. */
export function ProjectHeader({ project, onEdit }: { project: Project; onEdit: () => void }) {
	const folder = project.figmaPage
		? `${project.screenshotFolder} (used without a Figma page)`
		: project.screenshotFolder;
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
					<ScanButton project={project} />
				</div>
			</div>
			<p className="m-0 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
				{settings.map(([label, value]) => (
					<span key={label} className="wrap-anywhere">{`${label}: ${value}`}</span>
				))}
			</p>
		</header>
	);
}
