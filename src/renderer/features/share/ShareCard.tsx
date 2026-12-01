import type { ShareSide } from '../../../shared/types.ts';
import { Pill } from '../../ui/Pill.tsx';
import { choiceCardClass } from '../flows/DuplicateCard.tsx';

/**
 * One side of a difference in the share review: Mine or Theirs, its title and its lines, all as text (a design link
 * is its address, never a link). With `onSelect` it is a radio of a group the review keeps; without it, a plain card.
 */
export function ShareCard({
	side,
	pill,
	selected = false,
	onSelect,
	buttonRef,
}: {
	side: ShareSide;
	pill: 'Mine' | 'Theirs';
	selected?: boolean;
	onSelect?: () => void;
	buttonRef?: (element: HTMLButtonElement | null) => void;
}) {
	const body = (
		<>
			<Pill tone={pill === 'Mine' ? 'neutral' : 'info'} dot>
				{pill}
			</Pill>
			<span className="text-[15px] font-medium wrap-anywhere">{side.title}</span>
			<ul className="m-0 grid list-none gap-0.5 p-0 text-[13px] text-muted">
				{side.lines.map((line, index) => (
					<li key={index} className="wrap-anywhere">
						{line}
					</li>
				))}
			</ul>
		</>
	);

	if (!onSelect) return <div className={choiceCardClass(false).replace('cursor-pointer ', '')}>{body}</div>;

	return (
		<button
			ref={buttonRef}
			type="button"
			role="radio"
			aria-checked={selected}
			tabIndex={selected ? 0 : -1}
			onClick={onSelect}
			className={choiceCardClass(selected)}
		>
			{body}
		</button>
	);
}
