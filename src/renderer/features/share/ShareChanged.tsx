import { useRef, type KeyboardEvent } from 'react';
import type { ShareChoice, ShareDifference } from '../../../shared/types.ts';
import { ShareCard } from './ShareCard.tsx';

const nameOf = (item: ShareDifference) => (item.context ? `${item.label} in ${item.context}` : item.label);

/** A difference: Mine and Theirs side by side, picked with a click or the arrow keys. */
export function ShareChanged({
	item,
	choice,
	onChoose,
}: {
	item: ShareDifference;
	choice: ShareChoice;
	onChoose: (choice: 'mine' | 'theirs') => void;
}) {
	const cards = useRef<(HTMLButtonElement | null)[]>([]);

	function onKeyDown(event: KeyboardEvent) {
		if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) return;
		event.preventDefault();

		const next = choice === 'mine' ? 'theirs' : 'mine';

		onChoose(next);
		cards.current[next === 'mine' ? 0 : 1]?.focus();
	}

	return (
		<div
			role="radiogroup"
			aria-label={nameOf(item)}
			onKeyDown={onKeyDown}
			className="grid grid-cols-1 gap-3.5 min-[640px]:grid-cols-2"
		>
			{item.mine && (
				<ShareCard
					side={item.mine}
					pill="Mine"
					selected={choice === 'mine'}
					onSelect={() => onChoose('mine')}
					buttonRef={(element) => {
						cards.current[0] = element;
					}}
				/>
			)}
			<ShareCard
				side={item.theirs}
				pill="Theirs"
				selected={choice === 'theirs'}
				onSelect={() => onChoose('theirs')}
				buttonRef={(element) => {
					cards.current[1] = element;
				}}
			/>
		</div>
	);
}
