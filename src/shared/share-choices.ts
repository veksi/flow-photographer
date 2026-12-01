import type { ShareChoice, ShareDifference } from './types.ts';

/** The review's choices, the same in main and the window. */

/** Mine for a difference (the designer's own work wins unless they choose otherwise), Add for a new item. */
export function defaultChoices(differences: ShareDifference[]): Record<string, ShareChoice> {
	return Object.fromEntries(differences.map((item) => [item.id, item.kind === 'changed' ? 'mine' : 'add']));
}

/** Use theirs for all, or Keep mine for all: only the differences change; each new item keeps its own Add. */
export function choicesForAll(
	differences: ShareDifference[],
	current: Record<string, ShareChoice>,
	side: 'mine' | 'theirs'
): Record<string, ShareChoice> {
	return Object.fromEntries(
		differences.map((item) => [item.id, item.kind === 'changed' ? side : (current[item.id] ?? 'add')])
	);
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The review's header, e.g. "12 differences · 5 new items". */
export function differenceSummary(differences: ShareDifference[]): string {
	const changed = differences.filter((item) => item.kind === 'changed').length;

	return `${counted(changed, 'difference', 'differences')} · ${counted(differences.length - changed, 'new item', 'new items')}`;
}
