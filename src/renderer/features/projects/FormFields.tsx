import { safeFolderName } from '../../../shared/folders.ts';
import type { ProjectField } from '../../../shared/types.ts';
import { useAppInfo } from '../../lib/queries.ts';
import { CaptureSettingsFields } from './CaptureSettingsFields.tsx';
import type { CaptureDraft } from './captureDraft.ts';
import { FolderField } from './FolderField.tsx';
import { FormSection } from './FormSection.tsx';
import { TextField } from './TextField.tsx';

/** What every field takes: its value, how to change it, and the error from a failed save. */
export type FieldProps = (name: ProjectField) => { value: string; onChange: (value: string) => void; error?: string };

/** The capture settings the form holds, how to change them, and the errors of a failed save. */
export interface CaptureFieldProps {
	draft: CaptureDraft;
	onChange: (change: Partial<CaptureDraft>) => void;
	errors: Record<string, string>;
}

/**
 * The three panels of the project form. A new project (`isNew`) shows the folder the app will make for it while the
 * folder is empty.
 */
export function FormFields({
	props,
	capture,
	isNew,
}: {
	props: FieldProps;
	capture: CaptureFieldProps;
	isNew: boolean;
}) {
	const screenshotsDir = useAppInfo().data?.screenshotsDir;

	return (
		<>
			<FormSection caption="Basics">
				<TextField name="name" label="Name" {...props('name')} required autoFocus />
				<TextField
					name="testAddress"
					label="Test environment address"
					{...props('testAddress')}
					placeholder="https://"
					hint="Where the app runs. The login window opens here."
					required
				/>
			</FormSection>
			<FormSection caption="Code and design">
				<FolderField name="appRepo" label="App repo" {...props('appRepo')} placeholder="Not set" optional />
				<FolderField name="e2eRepo" label="E2E repo" {...props('e2eRepo')} placeholder="Not set" optional />
				<TextField
					name="figmaPage"
					label="Figma page"
					{...props('figmaPage')}
					placeholder="https://www.figma.com/design/…"
					optional
				/>
			</FormSection>
			<FormSection caption="Screenshots">
				<FolderField
					name="screenshotFolder"
					label="Screenshot folder"
					{...props('screenshotFolder')}
					hint="Used when there is no Figma page."
					placeholder={isNew && screenshotsDir ? `${screenshotsDir}/${safeFolderName(props('name').value)}` : undefined}
				/>
				<CaptureSettingsFields {...capture} />
			</FormSection>
		</>
	);
}
