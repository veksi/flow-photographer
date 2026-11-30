import { Icon } from '../../ui/Icon.tsx';

/** A line over the Flows panel: possible duplicates from the last scan are waiting for a decision. */
export function DuplicatesBanner({ count, onReview }: { count: number; onReview: () => void }) {
	return (
		<div
			role="status"
			className="flex flex-wrap items-center gap-3.5 rounded-xl border border-warn-line bg-warn-bg px-4 py-3"
		>
			<span aria-hidden="true" className="grid size-7 place-items-center rounded-lg bg-warn-chip text-warn-ink">
				<Icon name="duplicate" size={16} />
			</span>
			<p className="m-0 min-w-0 flex-1 text-warn-ink">
				<span className="font-medium text-text">{count}</span>
				{` possible ${count === 1 ? 'duplicate' : 'duplicates'} from the last scan ${count === 1 ? 'is' : 'are'} waiting for you.`}
			</p>
			<button
				type="button"
				onClick={onReview}
				className="h-[34px] cursor-pointer rounded-full border-0 bg-warn-btn px-3.5 font-medium text-warn-btn-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
			>
				Review
			</button>
		</div>
	);
}
