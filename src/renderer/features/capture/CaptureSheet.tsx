import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CaptureScope, Flow, FlowList, Project, Screen, Variants } from '../../../shared/types.ts';
import { chosenVariants } from '../../../shared/variants.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, useRecipes, useSession } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { flowNeedsYou } from './needsYou.ts';
import { useCapture } from './useCapture.ts';
import { VariantChoice } from './VariantChoice.tsx';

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

/**
 * The sheet that starts a run: what it takes, which of the project's widths, themes and languages to take it in, and the
 * switch for form submits and the choice to have Claude explain what changed. It is a modal dialog; Start, Cancel, Escape and a click on the backdrop close it. The choice
 * is not saved, and it can only narrow the project's own variants.
 *
 * @param scope What to take: the project, some flows or some screens.
 * @param filtered The scope is what the Flows filter shows, so the sheet says the run is narrowed.
 */
export function CaptureSheet({
	project,
	list,
	scope,
	filtered = false,
	onClose,
}: {
	project: Project;
	list: FlowList;
	scope: CaptureScope;
	filtered?: boolean;
	onClose: () => void;
}) {
	const bridge = useBridge();
	const client = useQueryClient();
	const { start } = useCapture(project);
	const [choice, setChoice] = useState<Variants>(() => structuredClone(project.variants));
	const [allowSubmit, setAllowSubmit] = useState(project.allowFormSubmit);
	const [submitError, setSubmitError] = useState('');
	// Never remembered: each look at the changes costs Claude tokens, so each run asks.
	const [explain, setExplain] = useState(false);
	const book = useRecipes(project.id).data;
	const taken = takenBy(list, scope);
	const byHand = taken.filter(({ flow }) => flowNeedsYou(flow, book)).length;
	const screens = taken.reduce((sum, { screens: own }) => sum + own.length, 0);
	const variants = chosenVariants(project.variants, choice).length;
	const needsLogin = taken.some(({ flow }) => flow.access === 'logged-in');
	const session = useSession(project.id, needsLogin).data?.state;
	const loggedOut = needsLogin && (session === 'expired' || session === 'none');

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
		<Modal open onClose={onClose} labelledBy="capture-title">
			<div className="grid gap-5 p-7">
				<div className="grid gap-1.5">
					<h2 id="capture-title" className="m-0 text-xl font-medium">
						Take screenshots
					</h2>
					<p className="m-0 text-muted" aria-live="polite">
						{`${count(taken.length, 'flow')} · ${count(screens, 'screen')} × ${count(variants, 'variant')} = ${count(screens * variants, 'screenshot')}`}
					</p>
					{filtered && <p className="m-0 text-muted">Only the screens that match your filter.</p>}
					{byHand > 0 && (
						<p className="m-0 text-muted">
							{byHand === 1
								? '1 flow has a step you do by hand. It is taken first, and the run waits for you there.'
								: `${byHand} flows have a step you do by hand. They are taken first, and the run waits for you there.`}
						</p>
					)}
				</div>
				<div className="grid gap-4">
					<VariantChoice offered={project.variants} choice={choice} onChange={setChoice} />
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
		</Modal>
	);
}
