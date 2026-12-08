import { useState } from 'react';
import type { ScreenKind } from '../../../shared/types.ts';
import { Button } from '../../ui/Button.tsx';
import { CheckMenu, type CheckOption } from '../../ui/CheckMenu.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { accessLabels, accessValues } from './accessLabels.ts';
import {
	designChoices,
	emptyFilter,
	figmaChoices,
	shotChoices,
	type ChoiceCounts,
	type DesignChoice,
	type FigmaChoice,
	type FlowFilter,
	type ShotChoice,
} from './flowFilter.ts';
import { statusChoices, statusLabels, type StatusChoice } from './flowStatus.ts';

const shotLabels: Record<ShotChoice, string> = {
	none: 'No screenshot',
	couldnt: "Couldn't reach",
	changed: 'Changed',
	outdated: 'Outdated',
};
const designLabels: Record<DesignChoice, string> = { linked: 'Linked to a design', unlinked: 'Not linked' };
const kindLabels: Record<ScreenKind, string> = { page: 'Page', state: 'State' };
const figmaLabels: Record<FigmaChoice, string> = { placed: 'Placed', unplaced: 'Not placed' };
const originLabels = { scan: 'Scan', designer: 'You' } as const;

const kindValues = Object.keys(kindLabels) as ScreenKind[];
const originValues = Object.keys(originLabels) as (keyof typeof originLabels)[];

/** A choice in use: the chip shows its label, and its button takes it out of the filter. */
interface Chip {
	id: string;
	label: string;
	remove: () => void;
}

/** One group of choices of a menu, with its ticks and chips worked out. */
interface Part {
	menu: string;
	options: CheckOption[];
	chosen: string[];
	chips: Chip[];
	toggle: (value: string) => void;
}

/**
 * The choices of one filter group. Their menu values are `<key>:<choice>`, so groups sharing the More menu never clash.
 *
 * @param group The heading to show over the choices; for a menu that has more than one group.
 * @param hidden Choices to leave out of the list unless they are chosen.
 */
function part<T extends string>(
	menu: string,
	key: string,
	values: readonly T[],
	labels: Record<T, string>,
	counts: Record<T, number>,
	chosen: readonly T[],
	choose: (next: T[]) => void,
	{ group, hidden = [] }: { group?: string; hidden?: readonly T[] } = {}
): Part {
	const id = (value: T) => `${key}:${value}`;
	const flip = (value: T) => choose(chosen.includes(value) ? chosen.filter((c) => c !== value) : [...chosen, value]);
	const shown = values.filter((value) => !hidden.includes(value) || chosen.includes(value));

	return {
		menu,
		options: shown.map((value) => ({ value: id(value), label: labels[value], count: counts[value], group })),
		chosen: chosen.map(id),
		chips: chosen.map((value) => ({ id: id(value), label: labels[value], remove: () => flip(value) })),
		toggle: (value) => {
			const found = values.find((candidate) => id(candidate) === value);

			if (found !== undefined) flip(found);
		},
	};
}

/**
 * The text of the search box, held here so that typing in the middle keeps the caret: the filter comes back from the
 * query cache a moment late, and a box controlled by that old value would jump its caret to the end.
 *
 * @param stored The text the filter has.
 * @param save Puts the text into the filter.
 * @returns The text to show, and `write` to type a new one. A text that does not come from `write` (Clear, a link, another
 * project) replaces what is shown; the echo of what `write` saved does not.
 */
function useSearchText(stored: string, save: (text: string) => void) {
	const [text, setText] = useState(stored);
	const [written, setWritten] = useState(stored);
	const [seen, setSeen] = useState(stored);

	if (stored !== seen) {
		setSeen(stored);

		if (stored !== written) {
			setText(stored);
			setWritten(stored);
		}
	}

	return {
		text,
		write: (next: string) => {
			setText(next);
			setWritten(next);
			save(next);
		},
	};
}

/**
 * The search box, the five menus, a chip per choice in use, and the summary line with Clear.
 *
 * @param counts How many of each choice the whole project has.
 * @param hasFigmaPage Whether the Figma group shows under More.
 * @param summary Shown while a filter is set.
 */
export function FlowsFilterBar({
	filter,
	counts,
	hasFigmaPage,
	summary,
	onChange,
}: {
	filter: FlowFilter;
	counts: ChoiceCounts;
	hasFigmaPage: boolean;
	summary: { flows: number; total: number; screens: number } | null;
	onChange: (next: FlowFilter) => void;
}) {
	const { text, write } = useSearchText(filter.text, (next) => onChange({ ...filter, text: next }));
	// Nothing is hidden, so there is nothing to bring back.
	const noHidden: StatusChoice[] = (['ignored', 'deleted'] as const).filter((choice) => counts.status[choice] === 0);
	const menus: Part[][] = [
		[
			part('Access', 'access', accessValues, accessLabels, counts.access, filter.access, (next) =>
				onChange({ ...filter, access: next })
			),
		],
		[
			part(
				'Status',
				'status',
				statusChoices,
				statusLabels,
				counts.status,
				filter.status,
				(next) => onChange({ ...filter, status: next }),
				{ hidden: noHidden }
			),
		],
		[
			part('Screenshots', 'shots', shotChoices, shotLabels, counts.shots, filter.shots, (next) =>
				onChange({ ...filter, shots: next })
			),
		],
		[
			part('Design', 'design', designChoices, designLabels, counts.design, filter.design, (next) =>
				onChange({ ...filter, design: next })
			),
		],
		[
			part(
				'More',
				'kind',
				kindValues,
				kindLabels,
				counts.kind,
				filter.kind,
				(next) => onChange({ ...filter, kind: next }),
				{ group: 'Kind' }
			),
			...(hasFigmaPage
				? [
						part(
							'More',
							'figma',
							figmaChoices,
							figmaLabels,
							counts.figma,
							filter.figma,
							(next) => onChange({ ...filter, figma: next }),
							{ group: 'Figma' }
						),
					]
				: []),
			part(
				'More',
				'origin',
				originValues,
				originLabels,
				counts.origin,
				filter.origin,
				(next) => onChange({ ...filter, origin: next }),
				{ group: 'Added by' }
			),
		],
	];
	const chips = menus.flat().flatMap((entry) => entry.chips);

	return (
		<div className="grid gap-2.5">
			<div className="flex flex-wrap items-center gap-2">
				<label className="flex h-[34px] items-center gap-2 rounded-full focus-within:outline-2 focus-within:outline-focus border border-input-line bg-input px-3 text-muted">
					<Icon name="search" size={13} />
					<input
						type="search"
						value={text}
						placeholder="Search flows and screens"
						aria-label="Search flows and screens"
						onChange={(event) => write(event.target.value)}
						className="w-52 border-none bg-transparent text-[13px] text-text outline-none placeholder:text-muted"
					/>
				</label>
				{menus.map((parts, index) => {
					const [first] = parts;

					return (
						<CheckMenu
							key={first?.menu}
							label={first?.menu ?? ''}
							options={parts.flatMap((entry) => entry.options)}
							chosen={parts.flatMap((entry) => entry.chosen)}
							onToggle={(value) => parts.forEach((entry) => entry.toggle(value))}
							// The last menu sits at the right end of the row, so its list opens leftwards.
							align={index === menus.length - 1 ? 'right' : 'left'}
						/>
					);
				})}
			</div>
			{(chips.length > 0 || summary) && (
				<div className="flex flex-wrap items-center gap-2">
					{chips.map((chip) => (
						<span
							key={chip.id}
							className="inline-flex h-6 items-center gap-1 rounded-full bg-neutral-bg pr-1 pl-2.5 text-xs font-medium text-neutral-fg"
						>
							{chip.label}
							<button
								type="button"
								aria-label={`Remove filter: ${chip.label}`}
								onClick={chip.remove}
								className="grid size-4 cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-neutral-fg hover:bg-card-on focus-visible:outline-2 focus-visible:outline-focus"
							>
								<Icon name="close" size={8} />
							</button>
						</span>
					))}
					{summary && (
						<>
							<span
								className="text-muted"
								aria-live="polite"
							>{`${summary.flows} of ${summary.total} flows · ${summary.screens} ${summary.screens === 1 ? 'screen' : 'screens'}`}</span>
							<Button variant="secondary" size="small" onClick={() => onChange(emptyFilter)}>
								Clear
							</Button>
						</>
					)}
				</div>
			)}
		</div>
	);
}
