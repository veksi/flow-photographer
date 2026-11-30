import { captureWidths, detectors } from '../../../shared/types.ts';
import type { CaptureWidth, Detector } from '../../../shared/types.ts';
import { CheckGroup } from '../../ui/CheckGroup.tsx';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { Field, fieldAria } from '../../ui/Field.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { TextArea } from '../../ui/TextArea.tsx';
import { TextInput } from '../../ui/TextInput.tsx';
import type { CaptureDraft, ThemeChoice } from './captureDraft.ts';

const themeOptions: { value: ThemeChoice; label: string }[] = [
	{ value: 'light', label: 'Light' },
	{ value: 'dark', label: 'Dark' },
	{ value: 'both', label: 'Both' },
];

const languagesHint =
	'Browser locales such as en, hr or sl, separated by commas. Apps that keep the language in the address need it in the start path.';

const detectorLabels: Record<Detector, string> = {
	email: 'Emails',
	iban: 'IBANs',
	phone: 'Phone numbers',
	card: 'Card numbers',
};

function TextAreaField({
	name,
	label,
	value,
	onChange,
	error,
	hint,
	placeholder,
}: {
	name: string;
	label: string;
	value: string;
	onChange: (value: string) => void;
	error?: string;
	hint?: string;
	placeholder?: string;
}) {
	const id = `field-${name}`;

	return (
		<Field label={label} htmlFor={id} hint={hint} error={error}>
			<TextArea
				id={id}
				value={value}
				placeholder={placeholder}
				spellCheck={false}
				onChange={(event) => onChange(event.target.value)}
				{...fieldAria(id, { hint, error })}
			/>
		</Field>
	);
}

/**
 * The settings for taking screenshots, in the form's Screenshots panel: the widths, themes and languages a screen is taken
 * in, what is covered, where the app may write and whether Claude may submit forms.
 *
 * @param errors The errors of a failed save, by the keys main uses (`variants.languages`, ...).
 */
export function CaptureSettingsFields({
	draft,
	onChange,
	errors,
}: {
	draft: CaptureDraft;
	onChange: (change: Partial<CaptureDraft>) => void;
	errors: Record<string, string>;
}) {
	const toggleWidth = (width: CaptureWidth, on: boolean) =>
		onChange({ widths: on ? [...draft.widths, width] : draft.widths.filter((other) => other !== width) });

	return (
		<>
			<CheckGroup label="Widths" error={errors['variants.widths']}>
				{captureWidths.map((width) => (
					<Checkbox
						key={width}
						label={String(width)}
						checked={draft.widths.includes(width)}
						onChange={(event) => toggleWidth(width, event.target.checked)}
					/>
				))}
			</CheckGroup>
			<div className="grid gap-2">
				<span className="text-[13px] font-medium">Themes</span>
				<div className="max-w-[260px]">
					<Segmented
						label="Themes"
						options={themeOptions}
						value={draft.theme}
						onChange={(theme) => onChange({ theme })}
					/>
				</div>
				{errors['variants.themes'] && <p className="m-0 text-xs text-bad-fg">{errors['variants.themes']}</p>}
				<p className="m-0 text-xs text-muted">Apps with their own theme switch may ignore this.</p>
			</div>
			<Field label="Languages" htmlFor="field-languages" error={errors['variants.languages']} hint={languagesHint}>
				<TextInput
					id="field-languages"
					value={draft.languages}
					placeholder="The app's own language"
					spellCheck={false}
					onChange={(event) => onChange({ languages: event.target.value })}
					{...fieldAria('field-languages', {
						error: errors['variants.languages'],
						hint: languagesHint,
					})}
				/>
			</Field>
			<CheckGroup label="Cover personal data">
				{detectors.map((detector) => (
					<Checkbox
						key={detector}
						label={detectorLabels[detector]}
						checked={draft.detectors[detector]}
						onChange={(event) => onChange({ detectors: { ...draft.detectors, [detector]: event.target.checked } })}
					/>
				))}
			</CheckGroup>
			<TextAreaField
				name="selectors"
				label="Also cover"
				value={draft.selectors}
				placeholder="One CSS selector per line"
				error={errors['masking.selectors']}
				onChange={(selectors) => onChange({ selectors })}
			/>
			<TextAreaField
				name="writePaths"
				label="Allowed write paths"
				value={draft.allowedWritePaths}
				placeholder="One path prefix per line"
				hint="For apps that read data with POST, such as /api/search."
				error={errors.allowedWritePaths}
				onChange={(allowedWritePaths) => onChange({ allowedWritePaths })}
			/>
			<Checkbox
				asSwitch
				label="Claude may submit forms"
				hint="Submits can create or change data. Turn this on only for a test environment."
				checked={draft.allowFormSubmit}
				onChange={(event) => onChange({ allowFormSubmit: event.target.checked })}
			/>
		</>
	);
}
