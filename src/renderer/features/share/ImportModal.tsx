import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { ImportMode, Project, SharePreview as Preview, ShareTextResult } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { TextArea } from '../../ui/TextArea.tsx';
import { SharePreview } from './SharePreview.tsx';
import { importedNotice } from './shareText.ts';

/**
 * Import a project: from the clipboard, a file, or pasted text. Main reads and checks the text and answers a preview;
 * nothing is saved until Import or Add as copy. Text from the clipboard or a file is kept, never shown.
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
	const dialog = useRef<HTMLDialogElement>(null);
	const [typed, setTyped] = useState('');
	const [shared, setShared] = useState<{ text: string; preview: Preview } | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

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
						<Button disabled={busy} onClick={() => step(() => importAs('copy'))}>
							Add as copy
						</Button>
					)}
				</div>
			</div>
		</dialog>
	);
}
