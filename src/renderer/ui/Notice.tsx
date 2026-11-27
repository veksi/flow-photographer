import type { ReactNode } from 'react';

/** A message about something that went wrong, announced to screen readers. */
export function Notice({ children }: { children: ReactNode }) {
	return (
		<p role="status" className="m-0 max-w-[760px] rounded-lg border border-bad px-3 py-2.5 text-bad">
			{children}
		</p>
	);
}
