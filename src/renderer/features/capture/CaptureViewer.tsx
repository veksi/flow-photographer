import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import { describeStep } from '../../../shared/recipe-text.ts';
import type { CaptureEntry, Flow, Project, Recipe, Screen } from '../../../shared/types.ts';
import { variantList } from '../../../shared/variants.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, useCaptureImage, useCaptures, useRecipes } from '../../lib/queries.ts';
import { errorText, timeAgo } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Caption } from '../../ui/Caption.tsx';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { ImageCanvas } from '../../ui/ImageCanvas.tsx';
import { Pill } from '../../ui/Pill.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { captureStatus } from './captureStatus.ts';

/** The picture of one variant, or why there is none. */
function Picture({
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

/** The steps of a recipe in plain words. */
function RecipeSteps({ title, recipe }: { title: string; recipe: Recipe }) {
	const id = useId();

	return (
		<div className="grid gap-1.5">
			<Caption id={id}>{title}</Caption>
			<ol aria-labelledby={id} className="m-0 grid list-decimal gap-1 pl-5 text-[13px]">
				{recipe.steps.map((step, index) => (
					<li key={index}>{describeStep(step)}</li>
				))}
			</ol>
			{recipe.broken && <p className="m-0 text-xs text-warn-fg">{`Last replay failed: ${recipe.broken}`}</p>}
		</div>
	);
}

/** The screen's recipes (the shared one, then the ones a variant needed) with the button to clear them. */
function Recipes({ project, flow, screen }: { project: Project; flow: Flow; screen: Screen }) {
	const bridge = useBridge();
	const client = useQueryClient();
	const book = useRecipes(project.id).data;
	const [cleared, setCleared] = useState(false);
	const [error, setError] = useState('');
	const own = book?.screens[screenStoreKey(flow.id, screen.id)];
	const shown = [
		...(own?.recipe ? [{ title: 'Recipe', recipe: own.recipe }] : []),
		...Object.entries(own?.byVariant ?? {}).map(([variant, recipe]) => ({ title: `Recipe for ${variant}`, recipe })),
	];

	async function clear() {
		setError('');
		try {
			client.setQueryData(keys.recipes(project.id), await bridge.clearRecipe(project.id, flow.id, screen.id));
			setCleared(true);
		} catch (failure) {
			setError(`Couldn't clear the recipe: ${errorText(failure)}`);
		}
	}

	if (cleared) {
		return <p className="m-0 text-[13px] text-muted">Cleared. Claude reaches this screen afresh next time.</p>;
	}
	if (!book) return null;
	if (!shown.length) {
		return <p className="m-0 text-[13px] text-muted">No recipe yet. Claude finds this screen on the next run.</p>;
	}

	return (
		<div className="grid justify-items-start gap-3">
			{shown.map(({ title, recipe }) => (
				<RecipeSteps key={title} title={title} recipe={recipe} />
			))}
			{error && <p className="m-0 text-[13px] text-bad-fg">{error}</p>}
			<Button variant="secondary" size="small" onClick={() => void clear()}>
				Clear recipe
			</Button>
		</div>
	);
}

/** What Claude did on the way to a screen it didn't reach, one step to a line. */
function TriedSteps({ tried }: { tried: { tool: string; detail: string; refused: string | null }[] }) {
	const id = useId();

	return (
		<div className="grid gap-1.5">
			<Caption id={id}>Steps Claude tried</Caption>
			<ol aria-labelledby={id} className="m-0 grid list-decimal gap-1 pl-5 text-[13px]">
				{tried.map((step, index) => (
					<li key={index} className="break-words">
						<span>{`${step.tool} ${step.detail}`}</span>
						{step.refused && <span className="block text-bad-fg">{`Refused: ${step.refused}`}</span>}
					</li>
				))}
			</ol>
		</div>
	);
}

/**
 * A screen's last screenshot on a canvas, in a modal dialog: one picture per variant, the covered areas outlined on request,
 * when it was taken and from which commit, the recipe that reaches the screen (which can be cleared), and, for a screen the
 * last run didn't reach, why and what Claude tried. Escape, the Close button and a click on the backdrop close it.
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
	const dialog = useRef<HTMLDialogElement>(null);
	const record = useCaptures(project.id).data;
	const own = record?.screens[screenStoreKey(flow.id, screen.id)];
	const status = captureStatus(record, { flowId: flow.id, screenId: screen.id });
	const [picked, setPicked] = useState<string | null>(null);
	const [showAreas, setShowAreas] = useState(false);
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
	const failed = own?.last?.outcome === 'couldnt' || own?.last?.outcome === 'recipe-broke';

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
			aria-labelledby="viewer-title"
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
								<Picture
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
						</div>
						{entry && (
							<div className="grid gap-2">
								<p className="m-0 text-[13px]">{`Taken ${timeAgo(entry.takenAt)}`}</p>
								{entry.commit && <p className="m-0 text-[13px] text-muted">{`Commit ${entry.commit.slice(0, 7)}`}</p>}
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
						<Recipes project={project} flow={flow} screen={screen} />
					</div>
				</div>
			</div>
		</dialog>
	);
}
