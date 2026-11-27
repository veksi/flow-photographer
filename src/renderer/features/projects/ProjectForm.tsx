import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { Project, ProjectInput } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { PageTitle } from '../../ui/PageTitle.tsx';
import { FormFields, type FieldName } from './FormFields.tsx';
import { useDeleteProject } from './useDeleteProject.ts';

const fieldNames: FieldName[] = ['name', 'testAddress', 'appRepo', 'e2eRepo', 'figmaPage', 'screenshotFolder'];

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
			setFormError(errorText(error));
		}
		setSaving(false);
	}

	return (
		<form className="grid max-w-[760px] gap-[18px]" onSubmit={(event) => void save(event)}>
			<PageTitle subtitle={project ? undefined : 'A name and the address of its test environment are enough to start.'}>
				{project ? `Edit ${project.name}` : 'Add project'}
			</PageTitle>
			<FormFields props={props} isNew={!project} />
			{formError && <Notice>{formError}</Notice>}
			<div className="flex flex-wrap items-center justify-between gap-4 pt-1">
				<Button variant="ghost" onClick={onCancel}>
					Cancel
				</Button>
				<div className="flex flex-wrap items-center gap-2">
					{project && (
						<Button variant="danger" onClick={() => void remove()}>
							Delete project
						</Button>
					)}
					<Button type="submit" disabled={saving}>
						Save project
					</Button>
				</div>
			</div>
		</form>
	);
}
