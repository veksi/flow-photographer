import { useId } from 'react';
import type { Project } from '../../shared/types.ts';
import { useLoginStatus } from '../features/login/useLoginStatus.ts';
import { StatusDot } from '../features/login/StatusDot.tsx';
import { useCaptureEvent } from '../lib/queries.ts';
import { folderName } from '../lib/text.ts';
import { stackLabels } from '../features/projects/stackLabels.ts';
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
	const metaId = useId();
	const stack = project.stacks?.map((name) => stackLabels[name]).join(', ');
	const repo = project.appRepo ? folderName(project.appRepo) : 'No app repo';
	const meta = project.appRepo && stack ? `${stack} · ${repo}` : repo;
	const state = useCaptureEvent(project.id).data?.state;
	const waiting = state === 'waiting' ? 'Waiting for you' : state === 'paused' ? 'Paused by you' : null;
	const tile = current ? 'border-transparent bg-red-tint text-red-ink' : 'border-avatar-line bg-avatar-bg text-soft';

	return (
		<li>
			{/* The label keeps the button's name to the project name; the meta line is its description. */}
			<NavButton
				current={current}
				onClick={onOpen}
				className="py-2"
				aria-label={project.name}
				aria-describedby={metaId}
			>
				<span
					aria-hidden="true"
					className={`grid size-[30px] flex-none place-items-center rounded-lg border text-[13px] font-bold ${tile}`}
				>
					{Array.from(project.name.trim())[0]?.toUpperCase()}
				</span>
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="truncate font-medium">{project.name}</span>
					<span id={metaId} className={`truncate text-xs leading-4 ${waiting ? 'text-warn-fg' : 'text-muted'}`}>
						{waiting ?? meta}
					</span>
				</span>
				<StatusDot status={status} />
			</NavButton>
		</li>
	);
}
