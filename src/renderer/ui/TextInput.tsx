import type { ComponentProps } from 'react';

/** A text input with the window's input look. */
export function TextInput({ className, ...rest }: ComponentProps<'input'>) {
	return (
		<input
			className={`min-w-0 flex-1 rounded-lg border border-line bg-bg px-2.5 py-1.5 text-text read-only:text-muted aria-invalid:border-bad ${className ?? ''}`}
			{...rest}
		/>
	);
}
