import type { SelectHTMLAttributes } from 'react';

/** A drop-down with the window's input look. */
export function Select({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
	return (
		<select
			className={`h-10 rounded-[10px] border border-input-line bg-input px-3 text-text focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${className ?? ''}`}
			{...rest}
		/>
	);
}
