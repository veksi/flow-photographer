import type { ButtonHTMLAttributes } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'link' | 'danger';
type Size = 'normal' | 'small';
/** `pill` is the usual round button; `box` and `square` have the corners of an input, to sit next to one. */
type Shape = 'pill' | 'box' | 'square';

const variants: Record<Variant, string> = {
	primary: 'border-accent bg-accent text-white hover:brightness-110',
	secondary: 'border-btn-line bg-transparent text-text hover:bg-card-on',
	ghost: 'border-transparent bg-transparent text-muted hover:text-text',
	link: 'border-transparent bg-transparent text-red-ink underline',
	// Outlined like a secondary button, with red ink.
	danger: 'border-btn-line bg-transparent text-red-ink hover:bg-red-tint',
};

const sizes: Record<Size, string> = {
	normal: 'h-10 px-5',
	small: 'h-8 px-3.5 text-[13px]',
};

const shapes: Record<Shape, string> = {
	pill: 'rounded-full',
	box: 'h-10 rounded-[10px] px-3.5',
	square: 'size-10 rounded-[10px] px-0',
};

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; shape?: Shape };

export function Button({
	variant = 'primary',
	size = 'normal',
	shape = 'pill',
	type = 'button',
	className,
	...rest
}: Props) {
	const form = variant === 'link' ? 'px-1 py-1.5' : shape === 'pill' ? `${sizes[size]} ${shapes.pill}` : shapes[shape];

	return (
		<button
			type={type}
			className={`inline-flex cursor-pointer items-center justify-center gap-2 border font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 ${form} ${variants[variant]} ${className ?? ''}`}
			{...rest}
		/>
	);
}
