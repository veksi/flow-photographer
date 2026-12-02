import { Field, fieldAria } from '../../ui/Field.tsx';
import { TextArea } from '../../ui/TextArea.tsx';

/** A labelled text area for the project form. */
export function TextAreaField({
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
