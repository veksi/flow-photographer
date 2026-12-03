import type { DesignReviewEvent, DesignReviewView, StoredDesignReview } from '../../../shared/types.ts';
import { timeAgo } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { UsageMeter } from '../usage/UsageMeter.tsx';
import { kindLabels } from './kindLabels.ts';

/** The address main checked and stored. Checked again here, so the window never relies on the stored file being untouched. */
const figmaPrefix = 'https://www.figma.com/';

/** The differences Claude found, one per line. Clicking one scrolls the screenshot to its area. */
function Notes({
	review,
	focus,
	onFocus,
}: {
	review: StoredDesignReview;
	focus: number | null;
	onFocus: (index: number) => void;
}) {
	return (
		<ol className="m-0 grid list-none gap-2 p-0">
			{review.result.differences.map((difference, index) => (
				<li key={index}>
					<button
						type="button"
						onClick={() => onFocus(index)}
						className={`grid w-full cursor-pointer grid-cols-[22px_minmax(0,1fr)] gap-x-2.5 rounded-[10px] border bg-transparent p-2.5 text-left text-[13px] text-text hover:bg-card-on focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${index === focus ? 'border-accent' : 'border-line'}`}
					>
						<span className="grid size-[22px] place-items-center rounded-full bg-accent text-[11px] font-semibold text-on-accent">
							{index + 1}
						</span>
						<span className="grid min-w-0 gap-0.5">
							<span className="text-[11px] font-medium tracking-[0.6px] text-faint uppercase">
								{kindLabels[difference.kind]}
							</span>
							<span className="break-words">{difference.note}</span>
						</span>
					</button>
				</li>
			))}
		</ol>
	);
}

/** The side of the review: the buttons that start, cancel or open the comparison, and what it found. */
export function DesignReviewSide({
	projectId,
	shown,
	event,
	running,
	onStart,
	onCancel,
	focus,
	onFocus,
}: {
	projectId: string;
	shown: DesignReviewView;
	event: DesignReviewEvent | null;
	running: boolean;
	onStart: () => void;
	onCancel: () => void;
	focus: number | null;
	onFocus: (index: number) => void;
}) {
	const review = shown.review;
	const url = shown.link?.url;

	return (
		<div className="grid min-w-0 content-start gap-5">
			{!shown.link ? (
				<p className="m-0 text-[13px] text-muted">This screen has no design frame linked.</p>
			) : (
				<div className="grid justify-items-start gap-2">
					<div className="flex flex-wrap items-center gap-2">
						<Button size="small" disabled={running || shown.variant === null} onClick={onStart}>
							{review ? 'Compare again' : 'Compare with design'}
						</Button>
						{running && (
							<Button variant="secondary" size="small" onClick={onCancel}>
								Cancel
							</Button>
						)}
						{url?.startsWith(figmaPrefix) && (
							<Button variant="ghost" size="small" onClick={() => window.open(url, '_blank')}>
								Open in Figma
							</Button>
						)}
					</div>
					<p className="m-0 text-xs text-muted">Uses Claude tokens.</p>
					{running && <p className="m-0 text-[13px]">Claude is comparing with the design…</p>}
					{running && <UsageMeter job="review" projectId={projectId} />}
					{event?.state === 'failed' && event.message && (
						<p role="alert" className="m-0 text-[13px] text-bad-fg">
							{event.message}
						</p>
					)}
					{/* Stopped by the app for what it used: not an error, but the designer is told why. */}
					{event?.state === 'cancelled' && event.message && (
						<p className="m-0 text-[13px] text-muted" aria-live="polite">
							{event.message}
						</p>
					)}
					{review && shown.stale && (
						<p className="m-0 text-[13px] text-warn-fg">The screenshot changed since this comparison</p>
					)}
				</div>
			)}
			{review && (
				<div className="grid gap-3">
					<p className="m-0 text-[13px]">{review.result.summary}</p>
					<p className="m-0 text-xs text-muted">{`Compared ${timeAgo(review.at)}`}</p>
					{review.result.differences.length > 0 ? (
						<Notes review={review} focus={focus} onFocus={onFocus} />
					) : (
						<p className="m-0 text-[13px]">No differences found.</p>
					)}
				</div>
			)}
		</div>
	);
}
