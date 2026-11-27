import { useState, type FormEvent } from 'react';
import type { Access, FlowEdit, FlowList, Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Card } from '../../ui/Card.tsx';
import { Field } from '../../ui/Field.tsx';
import { Select } from '../../ui/Select.tsx';
import { accessLabels, accessValues } from './accessLabels.ts';
import { editErrors, type EditFieldName } from './editErrors.ts';
import { mergeEdit } from './mergeEdit.ts';
import { ScreenRows } from './ScreenRows.tsx';
import { toEdits } from './toEdits.ts';
import { useScreenRows } from './useScreenRows.ts';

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
	const { rows, focusKey, addRow, move, change, remove } = useScreenRows(draft?.screens ?? []);
	const [errors, setErrors] = useState<Partial<Record<EditFieldName, string>>>({});
	const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
	const [formError, setFormError] = useState('');
	const [saving, setSaving] = useState(false);

	async function save(event: FormEvent) {
		event.preventDefault();
		setSaving(true);
		setErrors({});
		setInvalid(new Set());
		setFormError('');

		const edited: FlowEdit = {
			...(existing && { id: existing.id }),
			name,
			start: start.trim(),
			access,
			screens: rows.map((row) => ({ ...(row.id && { id: row.id }), name: row.name, kind: row.kind })),
		};
		const { edits, index } = mergeEdit(toEdits(list.flows), existing?.id, edited);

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
		<Card>
			<h1>{existing ? `Edit ${existing.name}` : `Add a flow to ${project.name}`}</h1>
			<form className="grid gap-3.5" onSubmit={(event) => void save(event)}>
				<Field label="Name" htmlFor="flow-name" error={errors.name}>
					<input id="flow-name" value={name} autoFocus onChange={(event) => setName(event.target.value)} />
				</Field>
				<Field label="Starts at (path)" htmlFor="flow-start" error={errors.start}>
					<input
						id="flow-start"
						value={start}
						placeholder="/offers/new"
						onChange={(event) => setStart(event.target.value)}
					/>
				</Field>
				<Field label="Login" htmlFor="flow-access" error={errors.access}>
					<Select
						id="flow-access"
						className="justify-self-start"
						value={access}
						onChange={(event) => setAccess(event.target.value as Access)}
					>
						{accessValues.map((value) => (
							<option key={value} value={value}>
								{accessLabels[value]}
							</option>
						))}
					</Select>
				</Field>
				<div className="grid gap-1">
					<span className="font-semibold">Screens, in order</span>
					<ScreenRows
						rows={rows}
						invalid={invalid}
						focusKey={focusKey}
						onChange={change}
						onMove={move}
						onRemove={remove}
					/>
				</div>
				<Button variant="ghost" onClick={addRow}>
					Add screen
				</Button>
				{formError && <p className="m-0 text-bad">{formError}</p>}
				<div className="flex flex-wrap items-center gap-2">
					<Button type="submit" disabled={saving}>
						Save
					</Button>
					<Button variant="ghost" onClick={onCancel}>
						Cancel
					</Button>
				</div>
			</form>
		</Card>
	);
}
