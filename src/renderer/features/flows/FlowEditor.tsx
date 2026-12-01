import { useState, type FormEvent } from 'react';
import type { Access, CaptureScope, FlowEdit, FlowList, Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { CaptureSheet } from '../capture/CaptureSheet.tsx';
import { CaptureStatus } from '../capture/CaptureStatus.tsx';
import { BeforeAfterViewer } from '../capture/BeforeAfterViewer.tsx';
import { CaptureViewer } from '../capture/CaptureViewer.tsx';
import { useCapture } from '../capture/useCapture.ts';
import { DesignReviewModal } from '../design/DesignReviewModal.tsx';
import { ScreenDesignActions } from '../design/ScreenDesignActions.tsx';
import { useOutdated } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { EditorBar } from './EditorBar.tsx';
import { editErrors, type EditFieldName } from './editErrors.ts';
import { FlowDetails } from './FlowDetails.tsx';
import { FlowSidePanel } from './FlowSidePanel.tsx';
import { ScreensPanel } from './ScreensPanel.tsx';
import { toEdits } from './toEdits.ts';
import { useScreenRows } from './useScreenRows.ts';
import { useSetFlowState } from './useSetFlowState.ts';

/**
 * The flow editor: name, start path, access, and the screens in order (`flowId` null adds a new flow). What the designer
 * types lives here, so the page must not remount it when the flow list reloads. The flow is read from `list` once, when the
 * editor opens, and a save sends only this flow, so the rest of the list is left as it is. A saved screen can be taken
 * from its row: the run sheet opens over the editor, and the run's progress, Cancel and outcome show above the screens.
 * A saved screen's status opens its viewer, and its Changed pill the before and after.
 */
export function FlowEditor({
	project,
	list,
	flowId,
	onSaved,
	onCancel,
}: {
	project: Project;
	list: FlowList;
	flowId: string | null;
	onSaved: (list: FlowList) => void;
	onCancel: () => void;
}) {
	const bridge = useBridge();
	const [existing] = useState(() => (flowId ? list.flows.find((flow) => flow.id === flowId) : undefined));
	const [draft] = useState(() => toEdits(existing ? [existing] : [])[0]);
	const [name, setName] = useState(draft?.name ?? '');
	const [start, setStart] = useState(draft?.start ?? '/');
	const [access, setAccess] = useState<Access>(existing?.access ?? 'unknown');
	const { rows, focusKey, addRow, move, change, remove, restore } = useScreenRows(
		draft?.screens ?? [],
		new Set(existing?.screens.filter((screen) => screen.missing).map((screen) => screen.id))
	);
	const [errors, setErrors] = useState<Partial<Record<EditFieldName, string>>>({});
	const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
	const [formError, setFormError] = useState('');
	const [saving, setSaving] = useState(false);
	const [taking, setTaking] = useState<CaptureScope | null>(null);
	const [viewing, setViewing] = useState<string | null>(null);
	const [comparing, setComparing] = useState<string | null>(null);
	// The screen whose design comparison is open.
	const [reviewing, setReviewing] = useState<string | null>(null);
	const { running, record } = useCapture(project);
	// Reads the report the project page checked; asking again would fetch the app repo for every flow opened.
	const outdated = useOutdated(project.id, false).data;
	const { setFlowState, saving: deleting } = useSetFlowState(project.id, { onSaved, onFailed: setFormError });
	const busy = saving || deleting;
	const viewed = existing?.screens.find((screen) => screen.id === viewing);
	const compared = existing?.screens.find((screen) => screen.id === comparing);
	const reviewed = existing?.screens.find((screen) => screen.id === reviewing);

	// What the editor opened with is the first render's form, which `useState` keeps.
	const form = JSON.stringify([name, start, access, rows.map((row) => [row.name, row.kind, row.deleted])]);
	const [opened] = useState(form);

	/** Saves this flow alone, then hands over the saved list; or shows what was refused. */
	async function save(event: FormEvent) {
		event.preventDefault();

		const edited: FlowEdit = {
			...(existing && { id: existing.id }),
			name,
			start: start.trim(),
			// Only a choice the designer made, or a new flow's: a scan may have filled in the stored one meanwhile.
			...((!existing || access !== existing.access) && { access }),
			state: existing?.state ?? 'active',
			screens: rows.map((row) => ({
				...(row.id && { id: row.id }),
				name: row.name,
				kind: row.kind,
				deleted: row.deleted,
			})),
		};

		setSaving(true);
		setErrors({});
		setInvalid(new Set());
		setFormError('');

		try {
			const result = await bridge.saveFlows(project.id, [edited]);

			if (result.ok) return onSaved(result.list);

			// Only this flow was sent, so its errors are keyed by position 0.
			const shown = editErrors(result.errors, 0, rows.length);

			setErrors(shown.fields);
			setInvalid(new Set([...shown.badRows].map((row) => rows[row]?.key).filter((key) => key !== undefined)));
			setFormError(shown.formError);
		} catch (error) {
			setFormError(errorText(error));
		}
		setSaving(false);
	}

	return (
		<>
			<form className="grid gap-5" onSubmit={(event) => void save(event)}>
				<EditorBar
					project={project.name}
					flow={existing?.name ?? 'New flow'}
					changed={form !== opened}
					saving={busy}
					onCancel={onCancel}
				/>
				<div className="flex flex-wrap items-start gap-7">
					<div className="grid min-w-0 flex-[999_1_520px] grid-cols-[minmax(0,1fr)] gap-5">
						<FlowDetails
							title={existing ? `Edit ${existing.name}` : `Add a flow to ${project.name}`}
							name={name}
							start={start}
							access={access}
							errors={errors}
							onName={setName}
							onStart={setStart}
							onAccess={setAccess}
						/>
						<div className="flex flex-wrap items-center empty:hidden">
							<CaptureStatus project={project} />
						</div>
						<ScreensPanel
							rows={rows}
							invalid={invalid}
							formError={formError}
							focusKey={focusKey}
							onAdd={addRow}
							onChange={change}
							onMove={move}
							onRemove={remove}
							onRestore={restore}
							onTake={(screenId) =>
								existing && setTaking({ kind: 'screens', screens: [{ flowId: existing.id, screenId }] })
							}
							takeDisabled={running}
							flowId={existing?.id}
							record={record}
							variants={project.variants}
							outdated={outdated}
							onView={setViewing}
							onOpenChange={setComparing}
							// A screen of an ignored or deleted flow can't be linked: main refuses it.
							trailing={
								existing?.state === 'active'
									? (screenId) => (
											<ScreenDesignActions
												project={project}
												flowId={existing.id}
												screenId={screenId}
												onCompare={() => setReviewing(screenId)}
											/>
										)
									: undefined
							}
						/>
					</div>
					<FlowSidePanel
						flow={existing}
						busy={busy}
						onDelete={() => existing && void setFlowState(existing, 'deleted')}
					/>
				</div>
			</form>
			{existing && viewed && (
				<CaptureViewer project={project} flow={existing} screen={viewed} onClose={() => setViewing(null)} />
			)}
			{existing && compared && record && (
				<BeforeAfterViewer
					project={project}
					flow={existing}
					screen={compared}
					record={record}
					onClose={() => setComparing(null)}
				/>
			)}
			{existing && reviewed && (
				<DesignReviewModal
					project={project}
					flowId={existing.id}
					screen={reviewed}
					onClose={() => setReviewing(null)}
				/>
			)}
			{taking && <CaptureSheet project={project} list={list} scope={taking} onClose={() => setTaking(null)} />}
		</>
	);
}
