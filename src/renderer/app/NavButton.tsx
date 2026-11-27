import type { ButtonHTMLAttributes } from 'react';

/** A sidebar row. The one for the page being shown carries `aria-current="page"` and the highlight. */
export function NavButton({
	current,
	className,
	...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { current: boolean }) {
	return (
		<button
			type="button"
			aria-current={current ? 'page' : undefined}
			className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] border-none px-2.5 text-left text-text hover:bg-row-line focus-visible:outline-2 focus-visible:outline-accent aria-[current=page]:bg-row-line ${className ?? ''}`}
			{...rest}
		/>
	);
}
