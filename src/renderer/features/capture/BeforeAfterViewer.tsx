import { useState } from 'react';
import { screenChange } from '../../../shared/changes.ts';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type { CaptureRecord, Flow, ImageKind, Project, Screen } from '../../../shared/types.ts';
import { variantList } from '../../../shared/variants.ts';
import { Caption } from '../../ui/Caption.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { BeforeAfterShot } from './BeforeAfterShot.tsx';
import { ChangeNotes } from './ChangeNotes.tsx';
import { SliderView } from './SliderView.tsx';

const views = [
	{ value: 'side', label: 'Side by side' },
	{ value: 'slider', label: 'Slider' },
	{ value: 'diff', label: 'Difference' },
] as const;
type View = (typeof views)[number]['value'];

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

	const shot = (which: ImageKind, label: string) =>
		variant !== undefined &&
		entry && (
			<BeforeAfterShot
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
		<Modal open onClose={onClose} labelledBy="before-after-title" size="full">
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
							<div className="max-h-[55vh] overflow-auto rounded-[10px] border border-line">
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
							<SliderView
								position={position}
								onPosition={setPosition}
								before={shot('previous', 'Before')}
								after={shot('current', 'After')}
							/>
						)}
						{view === 'diff' &&
							(entry.compare?.sizeChanged ? (
								<p className="m-0 text-muted">No difference image: the size changed.</p>
							) : (
								<div className="max-h-[55vh] overflow-auto rounded-[10px] border border-line">
									{shot('diff', 'Difference')}
								</div>
							))}
						<ChangeNotes entry={entry} explanation={explanation} />
					</>
				)}
			</div>
		</Modal>
	);
}
