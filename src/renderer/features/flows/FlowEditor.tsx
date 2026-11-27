import { useRef, useState, type FormEvent } from 'react';
import type { Access, FlowEdit, FlowList, Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Card } from '../../ui/Card.tsx';
import { Field } from '../../ui/Field.tsx';
import { Select } from '../../ui/Select.tsx';
import { accessLabels, accessValues } from './accessLabels.ts';
import { ScreenRows, type ScreenRow } from './ScreenRows.tsx';
import { toEdits } from './toEdits.ts';

type FieldName = 'name' | 'start' | 'access';

const fieldNames: string[] = ['name', 'start', 'access'];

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
	const focusKey = useRef<string | null>(null);
	const [name, setName] = useState(draft?.name ?? '');
	const [start, setStart] = useState(draft?.start ?? '/');
	const [access, setAccess] = useState<Access>(draft?.access ?? 'unknown');
	const [rows, setRows] = useState<ScreenRow[]>(() =>
		(draft?.screens ?? []).map((screen) => ({ ...screen, key: crypto.randomUUID() }))
	);
	const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
	const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
	const [formError, setFormError] = useState('');
	const [saving, setSaving] = useState(false);

	function move(index: number, by: -1 | 1) {
		setRows((current) => {
			const next = [...current];
			const a = next[index];
			const b = next[index + by];

			if (!a || !b) return current;
			next[index] = b;
			next[index + by] = a;

			return next;
		});
	}

	function addRow() {
		const key = crypto.randomUUID();

		focusKey.current = key;
		setRows((current) => [...current, { key, name: '', kind: 'page' }]);
	}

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
		const others = toEdits(list.flows);
		const found = existing ? others.findIndex((other) => other.id === existing.id) : -1;
		const index = found === -1 ? others.length : found;
		const edits = found === -1 ? [...others, edited] : others.map((other, i) => (i === index ? edited : other));

		try {
			const result = await bridge.saveFlows(project.id, edits);

			if (result.ok) return onSaved(result.list);

			// Errors are keyed by position in the whole list; show this flow's.
			const prefix = `${index}.`;
			const messages = Object.entries(result.errors);
			const fieldErrors: Partial<Record<FieldName, string>> = {};
			const badRows = new Set<string>();

			for (const [key, message] of messages) {
				if (!key.startsWith(prefix)) continue;

				const local = key.slice(prefix.length);
				const screen = /^screens\.(\d+)\./.exec(local);
				const row = screen ? rows[Number(screen[1])] : undefined;

				if (fieldNames.includes(local)) fieldErrors[local as FieldName] = message;
				else if (screen) {
					if (row) badRows.add(row.key);
					setFormError('Every screen needs a name.');
				}
			}
			setErrors(fieldErrors);
			setInvalid(badRows);
			if (!Object.keys(fieldErrors).length && !badRows.size) {
				setFormError(messages[0]?.[1] ?? "The flows couldn't be saved.");
			}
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
						onChange={(key, change) =>
							setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)))
						}
						onMove={move}
						onRemove={(key) => setRows((current) => current.filter((row) => row.key !== key))}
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
