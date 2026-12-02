import type { ShareDifference } from '../../../shared/types.ts';
import { ShareCard } from './ShareCard.tsx';

/** An item only theirs has: their card and a switch to add it or skip it. */
export function ShareAdded({ item, added, onToggle }: { item: ShareDifference; added: boolean; onToggle: () => void }) {
	return (
		<div className="grid grid-cols-1 items-start gap-3.5 min-[640px]:grid-cols-2">
			<ShareCard side={item.theirs} pill="Theirs" />
			<button
				type="button"
				role="switch"
				aria-checked={added}
				aria-label={`Add ${item.label} ${item.theirs.title}${item.context ? ` in ${item.context}` : ''}`}
				onClick={onToggle}
				className="inline-flex cursor-pointer items-center gap-2.5 justify-self-start rounded-full border-0 bg-transparent p-1 text-text focus-visible:outline-2 focus-visible:outline-focus"
			>
				<span
					aria-hidden="true"
					className={`relative h-5 w-9 rounded-full transition-colors ${added ? 'bg-accent' : 'bg-track'}`}
				>
					<span
						className={`absolute top-0.5 size-4 rounded-full bg-white transition-[left] ${added ? 'left-[18px]' : 'left-0.5'}`}
					/>
				</span>
				Add
			</button>
		</div>
	);
}
