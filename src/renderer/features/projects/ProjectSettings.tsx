import type { Project } from '../../../shared/types.ts';
import { Button } from '../../ui/Button.tsx';
import { Card, CardHead } from '../../ui/Card.tsx';

/** The project's name and settings, with a way to edit them. */
export function ProjectSettings({ project, onEdit }: { project: Project; onEdit: () => void }) {
	const rows: [label: string, value: string | null][] = [
		['Test environment', project.testAddress],
		['App repo', project.appRepo],
		['E2E repo', project.e2eRepo],
		['Figma page', project.figmaPage],
		[
			'Screenshot folder',
			project.figmaPage ? `${project.screenshotFolder} (used without a Figma page)` : project.screenshotFolder,
		],
	];

	return (
		<Card>
			<CardHead>
				<h1>{project.name}</h1>
				<Button variant="ghost" onClick={onEdit}>
					Edit
				</Button>
			</CardHead>
			<dl className="m-0 grid grid-cols-[160px_1fr] gap-x-3 gap-y-2">
				{rows.map(([label, value]) => (
					<div key={label} className="contents">
						<dt className="text-muted">{label}</dt>
						<dd className={`m-0 wrap-anywhere ${value === null ? 'text-muted' : ''}`}>{value ?? 'Not set'}</dd>
					</div>
				))}
			</dl>
		</Card>
	);
}
