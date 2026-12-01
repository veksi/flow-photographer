import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { screenChange } from '../../../shared/changes.ts';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type { CaptureEntry, CaptureRecord, Flow, ImageKind, Project, Screen } from '../../../shared/types.ts';
import { variantList } from '../../../shared/variants.ts';
import { useCaptureImage } from '../../lib/queries.ts';
import { errorText, timeAgo } from '../../lib/text.ts';
import { Caption } from '../../ui/Caption.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { ImageCanvas } from '../../ui/ImageCanvas.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { sharePercent } from './changeText.ts';

const views = [
	{ value: 'side', label: 'Side by side' },
	{ value: 'slider', label: 'Slider' },
	{ value: 'diff', label: 'Difference' },
] as const;
type View = (typeof views)[number]['value'];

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
function Shot({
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

/** What changed on a variant in words: the sizes when the picture changed size, else the share of the screen. */
function changeSentence(entry: CaptureEntry): string | null {
	if (entry.compare?.sizeChanged && entry.previous) {
		return `Size changed: ${entry.previous.width}×${entry.previous.height} → ${entry.width}×${entry.height}`;
	}

	return entry.compare?.changedShare != null
		? `${sharePercent(entry.compare.changedShare)} of the screen changed`
		: null;
}

/**
 * What changed on a screen, in a modal dialog: the variant's earlier and latest pictures side by side (one scroll for
 * both), under a slider, or as the difference image the run made. Below: Claude's line about the change when it was asked
 * for one, how much of the screen changed, and when the latest picture was taken. It opens on the most changed variant.
 * Escape, the Close button and a click on the backdrop close it.
 *
 * @param record The project's captures, which hold the screen's entries.
 */
export function BeforeAfterViewer({
	project,
	flow,
	screen,
	record,
	onClose,
}: {
	project: Project;
	flow: Flow;
	screen: Screen;
	record: CaptureRecord;
	onClose: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const captures = record.screens[screenStoreKey(flow.id, screen.id)]?.captures ?? {};
	const change = screenChange(captures, project.variants);
	const [picked, setPicked] = useState<string | null>(null);
	const [view, setView] = useState<View>('side');
	const [position, setPosition] = useState(50);
	// The project's variants in their order, then any other the screen has pictures of (the project's variants changed since).
	const names = [
		...variantList(project.variants)
			.map((variant) => variant.name)
			.filter((name) => captures[name]),
		...Object.keys(captures).filter((name) => !variantList(project.variants).some((variant) => variant.name === name)),
	];
	const variant = picked !== null && names.includes(picked) ? picked : (change?.variant ?? names[0]);
	const entry = variant === undefined ? undefined : captures[variant];
	// Claude writes a line for the default variant only, so a variant without its own shows the screen's.
	const explanation = entry?.compare?.explanation ?? change?.explanation ?? null;

	useEffect(() => {
		const element = dialog.current;

		if (element && !element.open) element.showModal();

		return () => element?.close();
	}, []);

	// A click on the backdrop has the dialog itself as its target; the padding is inside, so a click there does not.
	function onBackdropClick(event: MouseEvent) {
		if (event.target === event.currentTarget) onClose();
	}

	const shot = (which: ImageKind, label: string) =>
		variant !== undefined &&
		entry && (
			<Shot
				key={`${variant}-${which}`}
				project={project}
				flow={flow}
				screen={screen}
				variant={variant}
				entry={entry}
				which={which}
				label={label}
			/>
		);

	return (
		<dialog
			ref={dialog}
			aria-labelledby="before-after-title"
			onCancel={(event) => {
				// The component closes the dialog by going away.
				event.preventDefault();
				onClose();
			}}
			onClick={onBackdropClick}
			className="m-auto max-h-[calc(100vh-48px)] w-[min(1040px,calc(100vw-48px))] overflow-y-auto rounded-[18px] border border-line bg-panel p-0 text-text"
		>
			<div className="grid gap-5 p-7">
				<div className="flex items-start justify-between gap-4">
					<div className="grid min-w-0 gap-1.5">
						<Caption as="span">{flow.name}</Caption>
						<h2 id="before-after-title" className="m-0 text-xl font-medium">
							{screen.name}
						</h2>
					</div>
					<IconButton aria-label="Close" icon="close" iconSize={12} onClick={onClose} />
				</div>
				{variant === undefined || !entry ? (
					<p className="m-0 text-muted">There is no screenshot of this screen yet.</p>
				) : (
					<>
						<div className="flex flex-wrap items-center gap-3">
							{names.length > 1 && (
								<Segmented
									label="Variant"
									options={names.map((name) => ({ value: name, label: name }))}
									value={variant}
									onChange={setPicked}
								/>
							)}
							<Segmented label="View" options={[...views]} value={view} onChange={setView} />
						</div>
						{view === 'side' && (
							<div className="max-h-[70vh] overflow-auto rounded-[10px] border border-line">
								<div className="grid grid-cols-2 items-start gap-3 p-3">
									<div className="grid min-w-0 gap-1.5">
										<Caption as="span">Before</Caption>
										{shot('previous', 'Before')}
									</div>
									<div className="grid min-w-0 gap-1.5">
										<Caption as="span">After</Caption>
										{shot('current', 'After')}
									</div>
								</div>
							</div>
						)}
						{view === 'slider' && (
							<div className="grid gap-2">
								<input
									type="range"
									min={0}
									max={100}
									value={position}
									aria-label="Slider position"
									onChange={(event) => setPosition(Number(event.target.value))}
									className="m-0 w-full cursor-pointer accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
								/>
								<p className="m-0 text-xs text-muted">After on the left of the slider, before on the right.</p>
								<div className="max-h-[70vh] overflow-auto rounded-[10px] border border-line">
									<div className="relative">
										{shot('previous', 'Before')}
										<div
											data-layer="after"
											className="absolute inset-x-0 top-0"
											style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
										>
											{shot('current', 'After')}
										</div>
									</div>
								</div>
							</div>
						)}
						{view === 'diff' &&
							(entry.compare?.sizeChanged ? (
								<p className="m-0 text-muted">No difference image: the size changed.</p>
							) : (
								<div className="max-h-[70vh] overflow-auto rounded-[10px] border border-line">
									{shot('diff', 'Difference')}
								</div>
							))}
						<div className="grid gap-1">
							{explanation && <p className="m-0 text-[14px]">{explanation}</p>}
							{changeSentence(entry) && <p className="m-0 text-[13px]">{changeSentence(entry)}</p>}
							<p className="m-0 text-[13px] text-muted">{`Taken ${timeAgo(entry.takenAt)}`}</p>
						</div>
					</>
				)}
			</div>
		</dialog>
	);
}
