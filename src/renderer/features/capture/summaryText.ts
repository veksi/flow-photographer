import { guardSentences } from '../../../shared/guard-sentences.ts';
import { doneMessage, explainFailed } from '../../../shared/run-summary.ts';
import type { FigmaPlacementResult, RunSummary, RunUsage } from '../../../shared/types.ts';
import { modelsText, percentText, priceText, tokensText } from '../usage/usageText.ts';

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

/**
 * What the run used of Claude: "Sonnet + Opus · 38 turns · 1.2M tokens · ≈ $0.84 at API prices", with where the app
 * stopped it when it did. Nothing for a run that needed no Claude, or from before the app measured it.
 */
function usageLine(usage: RunUsage | undefined): string[] {
	const models = Object.keys(usage?.models ?? {});

	if (!usage || !models.length) return [];

	const tokens = `${tokensText(usage.tokens)} tokens`;
	// A process that was stopped never reported its turns or its price: better none than too low a number.
	const parts = usage.partial
		? [modelsText(models), tokens]
		: [modelsText(models), plural(usage.turns, 'turn'), tokens, priceText(usage.costUsd)];

	if (usage.stopped === 'share' && usage.share !== null) {
		parts.push(`stopped at ${percentText(usage.share)} of the 5-hour limit`);
	}

	return [parts.join(' · ')];
}

/** `text` ending in exactly one full stop. */
const sentence = (text: string) => `${text.replace(/\.+$/, '')}.`;

/**
 * How placing the screenshots in Figma ended, as one line ending in one full stop, whatever the reason ends with. A
 * placement the app stopped carries the reason it gives, and says how far it got.
 */
export function figmaLine({ state, placed, total, reason }: FigmaPlacementResult): string {
	switch (state) {
		case 'placed':
			return `Placed ${plural(placed, 'screenshot')} in Figma.`;
		case 'partial':
			return reason
				? `Placed ${placed} of ${total} in Figma: ${sentence(reason)}`
				: `Placed ${placed} of ${total} in Figma.`;
		case 'cancelled':
			return reason
				? `${sentence(reason)} Placed ${placed} of ${total} in Figma.`
				: `Placing in Figma cancelled: placed ${placed} of ${total}.`;
		case 'skipped':
			return reason ? sentence(reason) : 'Not placed in Figma.';
		case 'failed':
			if (!reason) return 'Not placed in Figma.';

			return reason.startsWith('Not placed') ? sentence(reason) : `Not placed in Figma: ${sentence(reason)}`;
	}
}

/**
 * What a run did, one sentence per line: the result first, then what the designer should know about. A run the app
 * itself stopped (for what it used, or at the plan's limit) starts with `message`, the run's last event message, which
 * says why; the designer did not cancel it.
 */
export function summaryLines(summary: RunSummary, message?: string): string[] {
	const first = doneMessage({ ...summary, loginExpired: false });
	const blocked = summary.blocked.reduce((sum, write) => sum + write.count, 0);
	const stoppedByApp = summary.usage?.stopped && message;

	return [
		stoppedByApp ? message : summary.cancelled ? `Cancelled. ${first}` : first,
		...(summary.figma ? [figmaLine(summary.figma)] : []),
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
		...usageLine(summary.usage),
	];
}
