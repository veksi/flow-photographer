import { useMemo, useState } from 'react';
import type { DesignReviewView, Project, Screen } from '../../../shared/types.ts';
import { errorText } from '../../lib/text.ts';
import { Caption } from '../../ui/Caption.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { ImageCanvas } from '../../ui/ImageCanvas.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { DesignReviewSide } from './DesignReviewSide.tsx';
import { useDesignReview } from './useDesignReview.ts';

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
	const { view, event, running, start, cancel } = useDesignReview(project, { flowId, screenId: screen.id });
	const [focus, setFocus] = useState<number | null>(null);
	const shown = view.data;
	const review = shown?.review ?? null;
	const areas = useMemo(
		() => review?.result.differences.map(({ area }, index) => ({ ...area, label: String(index + 1) })),
		[review]
	);

	return (
		<Modal open onClose={onClose} labelledBy="design-review-title" size="full">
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
						<DesignReviewSide
							projectId={project.id}
							shown={shown}
							event={event}
							running={running}
							onStart={() => void start()}
							onCancel={cancel}
							focus={focus}
							onFocus={setFocus}
						/>
					</div>
				)}
			</div>
		</Modal>
	);
}
