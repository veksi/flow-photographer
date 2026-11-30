import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { ConflictChoice, FlowList, Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys } from '../../lib/queries.ts';
import { errorText, timeAgo } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Caption } from '../../ui/Caption.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { DuplicateCard, type DuplicateView } from './DuplicateCard.tsx';
import { liveScreens } from './FlowItem.tsx';
import { flowStatus } from './flowStatus.ts';
import { pendingConflicts, type Pending } from './useDuplicatesReview.ts';

/** The new card and the old card of a conflict. */
function viewsOf(pending: Pending): { fresh: DuplicateView; old: DuplicateView } {
	const pill = { label: 'New from the scan', tone: 'info' as const };
	const keepOld = 'Keeps your list as it is. The new one is dropped.';

	if (pending.kind === 'flow') {
		const { conflict, hidden } = pending;
		const status = flowStatus(hidden, null);
		const word = hidden.state === 'ignored' ? 'ignored' : 'deleted';

		return {
			fresh: {
				pill,
				name: conflict.item.name,
				start: conflict.item.start,
				screens: conflict.item.screens,
				note: `Adds it as an active flow. The ${word} one stays ${word}.`,
			},
			old: {
				pill: { ...status, label: hidden.hiddenAt ? `${status.label} ${timeAgo(hidden.hiddenAt)}` : status.label },
				name: hidden.name,
				start: hidden.start,
				screens: liveScreens(hidden),
				note: keepOld,
			},
		};
	}

	const { conflict, hidden } = pending;

	return {
		fresh: {
			pill,
			name: conflict.item.name,
			kind: conflict.item.kind,
			note: 'Adds it to the flow. The deleted one stays deleted.',
		},
		old: { pill: { label: 'Deleted', tone: 'bad' }, name: hidden.name, kind: hidden.kind, note: keepOld },
	};
}

/** One conflict: the two cards, why it was flagged, and the buttons. Keyed by the conflict, so each starts on the new card. */
function ConflictReview({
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

/**
 * The review of possible duplicates, one at a time, in a modal dialog. The first conflict of the list is the one shown:
 * a choice takes it off the list, so the next one comes up. Escape, a click on the backdrop and Decide later close it
 * without deciding.
 *
 * @param list The project's flow list, with its conflicts.
 * @param onClose Close the review.
 */
export function DuplicatesModal({ project, list, onClose }: { project: Project; list: FlowList; onClose: () => void }) {
	const dialog = useRef<HTMLDialogElement>(null);
	const all = pendingConflicts(list);
	const [first] = all;
	// The count starts when the modal opens. A list that changes under it counts what is pending now.
	const [decided, setDecided] = useState(0);

	useEffect(() => {
		const element = dialog.current;

		if (element && !element.open) element.showModal();

		return () => element?.close();
	}, []);

	// A click on the backdrop has the dialog itself as its target; the padding is inside, so a click there does not.
	function onBackdropClick(event: MouseEvent) {
		if (event.target === event.currentTarget) onClose();
	}

	return (
		<dialog
			ref={dialog}
			aria-labelledby="duplicates-title"
			onCancel={(event) => {
				// The component closes the dialog by going away.
				event.preventDefault();
				onClose();
			}}
			onClick={onBackdropClick}
			className="m-auto max-h-[calc(100vh-48px)] w-[min(880px,calc(100vw-48px))] overflow-y-auto rounded-[18px] border border-line bg-panel p-0 text-text"
		>
			{first && (
				<div className="grid gap-5 p-7">
					<ConflictReview
						key={first.conflict.id}
						project={project}
						pending={first}
						position={`Duplicate ${decided + 1} of ${decided + all.length}`}
						onDecided={() => setDecided((count) => count + 1)}
						onClose={onClose}
					/>
				</div>
			)}
		</dialog>
	);
}
