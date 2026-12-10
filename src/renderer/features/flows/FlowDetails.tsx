import { maxFlowNotes } from '../../../shared/by-hand.ts';
import type { Access } from '../../../shared/types.ts';
import { Card } from '../../ui/Card.tsx';
import { Field, fieldAria } from '../../ui/Field.tsx';
import { PageTitle } from '../../ui/PageTitle.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { TextArea } from '../../ui/TextArea.tsx';
import { TextInput } from '../../ui/TextInput.tsx';
import { accessLabels, accessValues } from './accessLabels.ts';
import type { EditFieldName } from './editErrors.ts';

const notesHint = 'Sent to Claude with this flow. Never write a password, a code or a link here.';

const accessOptions = accessValues.map((value) => ({ value, label: accessLabels[value] }));

/**
 * The editor's Details panel: its title, the name and start path, whether the flow starts logged in, and the notes sent
 * to Claude with the flow.
 */
export function FlowDetails({
	title,
	name,
	start,
	access,
	notes,
	errors,
	onName,
	onStart,
	onAccess,
	onNotes,
}: {
	title: string;
	name: string;
	start: string;
	access: Access;
	notes: string;
	errors: Partial<Record<EditFieldName, string>>;
	onName: (name: string) => void;
	onStart: (start: string) => void;
	onAccess: (access: Access) => void;
	onNotes: (notes: string) => void;
}) {
	return (
		<Card className="grid gap-[18px]">
			<PageTitle>{title}</PageTitle>
			<div className="grid grid-cols-2 gap-4">
				<Field label="Name" htmlFor="flow-name" error={errors.name}>
					<TextInput id="flow-name" value={name} autoFocus onChange={(event) => onName(event.target.value)} />
				</Field>
				<Field label="Starts at (path)" htmlFor="flow-start" error={errors.start}>
					<TextInput
						id="flow-start"
						value={start}
						placeholder="/offers/new"
						className="text-sm"
						onChange={(event) => onStart(event.target.value)}
					/>
				</Field>
			</div>
			<div className="grid gap-1.5">
				<div className="flex flex-wrap items-center gap-3.5">
					<span aria-hidden="true" className="text-[13px] font-medium">
						The flow starts
					</span>
					<Segmented label="The flow starts" options={accessOptions} value={access} onChange={onAccess} />
				</div>
				{errors.access && <p className="m-0 text-xs text-bad-fg">{errors.access}</p>}
			</div>
			<Field label="Notes for Claude" htmlFor="flow-notes" hint={notesHint} error={errors.notes}>
				<TextArea
					id="flow-notes"
					rows={3}
					maxLength={maxFlowNotes}
					value={notes}
					onChange={(event) => onNotes(event.target.value)}
					{...fieldAria('flow-notes', { hint: notesHint, error: errors.notes })}
				/>
			</Field>
		</Card>
	);
}
