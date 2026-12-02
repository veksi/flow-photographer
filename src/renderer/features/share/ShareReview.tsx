import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { choicesForAll, defaultChoices, differenceSummary } from '../../../shared/share-choices.ts';
import type { ApplyShareResult, ShareChoice, ShareDifference, ShareGroup } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, projectQueryKeys } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { ShareAdded } from './ShareAdded.tsx';
import { ShareChanged } from './ShareChanged.tsx';

const groupTitles: Record<ShareGroup, string> = {
	project: 'Project settings',
	flows: 'Flows',
	recipes: 'Recipes and design links',
};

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
										<ShareChanged
											item={item}
											choice={choices[item.id]}
											onChoose={(choice) => choose(item.id, choice)}
										/>
									) : (
										<ShareAdded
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
