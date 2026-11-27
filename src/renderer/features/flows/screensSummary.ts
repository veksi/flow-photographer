import type { Screen } from '../../../shared/types.ts';

type Kinded = Pick<Screen, 'kind'>;

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/**
 * The Screens column of a flow: its total, the pages-and-states split (empty for a flow without screens), and how long its two bars are.
 *
 * @param max The screen count of the largest flow; its bar is the full width. With 0, every bar is empty.
 */
export function screensSummary(
	screens: Kinded[],
	max: number
): { total: string; split: string; pagePct: number; statePct: number } {
	const pages = screens.filter((screen) => screen.kind === 'page').length;
	const states = screens.length - pages;
	const pct = (n: number) => (max > 0 ? Math.round((n / max) * 100) : 0);

	return {
		total: count(screens.length, 'screen'),
		split: screens.length ? `${count(pages, 'page')} · ${count(states, 'state')}` : '',
		pagePct: pct(pages),
		statePct: pct(states),
	};
}
