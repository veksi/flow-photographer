import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { ProjectHeader } from '../projects/ProjectHeader.tsx';
import { copiedText, longCodeText } from './shareText.ts';

async function choose(item: string, bridge = fakeBridge()) {
	const view = renderWithApp(
		<ProjectHeader
			project={projectFixture()}
			onEdit={() => {}}
			onTake={() => {}}
			takeCount={null}
			outdatedCount={0}
			onShowOutdated={() => {}}
		/>,
		{ bridge }
	);

	await view.user.click(screen.getByRole('button', { name: 'Share' }));
	await view.user.click(screen.getByRole('menuitem', { name: item }));

	return view;
}

describe('the Share menu in the project header', () => {
	it('copies the share code and says what is in it', async () => {
		const { bridge } = await choose('Copy share code');

		expect(bridge.copyShareCode).toHaveBeenCalledWith('alpha');
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(await screen.findByRole('status')).toHaveTextContent(copiedText);
		expect(screen.queryByText(longCodeText)).not.toBeInTheDocument();
	});

	it('adds a note to a code too long for one Slack message', async () => {
		await choose('Copy share code', fakeBridge({ copyShareCode: vi.fn(async () => ({ length: 40_000, long: true })) }));

		expect(await screen.findByText(copiedText, { exact: false })).toHaveTextContent(longCodeText);
	});

	it('says where Export file saved the share, and nothing when the dialog was cancelled', async () => {
		const path = '/Users/me/Downloads/Alpha.flowphoto.json';
		const { bridge } = await choose('Export file…', fakeBridge({ exportShareFile: vi.fn(async () => path) }));

		expect(bridge.exportShareFile).toHaveBeenCalledWith('alpha');
		expect(await screen.findByRole('status')).toHaveTextContent(`Saved to ${path}.`);
	});

	it('shows nothing after a cancelled save', async () => {
		const { bridge } = await choose('Export file…');

		await vi.waitFor(() => expect(bridge.exportShareFile).toHaveBeenCalled());
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
	});

	it('shows a failure', async () => {
		await choose(
			'Copy share code',
			fakeBridge({
				copyShareCode: vi.fn(async () => {
					throw new Error('No such project.');
				}),
			})
		);

		expect(await screen.findByRole('status')).toHaveTextContent("Couldn't copy the share code: No such project.");
	});
});
