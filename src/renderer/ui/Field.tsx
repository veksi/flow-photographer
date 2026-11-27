import type { HTMLAttributes, ReactNode } from 'react';

/** A labelled input with an optional hint under it and the error from a failed save. */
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
		<div className="grid gap-1">
			<label htmlFor={htmlFor} className="text-[13px] font-medium">
				{label}
			</label>
			{children}
			{hint && <p className="m-0 text-xs text-muted">{hint}</p>}
			{error && <p className="m-0 text-xs text-bad-fg">{error}</p>}
		</div>
	);
}

/** An input with a button next to it (e.g. "Choose…"). */
export function FieldRow(props: HTMLAttributes<HTMLDivElement>) {
	return <div className="flex gap-2" {...props} />;
}
