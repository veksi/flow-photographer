import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { Project, ProjectInput } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys } from '../../lib/queries.ts';
import { Button } from '../../ui/Button.tsx';
import { Card } from '../../ui/Card.tsx';
import { Field, FieldRow } from '../../ui/Field.tsx';
import { defaultFolder } from './defaultFolder.ts';

type FieldName = 'name' | 'testAddress' | 'appRepo' | 'e2eRepo' | 'figmaPage' | 'screenshotFolder';

const fieldNames: FieldName[] = ['name', 'testAddress', 'appRepo', 'e2eRepo', 'figmaPage', 'screenshotFolder'];

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The project form, for adding (project null) or editing. What the designer types lives here, so a project reload or an
 * event doesn't touch it.
 */
export function ProjectForm({
	project,
	onSaved,
	onCancel,
	onDeleted,
}: {
	project: Project | null;
	onSaved: (project: Project) => void;
	onCancel: () => void;
	onDeleted: () => void;
}) {
	const bridge = useBridge();
	const client = useQueryClient();
	const [values, setValues] = useState<Record<FieldName, string>>(() => ({
		name: project?.name ?? '',
		testAddress: project?.testAddress ?? '',
		appRepo: project?.appRepo ?? '',
		e2eRepo: project?.e2eRepo ?? '',
		figmaPage: project?.figmaPage ?? '',
		screenshotFolder: project?.screenshotFolder ?? '',
	}));
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [formError, setFormError] = useState('');
	const [saving, setSaving] = useState(false);

	const set = (name: FieldName, value: string) => setValues((current) => ({ ...current, [name]: value }));

	/** A text input; `folder` makes it a folder picker ("Choose…", "Clear"). */
	function field(
		name: FieldName,
		label: string,
		options: { placeholder?: string; hint?: string; folder?: boolean; required?: boolean }
	) {
		const id = `field-${name}`;

		return (
			<Field label={label} htmlFor={id} hint={options.hint} error={errors[name]}>
				<FieldRow>
					<input
						id={id}
						value={values[name]}
						placeholder={options.placeholder}
						required={options.required}
						readOnly={options.folder}
						autoFocus={name === 'name'}
						onChange={(event) => set(name, event.target.value)}
					/>
					{options.folder && (
						<>
							<Button
								variant="ghost"
								onClick={async () => {
									const folder = await bridge.pickFolder();

									if (folder) set(name, folder);
								}}
							>
								Choose…
							</Button>
							<Button variant="ghost" onClick={() => set(name, '')}>
								Clear
							</Button>
						</>
					)}
				</FieldRow>
			</Field>
		);
	}

	async function save(event: FormEvent) {
		event.preventDefault();
		setSaving(true);
		setErrors({});
		setFormError('');

		const trimmed = Object.fromEntries(fieldNames.map((name) => [name, values[name].trim() || null]));
		const input: ProjectInput = { ...trimmed, name: trimmed.name ?? '', testAddress: trimmed.testAddress ?? '' };

		if (project) input.id = project.id;

		try {
			const result = await bridge.saveProject(input);

			if (result.ok) {
				// An address change may have cleared the session.
				client.removeQueries({ queryKey: keys.session(result.project.id) });
				await client.invalidateQueries({ queryKey: keys.projects });
				onSaved(result.project);

				return;
			}

			const fieldErrors: Record<string, string> = {};

			for (const [key, message] of Object.entries(result.errors)) {
				if (fieldNames.includes(key as FieldName)) fieldErrors[key] = message;
				else setFormError(message);
			}
			setErrors(fieldErrors);
		} catch (error) {
			setFormError(messageOf(error));
		}
		setSaving(false);
	}

	async function remove(target: Project) {
		if (!confirm(`Delete ${target.name}? Screenshots and repos stay where they are.`)) return;

		try {
			await bridge.deleteProject(target.id);
		} catch (error) {
			setFormError(messageOf(error));

			return;
		}
		client.removeQueries({ queryKey: keys.session(target.id) });
		client.removeQueries({ queryKey: keys.flows(target.id) });
		client.removeQueries({ queryKey: keys.scan(target.id) });
		await client.invalidateQueries({ queryKey: keys.projects });
		onDeleted();
	}

	return (
		<Card>
			<h1>{project ? `Edit ${project.name}` : 'Add project'}</h1>
			<form className="grid gap-3.5" onSubmit={(event) => void save(event)}>
				{field('name', 'Name', { required: true })}
				{field('testAddress', 'Test environment address', {
					placeholder: 'https://',
					hint: 'Where the app runs. The login window opens here.',
					required: true,
				})}
				{field('appRepo', 'App repo', { folder: true, placeholder: 'Optional' })}
				{field('e2eRepo', 'E2E repo', { folder: true, placeholder: 'Optional' })}
				{field('figmaPage', 'Figma page', { placeholder: 'https://www.figma.com/design/… (optional)' })}
				{field('screenshotFolder', 'Screenshot folder', {
					folder: true,
					hint: 'Used when there is no Figma page.',
					// Shows the default folder while the field is empty.
					placeholder: project ? undefined : defaultFolder(values.name),
				})}
				{formError && <p className="m-0 text-bad">{formError}</p>}
				<div className="flex flex-wrap items-center gap-2">
					<Button type="submit" disabled={saving}>
						Save
					</Button>
					<Button variant="ghost" onClick={onCancel}>
						Cancel
					</Button>
					{project && (
						<Button variant="danger" onClick={() => void remove(project)}>
							Delete project
						</Button>
					)}
				</div>
			</form>
		</Card>
	);
}
