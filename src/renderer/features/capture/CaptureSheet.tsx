import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { captureThemes, captureWidths } from '../../../shared/types.ts';
import type { CaptureScope, Flow, FlowList, Project, Screen, Variants } from '../../../shared/types.ts';
import { chosenVariants } from '../../../shared/variants.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, useSession } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { CheckGroup } from '../../ui/CheckGroup.tsx';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { useCapture } from './useCapture.ts';

const themeLabels = { light: 'Light', dark: 'Dark' } as const;

const count = (amount: number, word: string) => `${amount} ${word}${amount === 1 ? '' : 's'}`;

/** What a run of this scope takes, the way the main process picks it: the live screens of the active flows asked for. */
function takenBy(list: FlowList, scope: CaptureScope): { flow: Flow; screens: Screen[] }[] {
	return list.flows
		.filter((flow) => flow.state === 'active')
		.flatMap((flow) => {
			const live = flow.screens.filter((screen) => !screen.deleted);
			const screens =
				scope.kind === 'project'
					? live
					: scope.kind === 'flows'
						? scope.flowIds.includes(flow.id)
							? live
							: []
						: live.filter((screen) =>
								scope.screens.some((ref) => ref.flowId === flow.id && ref.screenId === screen.id)
							);

			return screens.length ? [{ flow, screens }] : [];
		});
}

/** Adds the value to the list, or takes it out. */
const toggled = <T,>(list: T[], value: T, on: boolean): T[] =>
	on ? [...list, value] : list.filter((other) => other !== value);

/**
 * The sheet that starts a run: what it takes, which of the project's widths, themes and languages to take it in, and the
 * switch for form submits and the choice to have Claude explain what changed. It is a modal dialog; Start, Cancel, Escape and a click on the backdrop close it. The choice
 * is not saved, and it can only narrow the project's own variants.
 *
 * @param scope What to take: the project, some flows or some screens.
 */
export function CaptureSheet({
	project,
	list,
	scope,
	onClose,
}: {
	project: Project;
	list: FlowList;
	scope: CaptureScope;
	onClose: () => void;
}) {
	const bridge = useBridge();
	const client = useQueryClient();
	const { start } = useCapture(project);
	const dialog = useRef<HTMLDialogElement>(null);
	const [choice, setChoice] = useState<Variants>(() => structuredClone(project.variants));
	const [allowSubmit, setAllowSubmit] = useState(project.allowFormSubmit);
	const [submitError, setSubmitError] = useState('');
	// Never remembered: each look at the changes costs Claude tokens, so each run asks.
	const [explain, setExplain] = useState(false);
	const taken = takenBy(list, scope);
	const screens = taken.reduce((sum, { screens: own }) => sum + own.length, 0);
	const variants = chosenVariants(project.variants, choice).length;
	const needsLogin = taken.some(({ flow }) => flow.access === 'logged-in');
	const session = useSession(project.id, needsLogin).data?.state;
	const loggedOut = needsLogin && (session === 'expired' || session === 'none');
	const { widths, themes, languages } = project.variants;

	useEffect(() => {
		const element = dialog.current;

		if (element && !element.open) element.showModal();

		return () => element?.close();
	}, []);

	// A click on the backdrop has the dialog itself as its target; the padding is inside, so a click there does not.
	function onBackdropClick(event: MouseEvent) {
		if (event.target === event.currentTarget) onClose();
	}

	function begin() {
		void start(scope, choice, explain);
		onClose();
	}

	async function allowSubmits(allowed: boolean) {
		setAllowSubmit(allowed);
		setSubmitError('');
		try {
			await bridge.setAllowFormSubmit(project.id, allowed);
			await client.invalidateQueries({ queryKey: keys.projects });
		} catch (error) {
			setAllowSubmit(!allowed);
			setSubmitError(`Couldn't save the setting: ${errorText(error)}`);
		}
	}

	return (
		<dialog
			ref={dialog}
			aria-labelledby="capture-title"
			onCancel={(event) => {
				// The component closes the dialog by going away.
				event.preventDefault();
				onClose();
			}}
			onClick={onBackdropClick}
			className="m-auto max-h-[calc(100vh-48px)] w-[min(560px,calc(100vw-48px))] overflow-y-auto rounded-[18px] border border-line bg-panel p-0 text-text"
		>
			<div className="grid gap-5 p-7">
				<div className="grid gap-1.5">
					<h2 id="capture-title" className="m-0 text-xl font-medium">
						Take screenshots
					</h2>
					<p className="m-0 text-muted" aria-live="polite">
						{`${count(taken.length, 'flow')} · ${count(screens, 'screen')} × ${count(variants, 'variant')} = ${count(screens * variants, 'screenshot')}`}
					</p>
				</div>
				<div className="grid gap-4">
					<CheckGroup label="Widths">
						{captureWidths
							.filter((width) => widths.includes(width))
							.map((width) => (
								<Checkbox
									key={width}
									label={String(width)}
									checked={choice.widths.includes(width)}
									onChange={(event) =>
										setChoice({ ...choice, widths: toggled(choice.widths, width, event.target.checked) })
									}
								/>
							))}
					</CheckGroup>
					<CheckGroup label="Themes">
						{captureThemes
							.filter((theme) => themes.includes(theme))
							.map((theme) => (
								<Checkbox
									key={theme}
									label={themeLabels[theme]}
									checked={choice.themes.includes(theme)}
									onChange={(event) =>
										setChoice({ ...choice, themes: toggled(choice.themes, theme, event.target.checked) })
									}
								/>
							))}
					</CheckGroup>
					{languages.length > 0 && (
						<CheckGroup label="Languages">
							{languages.map((language) => (
								<Checkbox
									key={language}
									label={language}
									checked={choice.languages.includes(language)}
									onChange={(event) =>
										setChoice({
											...choice,
											languages: languages.filter((own) =>
												own === language ? event.target.checked : choice.languages.includes(own)
											),
										})
									}
								/>
							))}
						</CheckGroup>
					)}
					<Checkbox
						asSwitch
						label="Claude may submit forms"
						hint="Submits can create or change data. Turn this on only for a test environment."
						checked={allowSubmit}
						onChange={(event) => void allowSubmits(event.target.checked)}
					/>
					{submitError && <Notice>{submitError}</Notice>}
					<Checkbox
						label="Explain changes with Claude"
						hint="Uses Claude tokens: one short look per changed screen."
						checked={explain}
						onChange={(event) => setExplain(event.target.checked)}
					/>
				</div>
				{loggedOut && <Notice>Log in first. Use the Log in card on the project page.</Notice>}
				<div className="flex flex-wrap items-center justify-end gap-2.5">
					<Button variant="secondary" onClick={onClose}>
						Cancel
					</Button>
					<Button onClick={begin} disabled={loggedOut || screens * variants === 0}>
						Start
					</Button>
				</div>
			</div>
		</dialog>
	);
}
