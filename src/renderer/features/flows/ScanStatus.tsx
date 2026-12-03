import type { FlowList, Project, ScanEvent } from '../../../shared/types.ts';
import { timeAgo } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { UsageMeter } from '../usage/UsageMeter.tsx';

/** What the scan is doing, how it ended, or when the flows were last scanned: a line in the Flows panel's header. */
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
	if (scan?.state === 'detecting' || scan?.state === 'scanning' || scan?.state === 'checking') {
		return (
			<div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
				<p className="m-0 text-[13px] text-muted" aria-live="polite">
					{scan.message ?? 'Scanning…'}
				</p>
				<UsageMeter job="scan" projectId={project.id} />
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
	// A scan the app stopped says why; one the designer cancelled carries no message.
	else if (scan?.state === 'cancelled') text = scan.message ?? 'Scan cancelled.';
	else if (!project.appRepo) text = 'Add the app repo to the project (Edit) to scan it for flows.';
	else if (list?.scannedAt) text = `Scanned ${timeAgo(list.scannedAt)}.`;

	if (!text) return <div className="flex-1" />;

	return (
		<p
			className={`m-0 min-w-0 flex-1 text-right text-[13px] ${failed ? 'text-bad-fg' : 'text-muted'}`}
			aria-live="polite"
		>
			{text}
		</p>
	);
}
