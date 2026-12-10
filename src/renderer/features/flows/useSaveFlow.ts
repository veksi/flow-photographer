import { useState, type FormEvent } from 'react';
import type { Access, Flow, FlowEdit, FlowList } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { errorText } from '../../lib/text.ts';
import { editErrors, type EditFieldName } from './editErrors.ts';
import type { ScreenRow } from './screenRow.ts';

/**
 * Saving the flow the editor shows: the form's submit, whether it is going, and what a refusal says (per field, per row
 * and for the form as a whole).
 *
 * @param existing The flow being edited; undefined for a new one.
 * @param form What the designer typed.
 * @param onSaved Gets the saved list.
 */
export function useSaveFlow(
	projectId: string,
	existing: Flow | undefined,
	form: { name: string; start: string; access: Access; notes: string; rows: ScreenRow[] },
	onSaved: (list: FlowList) => void
) {
	const bridge = useBridge();
	const [errors, setErrors] = useState<Partial<Record<EditFieldName, string>>>({});
	const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
	const [formError, setFormError] = useState('');
	const [saving, setSaving] = useState(false);
	const { name, start, access, notes, rows } = form;

	/** Saves this flow alone, then hands over the saved list; or shows what was refused. */
	async function save(event: FormEvent) {
		event.preventDefault();

		const edited: FlowEdit = {
			...(existing && { id: existing.id }),
			name,
			start: start.trim(),
			// Only a choice the designer made, or a new flow's: a scan may have filled in the stored one meanwhile.
			...((!existing || access !== existing.access) && { access }),
			notes,
			state: existing?.state ?? 'active',
			screens: rows.map((row) => ({
				...(row.id && { id: row.id }),
				name: row.name,
				kind: row.kind,
				deleted: row.deleted,
			})),
		};

		setSaving(true);
		setErrors({});
		setInvalid(new Set());
		setFormError('');

		try {
			const result = await bridge.saveFlows(projectId, [edited]);

			if (result.ok) return onSaved(result.list);

			// Only this flow was sent, so its errors are keyed by position 0.
			const shown = editErrors(result.errors, 0, rows.length);

			setErrors(shown.fields);
			setInvalid(new Set([...shown.badRows].map((row) => rows[row]?.key).filter((key) => key !== undefined)));
			setFormError(shown.formError);
		} catch (error) {
			setFormError(errorText(error));
		}
		setSaving(false);
	}

	return { save, saving, errors, invalid, formError, setFormError };
}
