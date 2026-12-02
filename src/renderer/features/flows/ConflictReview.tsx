import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { ConflictChoice, FlowList, Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Caption } from '../../ui/Caption.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { viewsOf } from './conflictViews.ts';
import { DuplicateCard } from './DuplicateCard.tsx';
import { pendingConflicts, type Pending } from './useDuplicatesReview.ts';

/** One conflict: the two cards, why it was flagged, and the buttons. Keyed by the conflict, so each starts on the new card. */
export function ConflictReview({
	project,
	pending,
	position,
	onDecided,
	onClose,
}: {
	project: Project;
	pending: Pending;
	position: string;
	onDecided: () => void;
	onClose: () => void;
}) {
	const bridge = useBridge();
	const client = useQueryClient();
	const [choice, setChoice] = useState<ConflictChoice>('new');
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState('');
	const cards = useRef<(HTMLButtonElement | null)[]>([]);
	const { conflict } = pending;
	const { fresh, old } = viewsOf(pending);
	const kept = choice === 'new' ? fresh : old;
	const max = Math.max(fresh.screens?.length ?? 0, old.screens?.length ?? 0);
	const hiddenWord = pending.kind === 'flow' && pending.hidden.state === 'ignored' ? 'ignored' : 'deleted';

	// This review is keyed by its conflict, so after a choice the next one is new and the focus would drop to the page.
	useEffect(() => cards.current[0]?.focus(), []);

	// With two cards, every arrow key moves to the other one.
	function onKeyDown(event: KeyboardEvent) {
		if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) return;

		event.preventDefault();
		setChoice(choice === 'new' ? 'old' : 'new');
		cards.current[choice === 'new' ? 1 : 0]?.focus();
	}

	async function select() {
		setSaving(true);
		setError('');
		try {
			const next = await bridge.resolveConflict(project.id, conflict.id, choice);

			onDecided();
			client.setQueryData<FlowList>(keys.flows(project.id), next);
			if (!pendingConflicts(next).length) onClose();
		} catch (failure) {
			setError(`Couldn't save your choice: ${errorText(failure)}`);
		} finally {
			setSaving(false);
		}
	}

	return (
		<>
			<div className="grid gap-1.5">
				<Caption as="span">{position}</Caption>
				<h2 id="duplicates-title" className="m-0 text-xl font-medium">
					Which one should stay?
				</h2>
				<p className="m-0 max-w-[640px] text-muted">
					{`The last scan found a ${pending.kind} that looks like one you ${hiddenWord}. Select the one to keep. The app remembers your choice for later scans.`}
				</p>
				<p className="m-0 text-[13px] text-soft">
					{`${conflict.from === 'claude' ? 'Why Claude flagged it' : 'Why it was flagged'}: ${conflict.reason}`}
				</p>
			</div>
			<div
				role="radiogroup"
				aria-label="Which one to keep"
				onKeyDown={onKeyDown}
				className="grid grid-cols-1 gap-3.5 min-[640px]:grid-cols-2"
			>
				{[
					{ value: 'new' as const, view: fresh },
					{ value: 'old' as const, view: old },
				].map(({ value, view }, index) => (
					<DuplicateCard
						key={value}
						view={view}
						max={max}
						selected={choice === value}
						onSelect={() => setChoice(value)}
						buttonRef={(element) => {
							cards.current[index] = element;
						}}
					/>
				))}
			</div>
			{error && <Notice>{error}</Notice>}
			<div className="flex flex-wrap items-center justify-between gap-3">
				<p className="m-0 min-w-0 text-muted">{`Keeps: ${kept.name}`}</p>
				<div className="flex gap-2.5">
					<Button variant="secondary" onClick={onClose}>
						Decide later
					</Button>
					<Button onClick={() => void select()} disabled={saving}>
						Select
					</Button>
				</div>
			</div>
		</>
	);
}
