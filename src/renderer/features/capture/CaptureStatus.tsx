import type { Project } from '../../../shared/types.ts';
import { Button } from '../../ui/Button.tsx';
import { UsageMeter } from '../usage/UsageMeter.tsx';
import { summaryLines } from './summaryText.ts';
import { useCapture } from './useCapture.ts';

/**
 * What the screenshot run is doing, or how it ended, in the Flows panel's header. While it runs it is a line with Cancel,
 * where the scan's line sits (the run wins over the scan). When it has ended, its summary, or why it failed (in the error
 * colour), is a block of its own under the header.
 */
export function CaptureStatus({ project }: { project: Project }) {
	const { event, cancel } = useCapture(project);

	if (!event) return null;

	if (event.state === 'starting' || event.state === 'running') {
		return (
			<div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
				<p className="m-0 text-[13px] text-muted" aria-live="polite">
					{event.message ?? 'Taking screenshots…'}
				</p>
				<UsageMeter job="capture" projectId={project.id} />
				<Button variant="link" onClick={cancel}>
					Cancel
				</Button>
			</div>
		);
	}

	const lines = event.summary ? summaryLines(event.summary, event.message) : event.message ? [event.message] : [];

	if (!lines.length) return null;

	const failed = event.state === 'failed';

	return (
		<ul
			aria-live="polite"
			className={`m-0 order-last grid w-full list-none gap-0.5 rounded-[10px] border px-3.5 py-2.5 text-[13px] ${failed ? 'border-bad-dot bg-bad-bg' : 'border-line'}`}
		>
			{lines.map((line, index) => (
				<li key={index} className={failed ? 'text-bad-fg' : index === 0 ? 'text-text' : 'text-muted'}>
					{line}
				</li>
			))}
		</ul>
	);
}
