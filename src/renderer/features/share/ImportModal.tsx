import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type {
	ApplyShareResult,
	ImportMode,
	Project,
	ShareDifference,
	SharePreview as Preview,
	ShareTextResult,
} from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { TextArea } from '../../ui/TextArea.tsx';
import { SharePreview } from './SharePreview.tsx';
import { ShareReview } from './ShareReview.tsx';
import { importedNotice } from './shareText.ts';

/**
 * Import a project: from the clipboard, a file, or pasted text. Main reads and checks the text and answers a preview;
 * nothing is saved until Import, Add as copy, or Apply in the review Update mine opens in the same dialog. Text from
 * the clipboard or a file is kept, never shown.
 *
 * @param onImported The project was saved: open it and show `notice`.
 */
export function ImportModal({
	onClose,
	onImported,
}: {
	onClose: () => void;
	onImported: (project: Project, notice: string) => void;
}) {
	const bridge = useBridge();
	const client = useQueryClient();
	const dialog = useRef<HTMLDialogElement>(null);
	const [typed, setTyped] = useState('');
	const [shared, setShared] = useState<{ text: string; preview: Preview } | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [differences, setDifferences] = useState<ShareDifference[] | null>(null);

	useEffect(() => {
		const element = dialog.current;

		if (element && !element.open) element.showModal();

		return () => element?.close();
	}, []);

	/** Runs one step of the import, showing what went wrong in the modal. */
	async function step(action: () => Promise<void>) {
		setError(null);
		setBusy(true);
		try {
			await action();
		} catch (failure) {
			setError(errorText(failure));
		} finally {
			setBusy(false);
		}
	}

	async function preview(text: string) {
		const result = await bridge.previewShare(text);

		if (!result.ok) {
			setShared(null);
			setError(result.error);
		} else {
			setShared({ text, preview: result.preview });
		}
	}

	/** Text from the clipboard or a file; null when the file dialog was cancelled. */
	async function read(source: () => Promise<ShareTextResult | null>) {
		const result = await source();

		if (result === null) return;
		if (!result.ok) {
			setShared(null);
			setError(result.error);
		} else {
			await preview(result.text);
		}
	}

	async function importAs(mode: ImportMode) {
		if (!shared) return;

		const result = await bridge.importShare(shared.text, mode);

		if (!result.ok) setError(result.error);
		else onImported(result.project, importedNotice);
	}

	async function review() {
		if (!shared) return;

		const result = await bridge.getShareDifferences(shared.preview.projectId, shared.text);

		if (!result.ok) setError(result.error);
		else setDifferences(result.differences);
	}

	function updated({ project, loggedOut }: Extract<ApplyShareResult, { ok: true }>) {
		for (const key of [
			keys.projects,
			keys.flows(project.id),
			keys.recipes(project.id),
			keys.designLinks(project.id),
			keys.session(project.id),
		]) {
			void client.invalidateQueries({ queryKey: key });
		}
		onImported(
			project,
			loggedOut
				? `Updated ${project.name} from the share. Log in again: the test address changed.`
				: `Updated ${project.name} from the share.`
		);
	}

	// A click on the backdrop has the dialog itself as its target; the padding is inside, so a click there does not.
	function onBackdropClick(event: MouseEvent) {
		if (event.target === event.currentTarget) onClose();
	}

	return (
		<dialog
			ref={dialog}
			aria-labelledby="import-title"
			onCancel={(event) => {
				// The component closes the dialog by going away.
				event.preventDefault();
				onClose();
			}}
			onClick={onBackdropClick}
			className="m-auto max-h-[calc(100vh-48px)] w-[min(640px,calc(100vw-48px))] overflow-y-auto rounded-[18px] border border-line bg-panel p-0 text-text"
		>
			<div className="grid gap-5 p-7">
				<div className="grid gap-1.5">
					<h2 id="import-title" className="m-0 text-xl font-medium">
						Import a project
					</h2>
					<p className="m-0 text-muted">A teammate's share code or file. Nothing is saved until you import it.</p>
				</div>
				{shared && differences !== null ? (
					<>
						<SharePreview preview={shared.preview} />
						{differences.length ? (
							<ShareReview
								projectId={shared.preview.projectId}
								text={shared.text}
								differences={differences}
								onDone={updated}
								onCancel={onClose}
							/>
						) : (
							<>
								<p role="status" className="m-0 text-muted">
									Nothing to update: your project already has everything in this share.
								</p>
								<div className="flex justify-end">
									<Button variant="secondary" onClick={onClose}>
										Close
									</Button>
								</div>
							</>
						)}
					</>
				) : (
					<>
						<div className="flex flex-wrap gap-2.5">
							<Button variant="secondary" disabled={busy} onClick={() => step(() => read(bridge.readClipboardShare))}>
								Paste from clipboard
							</Button>
							<Button variant="secondary" disabled={busy} onClick={() => step(() => read(bridge.pickShareFile))}>
								Choose file…
							</Button>
						</div>
						<div className="grid gap-2">
							<label htmlFor="share-text" className="text-[13px] text-muted">
								Share code or JSON
							</label>
							<TextArea
								id="share-text"
								value={typed}
								spellCheck={false}
								onChange={(event) => setTyped(event.target.value)}
							/>
							<div>
								<Button
									variant="secondary"
									size="small"
									disabled={busy || !typed.trim()}
									onClick={() => step(() => preview(typed))}
								>
									Preview
								</Button>
							</div>
						</div>
						{error !== null && <Notice>{error}</Notice>}
						{shared && <SharePreview preview={shared.preview} />}
						<div className="flex flex-wrap justify-end gap-2.5">
							<Button variant="secondary" onClick={onClose}>
								Cancel
							</Button>
							{shared?.preview.existing === null && (
								<Button disabled={busy} onClick={() => step(() => importAs('new'))}>
									Import
								</Button>
							)}
							{shared && shared.preview.existing !== null && (
								<>
									<Button variant="secondary" disabled={busy} onClick={() => step(() => importAs('copy'))}>
										Add as copy
									</Button>
									<Button disabled={busy} onClick={() => step(review)}>
										Update mine
									</Button>
								</>
							)}
						</div>
					</>
				)}
			</div>
		</dialog>
	);
}
