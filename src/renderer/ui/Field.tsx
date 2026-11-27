import type { HTMLAttributes, ReactNode } from 'react';

/** What the input of a `Field` needs so a screen reader reads its hint and error with it. */
export function fieldAria(htmlFor: string, { hint, error }: { hint?: string; error?: string }) {
	const describedBy = [error && `${htmlFor}-error`, hint && `${htmlFor}-hint`].filter(Boolean).join(' ');

	return { 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy || undefined };
}

/** A labelled input with the error from a failed save and an optional hint under it. */
export function Field({
	label,
	htmlFor,
	hint,
	error,
	optional,
	children,
}: {
	label: string;
	htmlFor: string;
	hint?: string;
	error?: string;
	optional?: boolean;
	children: ReactNode;
}) {
	return (
		<div className="grid gap-1.5">
			<div className="flex items-baseline gap-1.5 text-[13px]">
				<label htmlFor={htmlFor} className="font-medium">
					{label}
				</label>
				{optional && <span className="text-muted">optional</span>}
			</div>
			{children}
			{error && (
				<p id={`${htmlFor}-error`} className="m-0 text-xs text-bad-fg">
					{error}
				</p>
			)}
			{hint && (
				<p id={`${htmlFor}-hint`} className="m-0 text-xs text-muted">
					{hint}
				</p>
			)}
		</div>
	);
}

/** An input with a button next to it (e.g. "Choose…"). */
export function FieldRow(props: HTMLAttributes<HTMLDivElement>) {
	return <div className="flex gap-2" {...props} />;
}
