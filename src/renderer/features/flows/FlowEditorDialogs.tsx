import type { CaptureRecord, CaptureScope, Flow, FlowList, Project } from '../../../shared/types.ts';
import { BeforeAfterViewer } from '../capture/BeforeAfterViewer.tsx';
import { CaptureSheet } from '../capture/CaptureSheet.tsx';
import { CaptureViewer } from '../capture/CaptureViewer.tsx';
import { DesignReviewModal } from '../design/DesignReviewModal.tsx';

/**
 * The four dialogs that open over the flow editor, each for one saved screen of the flow (by id) or, for the run sheet, a
 * scope: the screen's viewer, what changed on it, its design comparison, and the sheet that starts a run.
 */
export function FlowEditorDialogs({
	project,
	list,
	flow,
	record,
	viewing,
	comparing,
	reviewing,
	taking,
	onCloseViewer,
	onCloseChange,
	onCloseReview,
	onCloseSheet,
}: {
	project: Project;
	list: FlowList;
	flow: Flow | undefined;
	record: CaptureRecord | undefined;
	viewing: string | null;
	comparing: string | null;
	reviewing: string | null;
	taking: CaptureScope | null;
	onCloseViewer: () => void;
	onCloseChange: () => void;
	onCloseReview: () => void;
	onCloseSheet: () => void;
}) {
	const viewed = flow?.screens.find((screen) => screen.id === viewing);
	const compared = flow?.screens.find((screen) => screen.id === comparing);
	const reviewed = flow?.screens.find((screen) => screen.id === reviewing);

	return (
		<>
			{flow && viewed && <CaptureViewer project={project} flow={flow} screen={viewed} onClose={onCloseViewer} />}
			{flow && compared && record && (
				<BeforeAfterViewer project={project} flow={flow} screen={compared} record={record} onClose={onCloseChange} />
			)}
			{flow && reviewed && (
				<DesignReviewModal project={project} flowId={flow.id} screen={reviewed} onClose={onCloseReview} />
			)}
			{taking && <CaptureSheet project={project} list={list} scope={taking} onClose={onCloseSheet} />}
		</>
	);
}
