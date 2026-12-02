import { guardSentences } from './guard-sentences.ts';
import type { RunSummary } from './types.ts';

/** What the summary says when Claude was asked to explain the changes and couldn't. */
export const explainFailed = "Couldn't explain the changes.";

/** The first sentences of what a run did, for the main process and the window alike. */
export function doneMessage({
	taken,
	couldnt,
	changed,
	newScreens,
	loginExpired,
}: Pick<RunSummary, 'taken' | 'couldnt' | 'changed' | 'newScreens' | 'loginExpired'>) {
	const screens = (count: number) => `${count} ${count === 1 ? 'screen' : 'screens'}`;
	const changes = [...(changed ? [`${changed} changed`] : []), ...(newScreens ? [`${newScreens} new`] : [])];
	const sentences = [
		taken ? `${screens(taken)} taken: ${changes.join(', ') || 'nothing changed'}.` : 'No screens taken.',
		...(couldnt ? [`${couldnt} couldn't be reached.`] : []),
		...(loginExpired ? [guardSentences.expired] : []),
	];

	return sentences.join(' ');
}
