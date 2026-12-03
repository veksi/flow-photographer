import type { RunJob } from '../../../shared/types.ts';
import { useUsageLive } from '../../lib/queries.ts';
import { tokensText } from './usageText.ts';

/**
 * What a project's running scan, capture or comparison has used of Claude so far: "1.2M tokens · 6% of 5-hour limit",
 * or the tokens alone when Claude reports no plan numbers. Nothing before the run's first usage event or after its last.
 */
export function UsageMeter({ job, projectId }: { job: RunJob; projectId: string }) {
	const { data: live } = useUsageLive(job, projectId);

	if (!live || live.done) return null;

	const tokens = `${tokensText(live.tokens)} tokens`;

	return (
		<p className="m-0 text-[13px] whitespace-nowrap text-muted">
			{live.share === null ? tokens : `${tokens} · ${Math.round(live.share)}% of 5-hour limit`}
		</p>
	);
}
