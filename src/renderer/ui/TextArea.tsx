import type { ComponentProps } from 'react';

/** A several-line input with the window's input look. */
export function TextArea({ className, ...rest }: ComponentProps<'textarea'>) {
	return (
		<textarea
			className={`min-h-[84px] min-w-0 resize-y rounded-[10px] border border-input-line bg-input px-3.5 py-2.5 text-[14px] leading-5 text-text placeholder:text-muted focus-visible:border-btn-line focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus aria-invalid:border-bad-fg ${className ?? ''}`}
			{...rest}
		/>
	);
}
