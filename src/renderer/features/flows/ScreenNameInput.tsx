import { TextInput } from '../../ui/TextInput.tsx';

/**
 * A row's name, edited in place.
 *
 * @param rowKey The row's key; the input takes the focus when it appears if `focusRef` holds it.
 * @param invalid The last save refused this row.
 */
export function ScreenNameInput({
	rowKey,
	name,
	invalid,
	focusRef,
	onChange,
}: {
	rowKey: string;
	name: string;
	invalid: boolean;
	focusRef: { current: string | null };
	onChange: (name: string) => void;
}) {
	return (
		<TextInput
			ref={(input) => {
				if (input && focusRef.current === rowKey) {
					focusRef.current = null;
					input.focus();
				}
			}}
			value={name}
			placeholder="Screen name"
			aria-label="Screen name"
			aria-invalid={invalid || undefined}
			onChange={(event) => onChange(event.target.value)}
			variant="inline"
			className="w-full"
		/>
	);
}
