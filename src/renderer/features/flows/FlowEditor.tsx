import { useState, type FormEvent } from 'react';
import type { Access, FlowEdit, FlowList, Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { errorText } from '../../lib/text.ts';
import { EditorBar } from './EditorBar.tsx';
import { editErrors, type EditFieldName } from './editErrors.ts';
import { FlowDetails } from './FlowDetails.tsx';
import { FlowSidePanel } from './FlowSidePanel.tsx';
import { mergeEdit } from './mergeEdit.ts';
import { ScreensPanel } from './ScreensPanel.tsx';
import { toEdits } from './toEdits.ts';
import { useScreenRows } from './useScreenRows.ts';
import { useSetFlowState } from './useSetFlowState.ts';

/**
 * The flow editor: name, start path, access, and the screens in order (`flowId` null adds a new flow). What the designer
 * types lives here, so the page must not remount it when the flow list reloads. `list` is read when saving, so a reload
 * in between is not overwritten.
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
	const [access, setAccess] = useState<Access>(draft?.access ?? 'unknown');
	const { rows, removed, focusKey, addRow, move, change, remove } = useScreenRows(
		draft?.screens ?? [],
		new Set(existing?.screens.filter((screen) => screen.missing).map((screen) => screen.id))
	);
	const [errors, setErrors] = useState<Partial<Record<EditFieldName, string>>>({});
	const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
	const [formError, setFormError] = useState('');
	const [saving, setSaving] = useState(false);
	const { setFlowState, saving: deleting } = useSetFlowState(project.id, { onSaved, onFailed: setFormError });
	const busy = saving || deleting;

	// What the editor opened with is the first render's form, which `useState` keeps.
	const form = JSON.stringify([name, start, access, rows.map((row) => [row.name, row.kind])]);
	const [opened] = useState(form);

	/** Saves the whole list with this flow in it, then hands over the saved list; or shows what was refused. */
	async function save(event: FormEvent) {
		event.preventDefault();

		const edited: FlowEdit = {
			...(existing && { id: existing.id }),
			name,
			start: start.trim(),
			access,
			state: existing?.state ?? 'active',
			screens: [
				...rows.map((row) => ({ ...(row.id && { id: row.id }), name: row.name, kind: row.kind, deleted: false })),
				...removed,
			],
		};
		const { edits, index } = mergeEdit(toEdits(list.flows), existing?.id, edited);

		setSaving(true);
		setErrors({});
		setInvalid(new Set());
		setFormError('');

		try {
			const result = await bridge.saveFlows(project.id, edits);

			if (result.ok) return onSaved(result.list);

			// Errors are keyed by position in the whole list; show this flow's.
			const shown = editErrors(result.errors, index, rows.length);

			setErrors(shown.fields);
			setInvalid(new Set([...shown.badRows].map((row) => rows[row]?.key).filter((key) => key !== undefined)));
			setFormError(shown.formError);
		} catch (error) {
			setFormError(errorText(error));
		}
		setSaving(false);
	}

	return (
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
					<ScreensPanel
						rows={rows}
						invalid={invalid}
						formError={formError}
						focusKey={focusKey}
						onAdd={addRow}
						onChange={change}
						onMove={move}
						onRemove={remove}
					/>
				</div>
				<FlowSidePanel
					flow={existing}
					busy={busy}
					onDelete={() => existing && void setFlowState(existing, 'deleted')}
				/>
			</div>
		</form>
	);
}
