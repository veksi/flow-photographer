import type { ReactNode } from 'react';

/** A message about something that went wrong, announced to screen readers. */
export function Notice({ children }: { children: ReactNode }) {
	return (
		<p
			role="status"
			className="m-0 max-w-[760px] rounded-[10px] border border-bad-dot bg-bad-bg px-3.5 py-2.5 text-bad-fg"
		>
			{children}
		</p>
	);
}
