import { useState } from 'react';
import type { CaptureScope, Project } from '../../../shared/types.ts';
import { useOutdated } from '../../lib/queries.ts';
import { CaptureSheet } from '../capture/CaptureSheet.tsx';
import { emptyFilter } from '../flows/flowFilter.ts';
import { DuplicatesBanner } from '../flows/DuplicatesBanner.tsx';
import { DuplicatesModal } from '../flows/DuplicatesModal.tsx';
import { FlowsCard } from '../flows/FlowsCard.tsx';
import { useDuplicatesReview } from '../flows/useDuplicatesReview.ts';
import { useFlowsView } from '../flows/useFlowsView.ts';
import { LoginCard } from '../login/LoginCard.tsx';
import { Button } from '../../ui/Button.tsx';
import { ProjectHeader } from './ProjectHeader.tsx';

/**
 * A project: its header with the settings, its environment card, the possible duplicates of the last scan and its flows. The
 * run sheet opens from the header (the whole project, or the screens the Flows filter shows) and from a flow's row (that
 * flow, or its matching screens).
 *
 * @param onEditFlow Open the flow editor; `null` for a new flow.
 */
export function ProjectPage({
	project,
	onEdit,
	onEditFlow,
	notice = null,
	onDismissNotice,
}: {
	project: Project;
	onEdit: () => void;
	onEditFlow: (flowId: string | null) => void;
	/** Said once, e.g. after an import: what the designer still has to do. */
	notice?: string | null;
	onDismissNotice?: () => void;
}) {
	const { list, conflicts, open, review, close } = useDuplicatesReview(project);
	// `fromHeader`: the run is the header's, so it follows the filter for as long as the sheet is open.
	const [taking, setTaking] = useState<{ scope: CaptureScope; filtered: boolean; fromHeader: boolean } | null>(null);
	const view = useFlowsView(project);
	// Looks at the app repo again each time the page opens: it is the page that says what is outdated.
	const outdated = useOutdated(project.id, true).data;

	return (
		<>
			<ProjectHeader
				project={project}
				onEdit={onEdit}
				onTake={() =>
					setTaking(
						view.filtering
							? { scope: { kind: 'screens', screens: view.refs }, filtered: true, fromHeader: true }
							: { scope: { kind: 'project' }, filtered: false, fromHeader: true }
					)
				}
				takeCount={view.filtering ? view.refs.length : null}
				outdatedCount={view.counts?.shots.outdated ?? 0}
				onShowOutdated={() => view.setFilter({ ...emptyFilter, shots: ['outdated'] })}
			/>
			{notice !== null && (
				<div className="flex flex-wrap items-center gap-3">
					<p role="status" className="m-0 text-[13px] text-text">
						{notice}
					</p>
					<Button variant="ghost" size="small" onClick={onDismissNotice}>
						Dismiss
					</Button>
				</div>
			)}
			{outdated?.notice && (
				<p role="status" className="m-0 text-[13px] text-warn-fg">
					{outdated.notice}
				</p>
			)}
			<LoginCard project={project} />
			{conflicts.length > 0 && <DuplicatesBanner count={conflicts.length} onReview={review} />}
			<FlowsCard
				project={project}
				onEditFlow={onEditFlow}
				onTake={(scope, filtered) => setTaking({ scope, filtered, fromHeader: false })}
			/>
			{taking && list && (
				<CaptureSheet
					project={project}
					list={list}
					scope={taking.fromHeader && view.filtering ? { kind: 'screens', screens: view.refs } : taking.scope}
					filtered={taking.filtered}
					onClose={() => setTaking(null)}
				/>
			)}
			{open && list && <DuplicatesModal project={project} list={list} onClose={close} />}
		</>
	);
}
