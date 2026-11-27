import type { HTMLAttributes, ReactNode } from 'react';

/** A labelled input with an optional hint under it and the error from a failed save. Inputs inside get the window's input look. */
export function Field({
	label,
	htmlFor,
	hint,
	error,
	children,
}: {
	label: string;
	htmlFor: string;
	hint?: string;
	error?: string;
	children: ReactNode;
}) {
	return (
		<div className="grid gap-1 [&_input]:min-w-0 [&_input]:flex-1 [&_input]:rounded-lg [&_input]:border [&_input]:border-line [&_input]:bg-bg [&_input]:px-2.5 [&_input]:py-1.5 [&_input]:text-text [&_input]:read-only:text-muted">
			<label htmlFor={htmlFor} className="font-semibold">
				{label}
			</label>
			{children}
			{hint && <p className="m-0 text-muted">{hint}</p>}
			{error && <p className="m-0 text-bad">{error}</p>}
		</div>
	);
}

/** An input with a button next to it (e.g. "Choose…"). */
export function FieldRow(props: HTMLAttributes<HTMLDivElement>) {
	return <div className="flex gap-2" {...props} />;
}
