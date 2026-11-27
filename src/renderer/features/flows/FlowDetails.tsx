import type { Access } from '../../../shared/types.ts';
import { Field } from '../../ui/Field.tsx';
import { PageTitle } from '../../ui/PageTitle.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { TextInput } from '../../ui/TextInput.tsx';
import { accessLabels, accessValues } from './accessLabels.ts';
import type { EditFieldName } from './editErrors.ts';

const accessOptions = accessValues.map((value) => ({ value, label: accessLabels[value] }));

/** The editor's Details panel: its title, the name and start path, and whether the flow starts logged in. */
export function FlowDetails({
	title,
	name,
	start,
	access,
	errors,
	onName,
	onStart,
	onAccess,
}: {
	title: string;
	name: string;
	start: string;
	access: Access;
	errors: Partial<Record<EditFieldName, string>>;
	onName: (name: string) => void;
	onStart: (start: string) => void;
	onAccess: (access: Access) => void;
}) {
	return (
		<section className="grid gap-[18px] rounded-[14px] border border-line bg-panel px-[22px] pt-5 pb-[22px]">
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
						className="font-mono text-sm"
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
		</section>
	);
}
