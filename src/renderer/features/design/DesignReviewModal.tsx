import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { DesignReviewView, Project, Screen, StoredDesignReview } from '../../../shared/types.ts';
import { errorText, timeAgo } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Caption } from '../../ui/Caption.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { ImageCanvas } from '../../ui/ImageCanvas.tsx';
import { kindLabels } from './kindLabels.ts';
import { useDesignReview } from './useDesignReview.ts';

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
						<span className="grid size-[22px] place-items-center rounded-full bg-accent text-[11px] font-semibold text-white">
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

/** The picture of what was compared, with each difference outlined and numbered, or why there is none. */
function Picture({
	screen,
	shown,
	areas,
	focus,
}: {
	screen: Screen;
	shown: DesignReviewView;
	areas: { x: number; y: number; width: number; height: number; label: string }[] | undefined;
	focus: number | null;
}) {
	if (!shown.image) return <p className="m-0 text-muted">Couldn't show this picture.</p>;

	return <ImageCanvas bytes={shown.image} label={screen.name} areas={areas} focus={focus} />;
}

/**
 * One screen's screenshot next to what Claude found when it compared it with the screen's Figma frame: each difference
 * outlined and numbered on the picture, and listed with a note. The comparison runs only on a click and uses the designer's
 * Claude tokens. Escape, the Close button and a click on the backdrop close it; closing doesn't cancel a running
 * comparison, so the next time it is opened it shows the run, or the result.
 */
export function DesignReviewModal({
	project,
	flowId,
	screen,
	onClose,
}: {
	project: Project;
	flowId: string;
	screen: Screen;
	onClose: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const { view, event, running, start, cancel } = useDesignReview(project, { flowId, screenId: screen.id });
	const [focus, setFocus] = useState<number | null>(null);
	const shown = view.data;
	const review = shown?.review ?? null;
	const areas = useMemo(
		() => review?.result.differences.map(({ area }, index) => ({ ...area, label: String(index + 1) })),
		[review]
	);
	const url = shown?.link?.url;

	useEffect(() => {
		const element = dialog.current;

		if (element && !element.open) element.showModal();

		return () => element?.close();
	}, []);

	// A click on the backdrop has the dialog itself as its target; the padding is inside, so a click there does not.
	function onBackdropClick(event: MouseEvent) {
		if (event.target === event.currentTarget) onClose();
	}

	return (
		<dialog
			ref={dialog}
			aria-labelledby="design-review-title"
			onCancel={(cancelEvent) => {
				// The component closes the dialog by going away.
				cancelEvent.preventDefault();
				onClose();
			}}
			onClick={onBackdropClick}
			className="m-auto max-h-[calc(100vh-48px)] w-[min(1040px,calc(100vw-48px))] overflow-y-auto rounded-[18px] border border-line bg-panel p-0 text-text"
		>
			<div className="grid gap-5 p-7">
				<div className="flex items-start justify-between gap-4">
					<div className="grid min-w-0 gap-1.5">
						<Caption as="span">Design vs build</Caption>
						<h2 id="design-review-title" className="m-0 text-xl font-medium">
							{screen.name}
						</h2>
					</div>
					<IconButton aria-label="Close" icon="close" iconSize={12} onClick={onClose} />
				</div>
				{view.isError && <p className="m-0 text-bad-fg">{`Couldn't read the comparison: ${errorText(view.error)}`}</p>}
				{!shown && !view.isError && <p className="m-0 text-muted">Loading the comparison…</p>}
				{shown && (
					<div className="grid grid-cols-1 gap-6 min-[760px]:grid-cols-[minmax(0,1fr)_320px]">
						<div className="grid min-w-0 content-start gap-3">
							<Picture screen={screen} shown={shown} areas={areas} focus={focus} />
						</div>
						<div className="grid min-w-0 content-start gap-5">
							{!shown.link ? (
								<p className="m-0 text-[13px] text-muted">This screen has no design frame linked.</p>
							) : (
								<div className="grid justify-items-start gap-2">
									<div className="flex flex-wrap items-center gap-2">
										<Button size="small" disabled={running || shown.variant === null} onClick={() => void start()}>
											{review ? 'Compare again' : 'Compare with design'}
										</Button>
										{running && (
											<Button variant="secondary" size="small" onClick={cancel}>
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
									{event?.state === 'failed' && event.message && (
										<p role="alert" className="m-0 text-[13px] text-bad-fg">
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
										<Notes review={review} focus={focus} onFocus={setFocus} />
									) : (
										<p className="m-0 text-[13px]">No differences found.</p>
									)}
								</div>
							)}
						</div>
					</div>
				)}
			</div>
		</dialog>
	);
}
