import type { ScreenKind } from '../../../shared/types.ts';
import { Pill, type PillTone } from '../../ui/Pill.tsx';
import { screensSummary } from './screensSummary.ts';

/** How many screen names a card lists before "+N more". */
const shownScreens = 4;

/** What one side of a duplicate shows. A flow has a start path and screens; a screen has a kind. */
export interface DuplicateView {
	pill: { label: string; tone: PillTone };
	name: string;
	start?: string;
	kind?: ScreenKind;
	screens?: { name: string; kind: ScreenKind }[];
	note: string;
}

const kindLabels: Record<ScreenKind, string> = { page: 'Page', state: 'State' };

/** The look of a card to pick from: the duplicates review's and the share review's. */
export function choiceCardClass(selected: boolean): string {
	return `grid min-w-0 cursor-pointer content-start justify-items-start gap-2.5 rounded-[14px] border bg-card p-[18px] text-left text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${selected ? 'border-accent shadow-[0_0_0_4px_color-mix(in_srgb,var(--c-accent)_14%,transparent)]' : 'border-line'}`;
}

/**
 * One of the two cards of the review. It is a radio of a group the modal keeps, so a click and the arrow keys pick it.
 *
 * @param max The screen count of the larger card, for the length of the bars.
 */
export function DuplicateCard({
	view,
	max,
	selected,
	onSelect,
	buttonRef,
}: {
	view: DuplicateView;
	max: number;
	selected: boolean;
	onSelect: () => void;
	buttonRef: (element: HTMLButtonElement | null) => void;
}) {
	const { pill, name, start, kind, screens, note } = view;
	const summary = screens && screensSummary(screens, max);
	const more = screens ? screens.length - shownScreens : 0;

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
			<Pill tone={pill.tone} dot>
				{pill.label}
			</Pill>
			<span className="grid min-w-0 max-w-full gap-0.5">
				<span className="text-[15px] font-medium break-words">{name}</span>
				{start && <span className="font-mono text-xs leading-4 break-all text-muted">{start}</span>}
				{kind && <span className="text-xs text-muted">{kindLabels[kind]}</span>}
			</span>
			{summary && screens && (
				<>
					<span className="flex items-baseline gap-x-1.5">
						<span className="font-medium whitespace-nowrap tabular-nums">{summary.total}</span>
						{summary.split && <span className="text-xs text-muted">{summary.split}</span>}
					</span>
					<span aria-hidden="true" className="flex h-1 w-full max-w-[180px] overflow-hidden rounded-[2px] bg-track">
						<span className="bg-page-bar" style={{ width: `${summary.pagePct}%` }} />
						<span className="bg-state-bar" style={{ width: `${summary.statePct}%` }} />
					</span>
					{screens.length > 0 && (
						<span className="flex flex-wrap gap-1.5">
							{screens.slice(0, shownScreens).map((screen, index) => (
								<span key={index} className="inline-flex h-6 items-center rounded-md bg-track px-2 text-xs text-soft">
									{screen.name}
								</span>
							))}
							{more > 0 && (
								<span className="inline-flex h-6 items-center rounded-md border border-dashed border-dash-line px-2 text-xs text-muted">
									{`+${more} more`}
								</span>
							)}
						</span>
					)}
				</>
			)}
			<span className="text-[13px] text-muted">{note}</span>
		</button>
	);
}
