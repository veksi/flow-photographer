import type { ReactNode } from 'react';

/** A row of checkboxes under a label, with the error from a failed save. */
export function CheckGroup({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
	return (
		<fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
			<legend className="mb-2 p-0 text-[13px] font-medium">{label}</legend>
			<div className="flex flex-wrap gap-x-5 gap-y-2">{children}</div>
			{error && <p className="m-0 text-xs text-bad-fg">{error}</p>}
		</fieldset>
	);
}
