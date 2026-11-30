import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { defaultCaptureSettings } from '../../../shared/capture-defaults.ts';
import { projectFields } from '../../../shared/types.ts';
import type { Project, ProjectField, ProjectInput } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { PageTitle } from '../../ui/PageTitle.tsx';
import { captureErrorKeys, toDraft, toSettings, type CaptureDraft } from './captureDraft.ts';
import { FormFields } from './FormFields.tsx';
import { useDeleteProject } from './useDeleteProject.ts';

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
	const [values, setValues] = useState<Record<ProjectField, string>>(() => ({
		name: project?.name ?? '',
		testAddress: project?.testAddress ?? '',
		appRepo: project?.appRepo ?? '',
		e2eRepo: project?.e2eRepo ?? '',
		figmaPage: project?.figmaPage ?? '',
		screenshotFolder: project?.screenshotFolder ?? '',
	}));
	// Next to `values`: the capture settings are lists and choices, not text.
	const [capture, setCapture] = useState<CaptureDraft>(() => toDraft(project ?? defaultCaptureSettings()));
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [formError, setFormError] = useState('');
	const [saving, setSaving] = useState(false);

	const set = (name: ProjectField, value: string) => setValues((current) => ({ ...current, [name]: value }));
	const change = (next: Partial<CaptureDraft>) => setCapture((current) => ({ ...current, ...next }));
	const props = (name: ProjectField) => ({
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

		const trimmed = Object.fromEntries(projectFields.map((name) => [name, values[name].trim() || null]));
		const input: ProjectInput = {
			...trimmed,
			name: trimmed.name ?? '',
			testAddress: trimmed.testAddress ?? '',
			...toSettings(capture),
		};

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
				if (projectFields.includes(key as ProjectField) || captureErrorKeys.some((known) => known === key)) {
					fieldErrors[key] = message;
				} else setFormError(message);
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
			<FormFields props={props} capture={{ draft: capture, onChange: change, errors }} isNew={!project} />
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
