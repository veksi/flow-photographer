import { useQueryClient } from '@tanstack/react-query';
import type { RunJob, UsageWarning } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, useUsageWarnings } from '../../lib/queries.ts';
import { Button } from '../../ui/Button.tsx';

/**
 * The notices about Claude use, over whichever page is open: a run that uses a lot (with Cancel, which cancels that
 * run), a plan limit that is nearly used, and a run the app stopped. Each stays until it is dismissed; a run's notice
 * also goes when the run ends (`lib/events.ts`).
 */
export function UsageWarnings() {
	const bridge = useBridge();
	const client = useQueryClient();
	const { data: warnings = [] } = useUsageWarnings();
	const cancels: Record<RunJob, () => Promise<void>> = {
		scan: () => bridge.cancelScan(),
		capture: () => bridge.cancelCapture(),
		review: () => bridge.cancelDesignReview(),
		// Placing runs inside a capture run; Task 10 gives it its own cancel.
		figma: () => bridge.cancelCapture(),
	};

	if (!warnings.length) return null;

	const dismiss = (id: string) =>
		client.setQueryData<UsageWarning[]>(keys.usageWarnings, (shown = []) => shown.filter((other) => other.id !== id));

	return (
		<ul className="m-0 grid max-w-[920px] list-none gap-2 p-0">
			{warnings.map(({ id, kind, job, text }) => (
				<li
					key={id}
					role="status"
					className="flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-xl border border-warn-line bg-warn-bg px-4 py-2.5"
				>
					<p className="m-0 min-w-0 flex-1 text-warn-ink">{text}</p>
					<div className="flex items-center gap-1">
						{kind === 'run' && job && (
							<Button variant="secondary" size="small" onClick={() => void cancels[job]()}>
								Cancel
							</Button>
						)}
						<Button variant="ghost" size="small" onClick={() => dismiss(id)}>
							Dismiss
						</Button>
					</div>
				</li>
			))}
		</ul>
	);
}
