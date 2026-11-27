import type { ButtonHTMLAttributes } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'link' | 'danger';
type Size = 'normal' | 'small';

const variants: Record<Variant, string> = {
	primary: 'border-accent bg-accent text-accent-text hover:brightness-110',
	secondary: 'border-btn-line bg-transparent text-text hover:bg-card-on',
	ghost: 'border-transparent bg-transparent text-muted hover:text-text',
	link: 'border-transparent bg-transparent text-red-ink underline',
	// Outlined like a secondary button, with red ink, pushed to the end of its row.
	danger: 'ml-auto border-btn-line bg-transparent text-red-ink hover:bg-red-tint',
};

const sizes: Record<Size, string> = {
	normal: 'h-10 px-5',
	small: 'h-8 px-3.5 text-[13px]',
};

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size };

export function Button({ variant = 'primary', size = 'normal', type = 'button', className, ...rest }: Props) {
	const shape = variant === 'link' ? 'px-1 py-1.5' : `${sizes[size]} rounded-full`;

	return (
		<button
			type={type}
			className={`inline-flex cursor-pointer items-center justify-center gap-2 border font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 ${shape} ${variants[variant]} ${className ?? ''}`}
			{...rest}
		/>
	);
}
