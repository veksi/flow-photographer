import type { SharePreview as Preview } from '../../../shared/types.ts';
import { previewCounts } from './shareText.ts';

/** What a share holds: its project's name, the test address's host, and the counts. Text only. */
export function SharePreview({ preview }: { preview: Preview }) {
	return (
		<div className="grid gap-1 rounded-[14px] border border-line bg-card px-4 py-3.5">
			<p className="m-0 text-[15px] font-medium wrap-anywhere">{preview.name}</p>
			<p className="m-0 text-[13px] text-muted wrap-anywhere">{preview.host}</p>
			<p className="m-0 text-[13px] text-soft">{previewCounts(preview)}</p>
			{preview.existing !== null && (
				<p className="m-0 mt-1.5 text-[13px] text-text wrap-anywhere">{`You already have this project as ${preview.existing}.`}</p>
			)}
		</div>
	);
}
