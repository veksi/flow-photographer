import { useState } from 'react';
import type { FigmaPlacementResult, Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { Button } from '../../ui/Button.tsx';
import { UsageMeter } from '../usage/UsageMeter.tsx';
import { summaryLines } from './summaryText.ts';
import { useCapture } from './useCapture.ts';

/** What to do with the screenshots just placed in Figma: open the page, and compare the screens linked to a design. */
function FigmaActions({ projectId, figma }: { projectId: string; figma: FigmaPlacementResult }) {
	const bridge = useBridge();
	// The comparisons run once for a run's placement (the parent keys this by the run): the button is gone after the click.
	const [compared, setCompared] = useState(false);
	const { linked } = figma;
	const showCompare = linked.length > 0 && !compared;

	if (!figma.placed && !showCompare) return null;

	return (
		<li className="flex flex-wrap items-center gap-2 pt-1.5">
			{figma.placed > 0 && (
				<Button variant="secondary" size="small" onClick={() => void bridge.openFigmaPage(projectId)}>
					Open page
				</Button>
			)}
			{showCompare && (
				<Button
					variant="secondary"
					size="small"
					onClick={() => {
						setCompared(true);
						void bridge.compareLinked(projectId, linked);
					}}
				>
					{`Compare linked screens (${linked.length})`}
				</Button>
			)}
		</li>
	);
}

/**
 * What the screenshot run is doing, or how it ended, in the Flows panel's header. While it runs, or places the screenshots
 * in Figma, it is a line with Cancel, where the scan's line sits (the run wins over the scan). When it has ended, its summary, or why it failed (in the error
 * colour), is a block of its own under the header.
 */
export function CaptureStatus({ project }: { project: Project }) {
	const { event, cancel } = useCapture(project);
	const bridge = useBridge();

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

	if (event.state === 'placing') {
		return (
			<div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
				<p className="m-0 text-[13px] text-muted" aria-live="polite">
					Placing in Figma
				</p>
				{event.placing && (
					<p className="m-0 text-[13px] text-muted">{`Placed ${event.placing.placed} of ${event.placing.total}`}</p>
				)}
				<UsageMeter job="figma" projectId={project.id} />
				<Button variant="link" onClick={() => void bridge.cancelFigmaPlacement(project.id)}>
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
			{event.summary?.figma && (
				<FigmaActions key={event.summary.finishedAt} projectId={project.id} figma={event.summary.figma} />
			)}
		</ul>
	);
}
