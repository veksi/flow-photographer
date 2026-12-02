import type { CaptureEntry } from '../../../shared/types.ts';
import { timeAgo } from '../../lib/text.ts';
import { sharePercent } from './changeText.ts';

/** What changed on a variant in words: the sizes when the picture changed size, else the share of the screen. */
function changeSentence(entry: CaptureEntry): string | null {
	if (entry.compare?.sizeChanged && entry.previous) {
		return `Size changed: ${entry.previous.width}×${entry.previous.height} → ${entry.width}×${entry.height}`;
	}

	return entry.compare?.changedShare != null
		? `${sharePercent(entry.compare.changedShare)} of the screen changed`
		: null;
}

/** What changed on a variant: Claude's line about it when there is one, how much of the screen changed, and when it was taken. */
export function ChangeNotes({ entry, explanation }: { entry: CaptureEntry; explanation: string | null }) {
	return (
		<div className="grid gap-1">
			{explanation && <p className="m-0 text-[14px]">{explanation}</p>}
			{changeSentence(entry) && <p className="m-0 text-[13px]">{changeSentence(entry)}</p>}
			<p className="m-0 text-[13px] text-muted">{`Taken ${timeAgo(entry.takenAt)}`}</p>
		</div>
	);
}
