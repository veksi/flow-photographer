import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { Project, ProjectInput } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys } from '../../lib/queries.ts';
import { Button } from '../../ui/Button.tsx';
import { Card } from '../../ui/Card.tsx';
import { defaultFolder } from './defaultFolder.ts';
import { FolderField } from './FolderField.tsx';
import { TextField } from './TextField.tsx';
import { useDeleteProject } from './useDeleteProject.ts';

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
	/** What every field takes: its value, how to change it, and the error from a failed save. */
	const props = (name: FieldName) => ({
		value: values[name],
		onChange: (value: string) => set(name, value),
		error: errors[name],
	});
	const remove = useDeleteProject(project, { onDeleted, onFailed: setFormError });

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

	return (
		<Card>
			<h1>{project ? `Edit ${project.name}` : 'Add project'}</h1>
			<form className="grid gap-3.5" onSubmit={(event) => void save(event)}>
				<TextField name="name" label="Name" {...props('name')} required autoFocus />
				<TextField
					name="testAddress"
					label="Test environment address"
					{...props('testAddress')}
					placeholder="https://"
					hint="Where the app runs. The login window opens here."
					required
				/>
				<FolderField name="appRepo" label="App repo" {...props('appRepo')} placeholder="Optional" />
				<FolderField name="e2eRepo" label="E2E repo" {...props('e2eRepo')} placeholder="Optional" />
				<TextField
					name="figmaPage"
					label="Figma page"
					{...props('figmaPage')}
					placeholder="https://www.figma.com/design/… (optional)"
				/>
				<FolderField
					name="screenshotFolder"
					label="Screenshot folder"
					{...props('screenshotFolder')}
					hint="Used when there is no Figma page."
					// Shows the default folder while the field is empty.
					placeholder={project ? undefined : defaultFolder(values.name)}
				/>
				{formError && <p className="m-0 text-bad">{formError}</p>}
				<div className="flex flex-wrap items-center gap-2">
					<Button type="submit" disabled={saving}>
						Save
					</Button>
					<Button variant="ghost" onClick={onCancel}>
						Cancel
					</Button>
					{project && (
						<Button variant="danger" onClick={() => void remove()}>
							Delete project
						</Button>
					)}
				</div>
			</form>
		</Card>
	);
}
