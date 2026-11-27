import type { ButtonHTMLAttributes } from 'react';

/** A sidebar entry. The one for the page being shown carries `aria-current="page"`. */
export function NavButton({
	current,
	className,
	...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { current: boolean }) {
	return (
		<button
			type="button"
			aria-current={current ? 'page' : undefined}
			className={`flex w-full cursor-pointer items-center gap-2 overflow-hidden rounded-lg border border-transparent bg-transparent px-3 py-1.5 text-left text-ellipsis whitespace-nowrap text-text hover:bg-line aria-[current=page]:border-line aria-[current=page]:bg-surface aria-[current=page]:font-semibold aria-[current=page]:hover:bg-surface ${className ?? ''}`}
			{...rest}
		/>
	);
}
