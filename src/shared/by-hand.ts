/**
 * The limits and sentences of a step by hand: a step only a person can do, where a screenshot run waits
 * for the designer. Each lives here once, so the editor, the checks, the run and the window say the same.
 */

/** The longest "Notes for Claude" of a flow. */
export const maxFlowNotes = 2000;
/** The longest "What you did" of a hand-over. */
export const maxHandNote = 500;
/** The longest line Claude gives for a hand-over. */
export const maxHandReason = 200;
/** The most hand-overs one flow makes in a run. */
export const maxHandOvers = 3;
/** How long a hand-over waits for the designer. A pause has no limit. */
export const handWaitMs = 10 * 60_000;

export const byHandMarker = '{by-hand}';

/** `{by-hand}` for 1, `{by-hand-2}` for 2, … */
export function markerOf(place: number): string {
	return place <= 1 ? byHandMarker : `{by-hand-${place}}`;
}

export const handSentences = {
	skipped: 'Needs a step by hand, which was skipped.',
	closed: 'The browser window was closed.',
	offHost: 'Stop on a page of the test app, then click Done.',
	otherTab: 'Your step ended in another tab. Open that page in the first tab, close the other tabs, then click Done.',
	differs: 'The page after the step by hand is different from last time',
	pausedByYou: 'Paused by you',
	inexact: 'The window may not be exactly where the run stopped.',
	between: 'Paused between screens.',
	pausing: "Pausing at Claude's next step…",
	retake: 'Take it again when you can do the step.',
	timedOut: (reason: string) => `Waited 10 minutes for you at: ${reason}`,
};

/** Trimmed, with `\r\n` as `\n`. */
export function cleanDesignerText(text: string): string {
	return text.replace(/\r\n/g, '\n').trim();
}

// Every control character but the line break: matching them is the point.
// eslint-disable-next-line no-control-regex
const controlCharacter = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;
const address = /(?:https?:\/\/|\bwww\.)/i;

/** Null when the cleaned text may be kept, else the sentence to show. */
export function designerTextProblem(text: string, kind: 'notes' | 'note'): string | null {
	const cleaned = cleanDesignerText(text);
	const max = kind === 'notes' ? maxFlowNotes : maxHandNote;

	if (cleaned.length > max) return `Use at most ${max} characters.`;
	if (controlCharacter.test(cleaned)) return "Remove the characters that can't be shown.";
	if (address.test(cleaned)) {
		return kind === 'notes'
			? 'Leave addresses out of the notes: describe the page instead.'
			: 'Leave addresses out: describe what you did instead.';
	}

	return null;
}
