import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type {
	ApplyShareResult,
	ImportMode,
	Project,
	ShareDifference,
	SharePreview as Preview,
	ShareTextResult,
} from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, projectQueryKeys } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { importedNotice } from './shareText.ts';

/**
 * The steps of importing a project, each shown in the modal when it fails: the text read from the clipboard or a file, or
 * typed, and its preview; the import itself; and, for a project the designer already has, the differences to review.
 *
 * @param onImported The project was saved: open it and show `notice`.
 */
export function useImportShare(onImported: (project: Project, notice: string) => void) {
	const bridge = useBridge();
	const client = useQueryClient();
	const [shared, setShared] = useState<{ text: string; preview: Preview } | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [differences, setDifferences] = useState<ShareDifference[] | null>(null);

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
		for (const key of [keys.projects, ...projectQueryKeys(project.id)]) {
			void client.invalidateQueries({ queryKey: key });
		}
		onImported(
			project,
			loggedOut
				? `Updated ${project.name} from the share. Log in again: the test address changed.`
				: `Updated ${project.name} from the share.`
		);
	}

	return {
		shared,
		differences,
		error,
		busy,
		paste: () => step(() => read(bridge.readClipboardShare)),
		chooseFile: () => step(() => read(bridge.pickShareFile)),
		previewText: (text: string) => step(() => preview(text)),
		importAs: (mode: ImportMode) => step(() => importAs(mode)),
		review: () => step(review),
		updated,
	};
}
