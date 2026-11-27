import type { ComponentProps } from 'react';

/** A text input with the window's input look. */
export function TextInput({ className, ...rest }: ComponentProps<'input'>) {
	return (
		<input
			className={`h-10 min-w-0 flex-1 rounded-[10px] border border-input-line bg-input px-3.5 text-[15px] text-text outline-none placeholder:text-muted read-only:text-muted focus-visible:border-btn-line focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent aria-invalid:border-bad-fg ${className ?? ''}`}
			{...rest}
		/>
	);
}
