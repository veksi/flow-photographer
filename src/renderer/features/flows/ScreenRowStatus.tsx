import { screenChange } from '../../../shared/changes.ts';
import type { CaptureRecord, OutdatedReport, Variants } from '../../../shared/types.ts';
import { Pill } from '../../ui/Pill.tsx';
import { captureStatus } from '../capture/captureStatus.ts';
import { ScreenMarks } from '../capture/ScreenMarks.tsx';

/**
 * What the last scan and the last run say about a row: "Not found in last scan", the status (a status that is not "Not
 * tried" opens the screen's viewer), why, and the marks of the latest capture. The status and marks are for a saved screen only.
 *
 * @param saved The screen's place in the project's captures; null for a row the designer has not saved yet.
 */
export function ScreenRowStatus({
	missing,
	saved,
	record,
	variants,
	outdated,
	onView,
	onOpenChange,
}: {
	missing: boolean;
	saved: { flowId: string; screenId: string; storeKey: string } | null;
	record: CaptureRecord | undefined;
	variants: Variants;
	outdated: OutdatedReport | undefined;
	onView: (screenId: string) => void;
	onOpenChange: (screenId: string) => void;
}) {
	const status = saved ? captureStatus(record, saved) : null;

	if (!missing && !status) return null;

	return (
		<span className="ml-2.5 flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1">
			{missing && (
				<Pill tone="warn" dot>
					Not found in last scan
				</Pill>
			)}
			{status && (
				<>
					{status.tone === 'neutral' ? (
						<Pill tone="neutral">{status.label}</Pill>
					) : (
						<button
							type="button"
							onClick={() => saved && onView(saved.screenId)}
							className="cursor-pointer rounded-full border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
						>
							<Pill tone={status.tone} dot>
								{status.label}
							</Pill>
						</button>
					)}
					{status.detail && (
						<span title={status.detail} className="min-w-0 truncate text-xs text-muted">
							{status.detail}
						</span>
					)}
					{saved && (
						<ScreenMarks
							change={screenChange(record?.screens[saved.storeKey]?.captures ?? {}, variants)}
							outdated={outdated?.screens[saved.storeKey]}
							onOpenChange={() => onOpenChange(saved.screenId)}
						/>
					)}
				</>
			)}
		</span>
	);
}
