import { useQueryClient } from '@tanstack/react-query';
import { useState, type KeyboardEvent } from 'react';
import type { DesignLink, Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Field, fieldAria } from '../../ui/Field.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { TextInput } from '../../ui/TextInput.tsx';

/**
 * A small modal dialog that asks for the Figma link of one screen's frame. Main checks the link: a refusal is shown under
 * the field and the dialog stays open. The dialog is drawn outside the editor's form, so Enter and Save never send that
 * form; Escape, Cancel and a click on the backdrop close without a call.
 *
 * @param current The screen's link now; its address fills the field.
 * @param onClose Close the dialog (it closes by going away).
 */
export function LinkDesignDialog({
	project,
	flowId,
	screenId,
	current,
	onClose,
}: {
	project: Project;
	flowId: string;
	screenId: string;
	current: DesignLink | null;
	onClose: () => void;
}) {
	const bridge = useBridge();
	const client = useQueryClient();
	const [text, setText] = useState(current?.url ?? '');
	const [error, setError] = useState('');
	const [saving, setSaving] = useState(false);

	async function save() {
		if (saving) return;

		setSaving(true);
		setError('');
		try {
			const result = await bridge.linkDesign(project.id, flowId, screenId, text);

			if (!result.ok) return setError(result.error);

			// A new link changes what an open comparison shows, too.
			await Promise.all([
				client.invalidateQueries({ queryKey: keys.designLinks(project.id) }),
				client.invalidateQueries({ queryKey: keys.designReviews(project.id) }),
			]);
			onClose();
		} catch (failure) {
			setError(`Couldn't save the link: ${errorText(failure)}`);
		} finally {
			setSaving(false);
		}
	}

	function onKeyDown(event: KeyboardEvent) {
		if (event.key !== 'Enter') return;

		event.preventDefault();
		void save();
	}

	return (
		<Modal open onClose={onClose} labelledBy="link-design-title">
			<div className="grid gap-5 p-7">
				<h2 id="link-design-title" className="m-0 text-xl font-medium">
					Link design frame
				</h2>
				<Field
					label="Figma link"
					htmlFor="link-design-url"
					hint="Right-click the frame in Figma, Copy link to selection."
					error={error}
				>
					<TextInput
						id="link-design-url"
						value={text}
						autoFocus
						spellCheck={false}
						onChange={(event) => setText(event.target.value)}
						onKeyDown={onKeyDown}
						{...fieldAria('link-design-url', { hint: 'hint', error })}
					/>
				</Field>
				<div className="flex justify-end gap-2.5">
					<Button variant="secondary" onClick={onClose}>
						Cancel
					</Button>
					<Button onClick={() => void save()} disabled={saving}>
						Save
					</Button>
				</div>
			</div>
		</Modal>
	);
}
