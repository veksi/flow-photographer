import { fireEvent, screen } from '@testing-library/react';
import { keys } from '../../lib/queries.ts';
import type { ShareDifference } from '../../../shared/types.ts';
import { describe, expect, it, vi } from 'vitest';
import { fakeBridge, previewFixture, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { ImportModal } from './ImportModal.tsx';
import { importedNotice, previewCounts } from './shareText.ts';

const code = 'flowphoto:1:abc';

function setup(bridge = fakeBridge()) {
	const onClose = vi.fn();
	const onImported = vi.fn();
	const view = renderWithApp(<ImportModal onClose={onClose} onImported={onImported} />, { bridge });

	return { ...view, onClose, onImported };
}

describe('ImportModal', () => {
	it('reads the clipboard, then asks main for a preview of its text', async () => {
		const bridge = fakeBridge({ readClipboardShare: vi.fn(async () => ({ ok: true as const, text: code })) });
		const { user } = setup(bridge);

		await user.click(screen.getByRole('button', { name: 'Paste from clipboard' }));

		expect(bridge.readClipboardShare).toHaveBeenCalledOnce();
		expect(bridge.previewShare).toHaveBeenCalledWith(code);
		expect(await screen.findByText('alpha.example.com')).toBeInTheDocument();
		// The text from the clipboard is never shown.
		expect(screen.getByRole('textbox', { name: 'Share code or JSON' })).toHaveValue('');
	});

	it('reads a chosen file, then asks for its preview', async () => {
		const bridge = fakeBridge({ pickShareFile: vi.fn(async () => ({ ok: true as const, text: '{"format":"x"}' })) });
		const { user } = setup(bridge);

		await user.click(screen.getByRole('button', { name: 'Choose file…' }));

		expect(bridge.previewShare).toHaveBeenCalledWith('{"format":"x"}');
	});

	it('previews pasted text', async () => {
		const { bridge, user } = setup();

		await user.click(screen.getByRole('textbox', { name: 'Share code or JSON' }));
		await user.paste(code);
		await user.click(screen.getByRole('button', { name: 'Preview' }));

		expect(bridge.previewShare).toHaveBeenCalledWith(code);
	});

	it('shows a clipboard or file error and asks for no preview', async () => {
		const { bridge, user } = setup(
			fakeBridge({ pickShareFile: vi.fn(async () => ({ ok: false as const, error: 'This share is too big.' })) })
		);

		await user.click(screen.getByRole('button', { name: 'Paste from clipboard' }));
		expect(await screen.findByRole('status')).toHaveTextContent('The clipboard holds no Flow Photographer share.');

		await user.click(screen.getByRole('button', { name: 'Choose file…' }));
		expect(await screen.findByRole('status')).toHaveTextContent('This share is too big.');
		expect(bridge.previewShare).not.toHaveBeenCalled();
	});

	it('shows what is in a new project, with one button: Import', async () => {
		const { user } = setup();

		await user.click(screen.getByRole('textbox', { name: 'Share code or JSON' }));
		await user.paste(code);
		await user.click(screen.getByRole('button', { name: 'Preview' }));

		expect(await screen.findByText('Alpha')).toBeInTheDocument();
		expect(screen.getByText('alpha.example.com')).toBeInTheDocument();
		expect(screen.getByText(previewCounts(previewFixture()))).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Import' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Add as copy' })).not.toBeInTheDocument();
	});

	it('offers Add as copy for a project this Mac has', async () => {
		const bridge = fakeBridge({
			previewShare: vi.fn(async () => ({ ok: true as const, preview: previewFixture({ existing: 'Alpha' }) })),
		});
		const { user } = setup(bridge);

		await user.click(screen.getByRole('textbox', { name: 'Share code or JSON' }));
		await user.paste(code);
		await user.click(screen.getByRole('button', { name: 'Preview' }));

		expect(await screen.findByText('You already have this project as Alpha.')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Add as copy' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument();
	});

	it('imports a new project and hands it over with the notice', async () => {
		const { bridge, user, onImported } = setup();

		await user.click(screen.getByRole('textbox', { name: 'Share code or JSON' }));
		await user.paste(code);
		await user.click(screen.getByRole('button', { name: 'Preview' }));
		await user.click(await screen.findByRole('button', { name: 'Import' }));

		expect(bridge.importShare).toHaveBeenCalledWith(code, 'new');
		expect(onImported).toHaveBeenCalledWith(projectFixture(), importedNotice);
	});

	it('imports a project this Mac has as a copy', async () => {
		const bridge = fakeBridge({
			previewShare: vi.fn(async () => ({ ok: true as const, preview: previewFixture({ existing: 'Alpha' }) })),
		});
		const { user, onImported } = setup(bridge);

		await user.click(screen.getByRole('textbox', { name: 'Share code or JSON' }));
		await user.paste(code);
		await user.click(screen.getByRole('button', { name: 'Preview' }));
		await user.click(await screen.findByRole('button', { name: 'Add as copy' }));

		expect(bridge.importShare).toHaveBeenCalledWith(code, 'copy');
		expect(onImported).toHaveBeenCalledWith(projectFixture(), importedNotice);
	});

	it('shows an error from the preview and goes no further', async () => {
		const bridge = fakeBridge({
			previewShare: vi.fn(async () => ({ ok: false as const, error: "This isn't a Flow Photographer share." })),
		});
		const { user } = setup(bridge);

		await user.click(screen.getByRole('textbox', { name: 'Share code or JSON' }));
		await user.paste('hello');
		await user.click(screen.getByRole('button', { name: 'Preview' }));

		expect(await screen.findByRole('status')).toHaveTextContent("This isn't a Flow Photographer share.");
		expect(bridge.importShare).not.toHaveBeenCalled();
	});

	it('shows an error from the import in the modal', async () => {
		const bridge = fakeBridge({
			importShare: vi.fn(async () => ({ ok: false as const, error: "Couldn't import the project: Disk full." })),
		});
		const { user, onImported } = setup(bridge);

		await user.click(screen.getByRole('textbox', { name: 'Share code or JSON' }));
		await user.paste(code);
		await user.click(screen.getByRole('button', { name: 'Preview' }));
		await user.click(await screen.findByRole('button', { name: 'Import' }));

		expect(await screen.findByRole('status')).toHaveTextContent("Couldn't import the project: Disk full.");
		expect(onImported).not.toHaveBeenCalled();
	});

	it('Escape and Cancel close without importing', async () => {
		const { bridge, user, onClose } = setup();

		expect(fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))).toBe(false);
		expect(onClose).toHaveBeenCalledTimes(1);
		await user.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(onClose).toHaveBeenCalledTimes(2);
		expect(bridge.importShare).not.toHaveBeenCalled();
	});

	describe('Update mine', () => {
		const existing = () => vi.fn(async () => ({ ok: true as const, preview: previewFixture({ existing: 'Alpha' }) }));
		const difference: ShareDifference = {
			id: '["setting","testAddress"]',
			group: 'project',
			kind: 'changed',
			label: 'Test address',
			context: null,
			mine: { title: 'Test address', lines: ['https://alpha.example.com'] },
			theirs: { title: 'Test address', lines: ['https://staging.example.com'] },
		};

		async function openReview(bridge: ReturnType<typeof fakeBridge>) {
			const view = setup(bridge);

			await view.user.click(screen.getByRole('textbox', { name: 'Share code or JSON' }));
			await view.user.paste(code);
			await view.user.click(screen.getByRole('button', { name: 'Preview' }));
			await view.user.click(await screen.findByRole('button', { name: 'Update mine' }));

			return view;
		}

		it('opens the review inside the same dialog', async () => {
			const bridge = fakeBridge({
				previewShare: existing(),
				getShareDifferences: vi.fn(async () => ({ ok: true as const, differences: [difference] })),
			});

			await openReview(bridge);

			expect(bridge.getShareDifferences).toHaveBeenCalledWith('alpha', code);
			expect(await screen.findByText('1 difference · 0 new items')).toBeInTheDocument();
			expect(screen.getAllByRole('dialog')).toHaveLength(1);
		});

		it('says when there is nothing to update', async () => {
			await openReview(fakeBridge({ previewShare: existing() }));

			expect(
				await screen.findByText('Nothing to update: your project already has everything in this share.')
			).toBeInTheDocument();
		});

		it('hands the project over with what happened, and reads its data again', async () => {
			for (const [loggedOut, notice] of [
				[false, 'Updated Alpha from the share.'],
				[true, 'Updated Alpha from the share. Log in again: the test address changed.'],
			] as const) {
				const bridge = fakeBridge({
					previewShare: existing(),
					getShareDifferences: vi.fn(async () => ({ ok: true as const, differences: [difference] })),
					applyShareChoices: vi.fn(async () => ({ ok: true as const, project: projectFixture(), loggedOut })),
				});
				const view = await openReview(bridge);
				const invalidate = vi.spyOn(view.client, 'invalidateQueries');

				await view.user.click(await screen.findByRole('button', { name: 'Apply' }));

				expect(view.onImported).toHaveBeenCalledWith(projectFixture(), notice);
				for (const key of [
					keys.flows('alpha'),
					keys.recipes('alpha'),
					keys.designLinks('alpha'),
					keys.session('alpha'),
				]) {
					expect(invalidate).toHaveBeenCalledWith({ queryKey: key });
				}
				view.unmount();
			}
		});
	});
});
