import type { RunSummary } from './types.ts';

/** The first sentence of what a run did, for the main process and the window alike. */
export function doneMessage({ taken, couldnt, loginExpired }: Pick<RunSummary, 'taken' | 'couldnt' | 'loginExpired'>) {
	const screens = (count: number) => `${count} ${count === 1 ? 'screen' : 'screens'}`;
	const sentence = [
		taken ? `${screens(taken)} taken` : 'No screens taken',
		...(couldnt ? [`${couldnt} couldn't be reached`] : []),
	].join(', ');

	return `${sentence}.${loginExpired ? ' Your login expired. Log in again, then take the rest.' : ''}`;
}
