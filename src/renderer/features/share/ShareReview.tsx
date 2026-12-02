import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type KeyboardEvent } from 'react';
import { choicesForAll, defaultChoices, differenceSummary } from '../../../shared/share-choices.ts';
import type { ApplyShareResult, ShareChoice, ShareDifference, ShareGroup } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, projectQueryKeys } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { ShareCard } from './ShareCard.tsx';

const groupTitles: Record<ShareGroup, string> = {
	project: 'Project settings',
	flows: 'Flows',
	recipes: 'Recipes and design links',
};

const nameOf = (item: ShareDifference) => (item.context ? `${item.label} in ${item.context}` : item.label);

/** A difference: Mine and Theirs side by side, picked with a click or the arrow keys. */
function Changed({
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

/** An item only theirs has: their card and a switch to add it or skip it. */
function Added({ item, added, onToggle }: { item: ShareDifference; added: boolean; onToggle: () => void }) {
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

/**
 * Update mine: every difference between the designer's project and the share, grouped, each Mine by default, and each
 * item only theirs has added by default. Apply sends exactly these choices; main checks them again before it writes.
 *
 * @param onDone The choices were saved.
 * @param onCancel Close without saving anything.
 */
export function ShareReview({
	projectId,
	text,
	differences,
	onDone,
	onCancel,
}: {
	projectId: string;
	text: string;
	differences: ShareDifference[];
	onDone: (result: Extract<ApplyShareResult, { ok: true }>) => void;
	onCancel: () => void;
}) {
	const bridge = useBridge();
	const client = useQueryClient();
	const [choices, setChoices] = useState(() => defaultChoices(differences));
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const choose = (id: string, choice: ShareChoice) => setChoices((current) => ({ ...current, [id]: choice }));

	/** A failed Apply may have saved some of the stores, so what the window holds for the project is read again. */
	function readAgain() {
		for (const queryKey of [keys.projects, ...projectQueryKeys(projectId)]) {
			void client.invalidateQueries({ queryKey });
		}
	}

	async function apply() {
		setError(null);
		setSaving(true);
		try {
			const result = await bridge.applyShareChoices(projectId, text, choices);

			if (result.ok) onDone(result);
			else {
				readAgain();
				setError(result.error);
			}
		} catch (failure) {
			readAgain();
			setError(errorText(failure));
		} finally {
			setSaving(false);
		}
	}

	return (
		<div className="grid gap-5">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<p className="m-0 text-muted">{differenceSummary(differences)}</p>
				<div className="flex flex-wrap gap-2">
					<Button
						variant="secondary"
						size="small"
						onClick={() => setChoices((current) => choicesForAll(differences, current, 'theirs'))}
					>
						Use theirs for all
					</Button>
					<Button
						variant="secondary"
						size="small"
						onClick={() => setChoices((current) => choicesForAll(differences, current, 'mine'))}
					>
						Keep mine for all
					</Button>
				</div>
			</div>
			{(Object.keys(groupTitles) as ShareGroup[]).map((group) => {
				const items = differences.filter((item) => item.group === group);

				return (
					items.length > 0 && (
						<section key={group} className="grid gap-4">
							<h3 className="m-0 text-base font-medium">{groupTitles[group]}</h3>
							{items.map((item) => (
								<div key={item.id} className="grid gap-2">
									<p className="m-0 text-[13px] text-soft">
										{item.context ? `${item.label} · ${item.context}` : item.label}
									</p>
									{item.kind === 'changed' ? (
										<Changed item={item} choice={choices[item.id]} onChoose={(choice) => choose(item.id, choice)} />
									) : (
										<Added
											item={item}
											added={choices[item.id] === 'add'}
											onToggle={() => choose(item.id, choices[item.id] === 'add' ? 'skip' : 'add')}
										/>
									)}
								</div>
							))}
						</section>
					)
				);
			})}
			{error !== null && <Notice>{error}</Notice>}
			<div className="flex flex-wrap justify-end gap-2.5">
				<Button variant="secondary" onClick={onCancel}>
					Cancel
				</Button>
				<Button disabled={saving} onClick={() => void apply()}>
					Apply
				</Button>
			</div>
		</div>
	);
}
