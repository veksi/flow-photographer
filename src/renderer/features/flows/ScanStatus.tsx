import type { FlowList, Project, ScanEvent } from '../../../shared/types.ts';
import { timeAgo } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';

/** The line under the Flows title: what the scan is doing, how it ended, or when the flows were last scanned. */
export function ScanStatus({
	project,
	list,
	scan,
	onCancel,
}: {
	project: Project;
	list: FlowList | undefined;
	scan: ScanEvent | null;
	onCancel: () => void;
}) {
	if (scan?.state === 'scanning' || scan?.state === 'checking') {
		return (
			<div className="flex flex-wrap items-center gap-2">
				<p className="my-3.5 text-muted" aria-live="polite">
					{scan.message ?? 'Scanning…'}
				</p>
				<Button variant="link" onClick={onCancel}>
					Cancel
				</Button>
			</div>
		);
	}

	let text = '';
	let failed = false;

	if (scan?.state === 'failed') {
		text = scan.message ?? 'The scan failed.';
		failed = true;
	} else if (scan?.state === 'done') text = scan.message ?? 'Scan finished.';
	else if (scan?.state === 'cancelled') text = 'Scan cancelled.';
	else if (!project.appRepo) text = 'Add the app repo to the project (Edit) to scan it for flows.';
	else if (list?.scannedAt) text = `Scanned ${timeAgo(list.scannedAt)}.`;

	if (!text) return null;

	return (
		<p className={failed ? 'm-0 text-bad' : 'my-3.5 text-muted'} aria-live="polite">
			{text}
		</p>
	);
}
