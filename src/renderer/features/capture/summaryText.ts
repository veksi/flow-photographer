import { doneMessage } from '../../../shared/run-summary.ts';
import type { RunSummary } from '../../../shared/types.ts';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** What a run did, one sentence per line: the result first, then what the designer should know about. */
export function summaryLines(summary: RunSummary): string[] {
	const first = doneMessage({ ...summary, loginExpired: false });
	const blocked = summary.blocked.reduce((sum, write) => sum + write.count, 0);

	return [
		summary.cancelled ? `Cancelled. ${first}` : first,
		...(blocked
			? [
					`Blocked ${plural(blocked, 'write request')}: ${summary.blocked
						.map(({ method, path, count }) => `${method} ${path}${count > 1 ? ` ×${count}` : ''}`)
						.join(', ')}`,
				]
			: []),
		...summary.unmatched.map(
			({ selector, screens }) => `Rule '${selector}' matched nothing on ${plural(screens, 'screen')}`
		),
		...summary.invalid.map((selector) => `Rule '${selector}' isn't a valid CSS selector`),
		...(summary.loginExpired ? ['Your login expired. Log in again, then take the rest.'] : []),
	];
}
