import type { CaptureEntry, Flow, ImageKind, Project, Screen } from '../../../shared/types.ts';
import { useCaptureImage } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { ImageCanvas } from '../../ui/ImageCanvas.tsx';

/** The version (the hash) that tells `useCaptureImage` which picture to read; undefined when the entry has none of that kind. */
function versionOf(entry: CaptureEntry, which: ImageKind): string | undefined {
	if (which === 'previous') return entry.previous?.sha256;
	if (which === 'diff') return entry.diff === null ? undefined : entry.sha256;

	return entry.sha256;
}

const missing: Record<ImageKind, string> = {
	previous: 'There is no earlier picture of this variant.',
	current: 'There is no picture saved for this variant.',
	diff: 'There is no difference image for this variant.',
};

/** One picture of a variant, with no scrolling box of its own, or why there is none. */
export function BeforeAfterShot({
	project,
	flow,
	screen,
	variant,
	entry,
	which,
	label,
	scroll = false,
}: {
	project: Project;
	flow: Flow;
	screen: Screen;
	variant: string;
	entry: CaptureEntry;
	which: ImageKind;
	label: string;
	scroll?: boolean;
}) {
	const image = useCaptureImage(project.id, flow.id, screen.id, variant, which, versionOf(entry, which));

	if (versionOf(entry, which) === undefined) return <p className="m-0 p-4 text-muted">{missing[which]}</p>;
	if (image.isError)
		return <p className="m-0 p-4 text-bad-fg">{`Couldn't read the picture: ${errorText(image.error)}`}</p>;
	if (image.data === null) return <p className="m-0 p-4 text-muted">{missing[which]}</p>;
	if (!image.data) return <p className="m-0 p-4 text-muted">Loading the picture…</p>;

	return <ImageCanvas bytes={image.data} label={label} scroll={scroll} />;
}
