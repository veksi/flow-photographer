import { useBridge } from '../../lib/bridge.tsx';
import { Button } from '../../ui/Button.tsx';
import { Field, FieldRow } from '../../ui/Field.tsx';
import { TextInput } from '../../ui/TextInput.tsx';

/** A labelled folder picker for the project form: the folder is chosen with "Choose…" (or typed away with "Clear"). */
export function FolderField({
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
	const bridge = useBridge();
	const id = `field-${name}`;

	return (
		<Field label={label} htmlFor={id} hint={hint} error={error}>
			<FieldRow>
				<TextInput
					id={id}
					value={value}
					placeholder={placeholder}
					readOnly
					onChange={(event) => onChange(event.target.value)}
				/>
				<Button
					variant="ghost"
					onClick={async () => {
						const folder = await bridge.pickFolder();

						if (folder) onChange(folder);
					}}
				>
					Choose…
				</Button>
				<Button variant="ghost" onClick={() => onChange('')}>
					Clear
				</Button>
			</FieldRow>
		</Field>
	);
}
