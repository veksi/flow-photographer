import { Field, FieldRow, fieldAria } from '../../ui/Field.tsx';
import { TextInput } from '../../ui/TextInput.tsx';

/** A labelled text input for the project form. */
export function TextField({
	name,
	label,
	value,
	onChange,
	error,
	hint,
	placeholder,
	required,
	optional,
	autoFocus,
}: {
	name: string;
	label: string;
	value: string;
	onChange: (value: string) => void;
	error?: string;
	hint?: string;
	placeholder?: string;
	required?: boolean;
	optional?: boolean;
	autoFocus?: boolean;
}) {
	const id = `field-${name}`;

	return (
		<Field label={label} htmlFor={id} hint={hint} error={error} optional={optional}>
			<FieldRow>
				<TextInput
					id={id}
					value={value}
					placeholder={placeholder}
					required={required}
					autoFocus={autoFocus}
					onChange={(event) => onChange(event.target.value)}
					{...fieldAria(id, { hint, error })}
				/>
			</FieldRow>
		</Field>
	);
}
