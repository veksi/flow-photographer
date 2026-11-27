import type { FlowList, Project } from '../../../shared/types.ts';
import { useFlows } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Notice } from '../../ui/Notice.tsx';
import { FlowEditor } from './FlowEditor.tsx';

/** The flow editor's page. It waits for the project's flows, which the editor needs to save the whole list. */
export function FlowEditorPage({
	project,
	flowId,
	onSaved,
	onCancel,
}: {
	project: Project;
	flowId: string | null;
	onSaved: (list: FlowList) => void;
	onCancel: () => void;
}) {
	const flows = useFlows(project.id);

	if (flows.data)
		return <FlowEditor project={project} list={flows.data} flowId={flowId} onSaved={onSaved} onCancel={onCancel} />;
	if (flows.isError) return <Notice>{`Couldn't load the flows: ${errorText(flows.error)}`}</Notice>;

	return <p className="m-0 text-muted">Loading flows…</p>;
}
