import { screenStoreKey } from '../../../shared/screen-key.ts';
import type { CaptureRecord, ScreenOutcome, ScreenRef } from '../../../shared/types.ts';
import { timeAgo } from '../../lib/text.ts';
import type { PillTone } from '../../ui/Pill.tsx';

export interface ScreenStatus {
	label: string;
	tone: PillTone;
	/** Why, for the outcomes that have a reason. */
	detail: string | null;
}

const outcomes: Record<ScreenOutcome, { label: string; tone: PillTone }> = {
	taken: { label: 'Taken', tone: 'ok' },
	couldnt: { label: "Couldn't reach", tone: 'bad' },
	'recipe-fixed': { label: 'Recipe broke · Claude fixed it', tone: 'warn' },
	'recipe-broke': { label: "Recipe broke · Claude couldn't fix it", tone: 'bad' },
};

/** What the last run did for a screen, as a pill: "Not tried" when no run has tried it. */
export function captureStatus(record: CaptureRecord | undefined, ref: ScreenRef, now = Date.now()): ScreenStatus {
	const last = record?.screens[screenStoreKey(ref.flowId, ref.screenId)]?.last;

	if (!last) return { label: 'Not tried', tone: 'neutral', detail: null };

	const { label, tone } = outcomes[last.outcome];

	return {
		label: last.outcome === 'taken' ? `${label} · ${timeAgo(last.at, now)}` : label,
		tone,
		detail: last.reason,
	};
}
