import type { HTMLAttributes } from 'react';

/** The small uppercase label over a group: a panel's caption, a table column head, the sidebar's "Projects". */
export function Caption({ as: Tag = 'h2', className, ...rest }: HTMLAttributes<HTMLElement> & { as?: 'h2' | 'span' }) {
	return (
		<Tag
			className={`m-0 text-[11px] leading-3.5 font-medium tracking-[0.6px] text-faint uppercase ${className ?? ''}`}
			{...rest}
		/>
	);
}
