import type { SelectHTMLAttributes } from 'react';

/** A drop-down with the window's input look. */
export function Select({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
	return (
		<select className={`rounded-lg border border-line bg-bg px-2 py-[5px] text-text ${className ?? ''}`} {...rest} />
	);
}
