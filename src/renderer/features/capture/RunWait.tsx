import { useEffect, useId, useState } from 'react';
import { handSentences, maxHandNote } from '../../../shared/by-hand.ts';
import type { RunAnswer, RunWait as Wait } from '../../../shared/types.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Field } from '../../ui/Field.tsx';
import { TextArea } from '../../ui/TextArea.tsx';

const browserLines = {
	asked: 'A browser window is open on that page. Do the step there, then come back here.',
	paused: 'A browser window is open where the run stopped. Leave it as it is, or do a step there.',
};
const tickMs = 30_000;

/** Whole minutes left until the deadline, and at least one while there is a wait. */
function minutesLeft(deadline: string, at: number): number {
	return Math.max(1, Math.floor((new Date(deadline).getTime() - at) / 60_000));
}

/**
 * What a run shows while it waits for the designer (a step only a person can do) or while the designer has paused it.
 * What the designer types is sent with the answer and kept nowhere else.
 *
 * @param onAnswer Resolves with null when the answer was taken, else the sentence to show.
 * @param now The clock, for the minutes left.
 */
export function RunWait({
	wait,
	onAnswer,
	onCancel,
	now = Date.now,
}: {
	wait: Wait;
	onAnswer: (answer: RunAnswer) => Promise<string | null>;
	onCancel: () => void;
	now?: () => number;
}) {
	const id = useId();
	const [note, setNote] = useState('');
	const [sending, setSending] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [at, setAt] = useState(now);
	const asked = wait.kind === 'asked';
	const between = wait.kind === 'between';
	const shown = problem ?? wait.error;

	useEffect(() => {
		const timer = setInterval(() => setAt(now()), tickMs);

		return () => clearInterval(timer);
	}, [now]);

	async function send(how: RunAnswer['how'], withNote: boolean) {
		setSending(true);
		setProblem(null);
		try {
			setProblem(await onAnswer({ how, note: withNote ? note : '' }));
		} catch (error) {
			setProblem(errorText(error));
		} finally {
			setSending(false);
		}
	}

	const place = [wait.flowName && `'${wait.flowName}'`, wait.screenName && `reaching '${wait.screenName}'`]
		.filter(Boolean)
		.join(' · ');
	const minutes = wait.deadline ? minutesLeft(wait.deadline, at) : 0;

	return (
		<div className="m-0 order-last grid w-full gap-2.5 rounded-[10px] border border-warn-line bg-warn-bg px-3.5 py-3 text-[13px] text-warn-ink">
			<h3 aria-live="polite" className="m-0 text-[15px] font-medium">
				{asked ? 'Waiting for you' : 'Paused by you'}
			</h3>
			{asked && place && <p className="m-0">{place}</p>}
			{asked && <p className="m-0">{`Claude can't go on: "${wait.reason}"`}</p>}
			{between && <p className="m-0">{handSentences.between}</p>}
			{!between && <p className="m-0">{browserLines[asked ? 'asked' : 'paused']}</p>}
			{wait.inexact && <p className="m-0">{handSentences.inexact}</p>}
			{asked && wait.lastNote && <p className="m-0">{`Last time you wrote: "${wait.lastNote}"`}</p>}
			{!between && (
				<Field
					label="What you did (kept with the recipe, shown next time and to teammates)"
					htmlFor={id}
					hint="Never write a code, a password or a link here."
				>
					<TextArea
						id={id}
						value={note}
						onChange={(event) => setNote(event.target.value)}
						maxLength={maxHandNote}
						aria-invalid={shown ? true : undefined}
						aria-describedby={`${shown ? `${id}-error ` : ''}${id}-hint`}
					/>
					{shown && (
						<p id={`${id}-error`} role="alert" className="m-0 text-xs text-bad-fg">
							{shown}
						</p>
					)}
				</Field>
			)}
			{between && shown && (
				<p role="alert" className="m-0 text-xs text-bad-fg">
					{shown}
				</p>
			)}
			<div className="flex flex-wrap items-center gap-2">
				{asked ? (
					<>
						<Button size="small" disabled={sending} onClick={() => void send('done', true)}>
							Done, continue
						</Button>
						<Button variant="secondary" size="small" disabled={sending} onClick={() => void send('skip', false)}>
							Skip
						</Button>
					</>
				) : (
					<>
						<Button size="small" disabled={sending} onClick={() => void send('continue', false)}>
							Continue
						</Button>
						{!between && (
							<Button variant="secondary" size="small" disabled={sending} onClick={() => void send('done', true)}>
								I did a step, continue
							</Button>
						)}
					</>
				)}
				<Button variant="link" onClick={onCancel}>
					Cancel run
				</Button>
			</div>
			{asked && minutes > 0 && (
				<p className="m-0 text-xs">
					{`Waits ${minutes} more ${minutes === 1 ? 'minute' : 'minutes'}, then goes on with the other flows.`}
				</p>
			)}
		</div>
	);
}
