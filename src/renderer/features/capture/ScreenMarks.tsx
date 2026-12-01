import type { ScreenChange } from '../../../shared/changes.ts';
import type { ScreenOutdated } from '../../../shared/types.ts';
import { Pill } from '../../ui/Pill.tsx';
import { changeLabel, outdatedTitle } from './changeText.ts';

/**
 * What a screen's latest capture shows besides its status: the changed pill (it opens the before and after) with
 * Claude's line under it, and whether the code moved on since the capture.
 *
 * @param onOpenChange Open what changed on this screen.
 */
export function ScreenMarks({
	change,
	outdated,
	onOpenChange,
}: {
	change: ScreenChange | null;
	outdated: ScreenOutdated | undefined;
	onOpenChange: () => void;
}) {
	return (
		<>
			{change?.result === 'changed' && (
				<span className="grid min-w-0 justify-items-start gap-0.5">
					<button
						type="button"
						onClick={onOpenChange}
						className="cursor-pointer rounded-full border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
					>
						<Pill tone="info">{changeLabel(change)}</Pill>
					</button>
					{change.explanation && <span className="text-xs text-muted">{change.explanation}</span>}
				</span>
			)}
			{outdated?.state === 'outdated' && (
				<span title={outdatedTitle(outdated)}>
					<Pill tone="warn">Outdated</Pill>
				</span>
			)}
			{outdated?.state === 'maybe-outdated' && (
				<span title={outdatedTitle(outdated)}>
					<Pill tone="warn" dashed>
						Maybe outdated
					</Pill>
				</span>
			)}
			{outdated?.state === 'cant-tell' && (
				<span title={outdated.reason ?? undefined} className="text-xs text-faint">
					Can't tell
				</span>
			)}
		</>
	);
}
