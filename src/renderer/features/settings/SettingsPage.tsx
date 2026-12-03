import { useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { defaultSettings } from '../../../shared/settings-defaults.ts';
import { claudeJobs, modelChoices } from '../../../shared/types.ts';
import type { AppSettings, ClaudeJob, ModelChoice } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, useSettings } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Caption } from '../../ui/Caption.tsx';
import { Card } from '../../ui/Card.tsx';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { Field, fieldAria } from '../../ui/Field.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { PageTitle } from '../../ui/PageTitle.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { TextInput } from '../../ui/TextInput.tsx';

const jobLabels: Record<ClaudeJob, string> = {
	scan: 'Scan',
	capture: 'Screenshots',
	explain: 'Explain changes',
	review: 'Compare with design',
};

const modelLabels: Record<ModelChoice, string> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus' };

const percentFields = ['warnRunPercent', 'warnPlanPercent', 'stopRunPercent'] as const;

type PercentField = (typeof percentFields)[number];

/** What the form holds: the settings, with the percentages as the text being typed. */
type Draft = Omit<AppSettings, PercentField> & Record<PercentField, string>;

const toDraft = (settings: AppSettings): Draft => ({
	...settings,
	models: { ...settings.models },
	warnRunPercent: String(settings.warnRunPercent),
	warnPlanPercent: String(settings.warnPlanPercent),
	stopRunPercent: String(settings.stopRunPercent),
});

/** Text that is no whole number goes as 0, which main refuses with its own message under the field. */
const whole = (text: string) => (/^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : 0);

const toSettings = (draft: Draft): AppSettings => ({
	...draft,
	warnRunPercent: whole(draft.warnRunPercent),
	warnPlanPercent: whole(draft.warnPlanPercent),
	stopRunPercent: whole(draft.stopRunPercent),
});

const modelOptions = (job: ClaudeJob) =>
	modelChoices.map((choice) => ({
		value: choice,
		label: choice === defaultSettings.models[job] ? `${modelLabels[choice]} (default)` : modelLabels[choice],
	}));

/** The app's settings, for every project on this Mac: which Claude model each job runs on, and the usage limits. */
export function SettingsPage() {
	const { data: saved, error } = useSettings();

	return (
		<div className="grid max-w-[760px] gap-[18px]">
			<PageTitle>Settings</PageTitle>
			{error && <Notice>{errorText(error)}</Notice>}
			{saved && <SettingsForm saved={saved} />}
		</div>
	);
}

function SettingsForm({ saved }: { saved: AppSettings }) {
	const bridge = useBridge();
	const client = useQueryClient();
	const captionId = useId();
	const [draft, setDraft] = useState<Draft>(() => toDraft(saved));
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [formError, setFormError] = useState('');
	const [saving, setSaving] = useState(false);
	const change = (next: Partial<Draft>) => setDraft((current) => ({ ...current, ...next }));
	const unchanged = JSON.stringify(draft) === JSON.stringify(toDraft(saved));

	async function save(event: FormEvent) {
		event.preventDefault();
		setSaving(true);
		setErrors({});
		setFormError('');

		try {
			const result = await bridge.saveSettings(toSettings(draft));

			if (result.ok) {
				client.setQueryData(keys.settings, result.settings);
				setDraft(toDraft(result.settings));
			} else setErrors(result.errors);
		} catch (error) {
			setFormError(errorText(error));
		}
		setSaving(false);
	}

	function reset() {
		setDraft(toDraft(defaultSettings));
		setErrors({});
		setFormError('');
	}

	return (
		<form className="grid gap-[18px]" onSubmit={(event) => void save(event)}>
			<Card aria-labelledby={captionId} className="grid gap-5">
				<Caption id={captionId}>Claude</Caption>
				<div className="grid gap-3">
					{claudeJobs.map((job) => (
						<div key={job} className="grid gap-1.5">
							<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
								<span className="text-[13px] font-medium">{jobLabels[job]}</span>
								<div className="w-[340px] max-w-full">
									<Segmented
										label={jobLabels[job]}
										options={modelOptions(job)}
										value={draft.models[job]}
										onChange={(model) => change({ models: { ...draft.models, [job]: model } })}
									/>
								</div>
							</div>
							{errors[`models.${job}`] && <p className="m-0 text-xs text-bad-fg">{errors[`models.${job}`]}</p>}
						</div>
					))}
				</div>
				<Checkbox
					asSwitch
					label="Try screens it couldn't reach again with Opus"
					checked={draft.opusRetry}
					onChange={(event) => change({ opusRetry: event.target.checked })}
				/>
				<PercentInput
					name="warnRunPercent"
					label="Warn when one run uses"
					unit="% of the 5-hour limit"
					value={draft.warnRunPercent}
					onChange={(warnRunPercent) => change({ warnRunPercent })}
					error={errors.warnRunPercent}
				/>
				<PercentInput
					name="warnPlanPercent"
					label="Warn when the plan passes"
					unit="%"
					value={draft.warnPlanPercent}
					onChange={(warnPlanPercent) => change({ warnPlanPercent })}
					error={errors.warnPlanPercent}
				/>
				<div className="grid gap-2.5">
					<PercentInput
						name="stopRunPercent"
						label="Stop a run that uses"
						unit="% of the 5-hour limit"
						value={draft.stopRunPercent}
						onChange={(stopRunPercent) => change({ stopRunPercent })}
						error={errors.stopRunPercent}
					/>
					<Checkbox
						asSwitch
						label="Stop a run on its own"
						checked={draft.stopEnabled}
						onChange={(event) => change({ stopEnabled: event.target.checked })}
					/>
				</div>
			</Card>
			{formError && <Notice>{formError}</Notice>}
			<div className="flex flex-wrap items-center justify-between gap-4 pt-1">
				<Button variant="ghost" onClick={reset}>
					Reset to defaults
				</Button>
				<Button type="submit" disabled={saving || unchanged}>
					Save
				</Button>
			</div>
		</form>
	);
}

/** A percentage with what it is a percentage of after it. */
function PercentInput({
	name,
	label,
	unit,
	value,
	onChange,
	error,
}: {
	name: PercentField;
	label: string;
	unit: string;
	value: string;
	onChange: (value: string) => void;
	error?: string;
}) {
	const id = `field-${name}`;

	return (
		<Field label={label} htmlFor={id} error={error}>
			<div className="flex items-center gap-2.5">
				<TextInput
					id={id}
					inputMode="numeric"
					value={value}
					className="max-w-[72px]"
					onChange={(event) => onChange(event.target.value)}
					{...fieldAria(id, { error })}
				/>
				<span className="text-muted">{unit}</span>
			</div>
		</Field>
	);
}
