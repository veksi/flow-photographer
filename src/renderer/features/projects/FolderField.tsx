import { useBridge } from '../../lib/bridge.tsx';
import { Button } from '../../ui/Button.tsx';
import { Field, FieldRow, fieldAria } from '../../ui/Field.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { TextInput } from '../../ui/TextInput.tsx';

/** A labelled folder picker for the project form: the folder is chosen with "Choose…" or emptied with the clear button. */
export function FolderField({
	name,
	label,
	value,
	onChange,
	error,
	hint,
	placeholder,
	optional,
}: {
	name: string;
	label: string;
	value: string;
	onChange: (value: string) => void;
	error?: string;
	hint?: string;
	placeholder?: string;
	optional?: boolean;
}) {
	const bridge = useBridge();
	const id = `field-${name}`;

	return (
		<Field label={label} htmlFor={id} hint={hint} error={error} optional={optional}>
			<FieldRow>
				<div className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-[10px] border border-input-line bg-input px-3 text-muted focus-within:border-btn-line focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent has-aria-invalid:border-bad-fg">
					<Icon name="folder" size={15} />
					<TextInput
						variant="bare"
						id={id}
						value={value}
						placeholder={placeholder}
						readOnly
						onChange={(event) => onChange(event.target.value)}
						{...fieldAria(id, { hint, error })}
					/>
				</div>
				<Button
					variant="secondary"
					shape="box"
					onClick={async () => {
						const folder = await bridge.pickFolder();

						if (folder) onChange(folder);
					}}
				>
					Choose…
				</Button>
				<Button variant="secondary" shape="square" aria-label={`Clear ${label}`} onClick={() => onChange('')}>
					<Icon name="close" size={12} />
				</Button>
			</FieldRow>
		</Field>
	);
}
