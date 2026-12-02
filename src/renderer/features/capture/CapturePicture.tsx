import type { CaptureEntry, Flow, Project, Screen } from '../../../shared/types.ts';
import { useCaptureImage } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { ImageCanvas } from '../../ui/ImageCanvas.tsx';

/** The picture of one variant, or why there is none. */
export function CapturePicture({
	project,
	flow,
	screen,
	variant,
	entry,
	label,
	showAreas,
}: {
	project: Project;
	flow: Flow;
	screen: Screen;
	variant: string;
	entry: CaptureEntry;
	label: string;
	showAreas: boolean;
}) {
	const image = useCaptureImage(project.id, flow.id, screen.id, variant, 'current', entry.sha256);
	const areas = showAreas
		? entry.masked.areas.map((area, index) => ({ ...area, label: String(index + 1) }))
		: undefined;

	if (image.isError) return <p className="m-0 text-bad-fg">{`Couldn't read the picture: ${errorText(image.error)}`}</p>;
	if (image.data === null) return <p className="m-0 text-muted">There is no picture saved for this variant.</p>;
	if (!image.data) return <p className="m-0 text-muted">Loading the picture…</p>;

	return <ImageCanvas bytes={image.data} label={label} areas={areas} />;
}
