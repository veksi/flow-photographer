import type { HTMLAttributes } from 'react';

type Padding = 'none' | 'snug' | 'regular' | 'list';

const paddings: Record<Padding, string> = {
	none: '',
	snug: 'px-[18px] py-4',
	regular: 'px-5 pt-[18px] pb-5',
	// A panel that ends in a table or a list, which have a little spacing of their own.
	list: 'px-5 pt-[18px] pb-3.5',
};

/** A Studio panel: a rounded, outlined surface. The layout inside it (`grid gap-3`, `flex`, ...) is the caller's. */
export function Card({ padding = 'regular', className, ...rest }: HTMLAttributes<HTMLElement> & { padding?: Padding }) {
	return (
		<section
			className={`rounded-[14px] border border-line bg-panel ${paddings[padding]} ${className ?? ''}`}
			{...rest}
		/>
	);
}
