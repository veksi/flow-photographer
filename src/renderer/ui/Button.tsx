import type { ButtonHTMLAttributes } from 'react';

type Variant = 'primary' | 'ghost' | 'link' | 'danger';
type Size = 'normal' | 'small';

const variants: Record<Variant, string> = {
	primary: 'border-accent bg-accent text-accent-text',
	ghost: 'border-accent bg-transparent text-accent',
	link: 'border-transparent bg-transparent text-accent underline',
	// Outlined like a ghost button, pushed to the end of its row.
	danger: 'ml-auto border-bad bg-transparent text-bad',
};

const sizes: Record<Size, string> = {
	normal: 'px-3 py-1.5',
	small: 'px-2 py-[3px]',
};

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size };

export function Button({ variant = 'primary', size = 'normal', type = 'button', className, ...rest }: Props) {
	const padding = variant === 'link' ? 'px-1 py-1.5' : sizes[size];

	return (
		<button
			type={type}
			className={`cursor-pointer rounded-lg border ${padding} ${variants[variant]} disabled:cursor-not-allowed disabled:opacity-50 ${className ?? ''}`}
			{...rest}
		/>
	);
}
