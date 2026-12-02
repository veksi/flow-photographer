import { guardSentences } from '../../../shared/guard-sentences.ts';
import { doneMessage, explainFailed } from '../../../shared/run-summary.ts';
import type { RunSummary } from '../../../shared/types.ts';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
/** How many missed images the summary names; the rest are counted. */
const namedMissed = 3;

/** "3 images couldn't be taken: Offer summary at 390-dark, …", or nothing. */
function missedLine(missed: string[]): string[] {
	if (!missed.length) return [];

	const rest = missed.length - namedMissed;
	const names = missed.slice(0, namedMissed).join(', ');

	return [`${plural(missed.length, 'image')} couldn't be taken: ${names}${rest > 0 ? ` and ${rest} more` : ''}.`];
}

/** What a run did, one sentence per line: the result first, then what the designer should know about. */
export function summaryLines(summary: RunSummary): string[] {
	const first = doneMessage({ ...summary, loginExpired: false });
	const blocked = summary.blocked.reduce((sum, write) => sum + write.count, 0);

	return [
		summary.cancelled ? `Cancelled. ${first}` : first,
		...(summary.explain === 'failed' ? [explainFailed] : []),
		...missedLine(summary.missedImages),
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
		...(summary.loginExpired ? [guardSentences.expired] : []),
	];
}
