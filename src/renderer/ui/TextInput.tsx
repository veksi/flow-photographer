import type { ComponentProps } from 'react';

/**
 * - `box`: the window's input, with a border and a fill.
 * - `inline`: a row's name, which shows its box only on hover, on focus and when invalid.
 * - `bare`: no box at all, for an input that sits inside a box of its own (the box then shows the focus).
 */
type Variant = 'box' | 'inline' | 'bare';

const shared = 'min-w-0 flex-1 text-text placeholder:text-muted';
const ring = 'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus';
const variants: Record<Variant, string> = {
	box: `h-[42px] rounded-[10px] border border-input-line bg-input px-3.5 text-[15px] read-only:text-muted focus-visible:border-btn-line ${ring} aria-invalid:border-bad-fg`,
	inline: `h-[34px] rounded-lg border border-transparent bg-transparent px-2.5 text-sm hover:border-input-line ${ring} aria-invalid:border-bad-fg aria-invalid:bg-panel`,
	bare: 'appearance-none overflow-hidden border-0 bg-transparent p-0 text-[15px] text-ellipsis outline-none',
};

/** A text input with the window's input look. */
export function TextInput({ variant = 'box', className, ...rest }: ComponentProps<'input'> & { variant?: Variant }) {
	return <input className={`${shared} ${variants[variant]} ${className ?? ''}`} {...rest} />;
}
