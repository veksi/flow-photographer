import { useState } from 'react';
import type { Project } from '../../../shared/types.ts';
import { Button } from '../../ui/Button.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { TextArea } from '../../ui/TextArea.tsx';
import { SharePreview } from './SharePreview.tsx';
import { ShareReview } from './ShareReview.tsx';
import { useImportShare } from './useImportShare.ts';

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
	const [typed, setTyped] = useState('');
	const { shared, differences, error, busy, paste, chooseFile, previewText, importAs, review, updated } =
		useImportShare(onImported);

	return (
		<Modal open onClose={onClose} labelledBy="import-title">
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
							<Button variant="secondary" disabled={busy} onClick={paste}>
								Paste from clipboard
							</Button>
							<Button variant="secondary" disabled={busy} onClick={chooseFile}>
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
									onClick={() => previewText(typed)}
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
								<Button disabled={busy} onClick={() => importAs('new')}>
									Import
								</Button>
							)}
							{shared && shared.preview.existing !== null && (
								<>
									<Button variant="secondary" disabled={busy} onClick={() => importAs('copy')}>
										Add as copy
									</Button>
									<Button disabled={busy} onClick={review}>
										Update mine
									</Button>
								</>
							)}
						</div>
					</>
				)}
			</div>
		</Modal>
	);
}
