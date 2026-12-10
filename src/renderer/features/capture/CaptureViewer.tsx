import { useState } from 'react';
import { handSentences } from '../../../shared/by-hand.ts';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type { Flow, Project, Screen } from '../../../shared/types.ts';
import { variantList } from '../../../shared/variants.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { useCaptures, useFigmaFrames } from '../../lib/queries.ts';
import { errorText, timeAgo } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Caption } from '../../ui/Caption.tsx';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { Pill } from '../../ui/Pill.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { captureStatus } from './captureStatus.ts';
import { leftByHand } from './needsYou.ts';
import { CapturePicture } from './CapturePicture.tsx';
import { ScreenRecipes } from './ScreenRecipes.tsx';
import { TriedSteps } from './TriedSteps.tsx';

/**
 * A screen's last screenshot on a canvas, in a modal dialog: one picture per variant, the covered areas outlined on request,
 * when it was taken and from which commit, the recipe that reaches the screen (which can be cleared), and, for a screen the
 * last run didn't reach, why and what Claude tried. A variant the app placed in Figma can be opened there. Escape, the Close button and a click on the backdrop close it.
 */
export function CaptureViewer({
	project,
	flow,
	screen,
	onClose,
}: {
	project: Project;
	flow: Flow;
	screen: Screen;
	onClose: () => void;
}) {
	const bridge = useBridge();
	const record = useCaptures(project.id).data;
	const frames = useFigmaFrames(project.id).data;
	const own = record?.screens[screenStoreKey(flow.id, screen.id)];
	const status = captureStatus(record, { flowId: flow.id, screenId: screen.id });
	const [picked, setPicked] = useState<string | null>(null);
	const [showAreas, setShowAreas] = useState(false);
	// Why the last Open in Figma didn't open the frame.
	const [openFailure, setOpenFailure] = useState('');
	// The project's variants in their order, then any other the screen has pictures of (the project's variants changed since).
	const names = [
		...variantList(project.variants)
			.map((variant) => variant.name)
			.filter((name) => own?.captures[name]),
		...Object.keys(own?.captures ?? {}).filter(
			(name) => !variantList(project.variants).some((variant) => variant.name === name)
		),
	];
	const variant = picked !== null && names.includes(picked) ? picked : names[0];
	const entry = variant === undefined ? undefined : own?.captures[variant];
	const inFigma = variant !== undefined && (frames?.[screenStoreKey(flow.id, screen.id)] ?? []).includes(variant);

	async function openInFigma(shown: string) {
		setOpenFailure('');
		try {
			if (!(await bridge.openFigmaFrame(project.id, flow.id, screen.id, shown))) {
				setOpenFailure("Couldn't open the frame in Figma.");
			}
		} catch (error) {
			setOpenFailure(`Couldn't open the frame in Figma: ${errorText(error)}`);
		}
	}

	const failed = own?.last?.outcome === 'couldnt' || own?.last?.outcome === 'recipe-broke';

	return (
		<Modal open onClose={onClose} labelledBy="viewer-title" size="full">
			<div className="grid gap-5 p-7">
				<div className="flex items-start justify-between gap-4">
					<div className="grid min-w-0 gap-1.5">
						<Caption as="span">{flow.name}</Caption>
						<h2 id="viewer-title" className="m-0 text-xl font-medium">
							{screen.name}
						</h2>
					</div>
					<IconButton aria-label="Close" icon="close" iconSize={12} onClick={onClose} />
				</div>
				<div className="grid grid-cols-1 gap-6 min-[760px]:grid-cols-[minmax(0,1fr)_300px]">
					<div className="grid min-w-0 content-start gap-3">
						{variant === undefined || !entry ? (
							<p className="m-0 text-muted">There is no screenshot of this screen yet.</p>
						) : (
							<>
								{names.length > 1 && (
									<div className="w-fit max-w-full">
										<Segmented
											label="Variant"
											options={names.map((name) => ({ value: name, label: name }))}
											value={variant}
											onChange={setPicked}
										/>
									</div>
								)}
								<CapturePicture
									key={variant}
									project={project}
									flow={flow}
									screen={screen}
									variant={variant}
									entry={entry}
									label={names.length > 1 ? `${screen.name}, ${variant}` : screen.name}
									showAreas={showAreas}
								/>
							</>
						)}
					</div>
					<div className="grid min-w-0 content-start gap-5">
						<div className="grid justify-items-start gap-2">
							<Pill tone={status.tone} dot>
								{status.label}
							</Pill>
							{status.detail && <p className="m-0 text-[13px]">{status.detail}</p>}
							{leftByHand(status.detail) && <p className="m-0 text-[13px] text-muted">{handSentences.retake}</p>}
						</div>
						{entry && (
							<div className="grid gap-2">
								<p className="m-0 text-[13px]">{`Taken ${timeAgo(entry.takenAt)}`}</p>
								{entry.commit && <p className="m-0 text-[13px] text-muted">{`Commit ${entry.commit.slice(0, 7)}`}</p>}
								{inFigma && (
									<div>
										<Button variant="secondary" size="small" onClick={() => void openInFigma(variant)}>
											Open in Figma
										</Button>
										{openFailure && (
											<p role="alert" className="m-0 mt-1.5 text-xs text-bad-fg">
												{openFailure}
											</p>
										)}
									</div>
								)}
								<Checkbox
									label="Show covered areas"
									hint={
										entry.masked.areas.length
											? `${entry.masked.areas.length} ${entry.masked.areas.length === 1 ? 'area' : 'areas'} covered`
											: 'Nothing was covered.'
									}
									checked={showAreas}
									onChange={(event) => setShowAreas(event.target.checked)}
								/>
							</div>
						)}
						{failed && own?.last && own.last.tried.length > 0 && <TriedSteps tried={own.last.tried} />}
						<ScreenRecipes project={project} flow={flow} screen={screen} />
					</div>
				</div>
			</div>
		</Modal>
	);
}
