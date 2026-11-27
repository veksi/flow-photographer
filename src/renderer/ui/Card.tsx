import type { HTMLAttributes } from 'react';

/** A white panel on the page. A plain button directly inside it sits at its start instead of stretching. */
export function Card(props: HTMLAttributes<HTMLElement>) {
	return (
		<section
			className="grid max-w-[760px] gap-3 rounded-card border border-line bg-surface p-5 [&>button]:justify-self-start"
			{...props}
		/>
	);
}

/** The card's title row: the heading on the left, its actions on the right. */
export function CardHead(props: HTMLAttributes<HTMLDivElement>) {
	return <div className="flex items-center justify-between gap-3" {...props} />;
}
