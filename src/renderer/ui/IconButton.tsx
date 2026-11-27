import type { ButtonHTMLAttributes } from 'react';
import { Icon, type IconName } from './Icon.tsx';

const sizes = { normal: 'size-8', small: 'size-[30px]' };

/** A square, borderless button with just an icon, so its name must come from `aria-label`. */
export function IconButton({
	icon,
	iconSize = 14,
	size = 'normal',
	className,
	...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children'> & {
	'aria-label': string;
	icon: IconName;
	iconSize?: number;
	size?: keyof typeof sizes;
}) {
	return (
		<button
			type="button"
			className={`grid cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-soft hover:bg-card-on focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent ${sizes[size]} ${className ?? ''}`}
			{...rest}
		>
			<Icon name={icon} size={iconSize} />
		</button>
	);
}
