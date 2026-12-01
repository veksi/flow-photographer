import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { InstallResult, SetupItem } from '../../../shared/types.ts';
import { fakeBridge } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { SetupCheck } from './SetupCheck.tsx';

const git: SetupItem = { id: 'git', name: 'Git', ok: true, detail: 'git 2.50' };
const browser: SetupItem = {
	id: 'browser',
	name: 'Login browser',
	ok: false,
	detail: 'Not downloaded',
	fix: 'Download it once.',
	action: 'install-browser',
};

describe('SetupCheck', () => {
	test('shows the title, what it is for and the privacy note', async () => {
		renderWithApp(<SetupCheck />, { bridge: fakeBridge({ checkSetup: vi.fn(async () => [git]) }) });

		expect(await screen.findByRole('heading', { level: 1, name: 'Setup check' })).toBeInTheDocument();
		expect(screen.getByText('What this Mac needs before Flow Photographer can take screenshots.')).toBeInTheDocument();
		expect(screen.getByText('Everything stays on this Mac. Logins are never stored by the app.')).toBeInTheDocument();
	});

	test('shows how many items are ok in the ring', async () => {
		renderWithApp(<SetupCheck />, { bridge: fakeBridge({ checkSetup: vi.fn(async () => [git, browser]) }) });

		expect(await screen.findByText('1/2')).toBeInTheDocument();
	});

	test('marks each item as ready or missing for screen readers', async () => {
		renderWithApp(<SetupCheck />, { bridge: fakeBridge({ checkSetup: vi.fn(async () => [git, browser]) }) });

		const rows = await screen.findAllByRole('listitem');

		expect(within(rows[0]).getByText('Ready')).toBeInTheDocument();
		expect(within(rows[1]).getByText('Missing')).toBeInTheDocument();
	});

	test('says one thing is missing', async () => {
		renderWithApp(<SetupCheck />, { bridge: fakeBridge({ checkSetup: vi.fn(async () => [git, browser]) }) });

		expect(await screen.findByText('One thing is missing. Fix it, then press Check again.')).toBeInTheDocument();
		expect(screen.getByText('Download it once.')).toBeInTheDocument();
	});

	test('says how many things are missing', async () => {
		const other: SetupItem = { id: 'node', name: 'Node', ok: false, detail: 'Not found' };

		renderWithApp(<SetupCheck />, { bridge: fakeBridge({ checkSetup: vi.fn(async () => [other, browser]) }) });

		expect(await screen.findByText('2 things are missing. Fix them, then press Check again.')).toBeInTheDocument();
	});

	test('colours the lead red while something is missing and green when all is ready', async () => {
		const { unmount } = renderWithApp(<SetupCheck />, {
			bridge: fakeBridge({ checkSetup: vi.fn(async () => [git, browser]) }),
		});

		expect(await screen.findByText('One thing is missing. Fix it, then press Check again.')).toHaveClass('text-bad-fg');
		unmount();
		renderWithApp(<SetupCheck />, { bridge: fakeBridge({ checkSetup: vi.fn(async () => [git]) }) });

		expect(await screen.findByText('This Mac has everything the app needs.')).toHaveClass('text-ok-fg');
	});

	test('says the Mac has everything when all is ok', async () => {
		renderWithApp(<SetupCheck />, { bridge: fakeBridge({ checkSetup: vi.fn(async () => [git]) }) });

		expect(await screen.findByText('This Mac has everything the app needs.')).toBeInTheDocument();
		expect(screen.getByText('Git')).toBeInTheDocument();
		expect(screen.getByText('git 2.50')).toBeInTheDocument();
	});

	test('Check again runs the check once more', async () => {
		const { bridge, user } = renderWithApp(<SetupCheck />, {
			bridge: fakeBridge({ checkSetup: vi.fn(async () => [git]) }),
		});

		await screen.findByText('This Mac has everything the app needs.');
		await user.click(screen.getByRole('button', { name: 'Check again' }));

		await waitFor(() => expect(bridge.checkSetup).toHaveBeenCalledTimes(2));
	});

	test('installs the browser, then checks again', async () => {
		let finish: (result: InstallResult) => void = () => {};
		const checkSetup = vi.fn(async () => [git, browser]);
		const { bridge, user } = renderWithApp(<SetupCheck />, {
			bridge: fakeBridge({
				checkSetup,
				installBrowser: vi.fn(() => new Promise<InstallResult>((resolve) => (finish = resolve))),
			}),
		});

		await user.click(await screen.findByRole('button', { name: 'Install' }));

		expect(bridge.installBrowser).toHaveBeenCalledTimes(1);
		expect(screen.getByText('Downloading Chromium (about 150 MB)…')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Install' })).toBeDisabled();

		checkSetup.mockResolvedValue([git, { ...browser, ok: true, detail: 'Ready' }]);
		finish({ ok: true });

		expect(await screen.findByText('This Mac has everything the app needs.')).toBeInTheDocument();
		expect(checkSetup).toHaveBeenCalledTimes(2);
	});

	test('shows why the browser download failed and lets the designer retry', async () => {
		const { user } = renderWithApp(<SetupCheck />, {
			bridge: fakeBridge({
				checkSetup: vi.fn(async () => [browser]),
				installBrowser: vi.fn(async () => ({ ok: false, message: 'No network.' })),
			}),
		});

		await user.click(await screen.findByRole('button', { name: 'Install' }));

		expect(await screen.findByText('No network.')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Install' })).toBeEnabled();
	});

	test('an optional item is a hint, not a missing thing', async () => {
		const figma: SetupItem = {
			id: 'figma',
			name: 'Figma connected to Claude',
			ok: false,
			optional: true,
			detail: "Not in Claude Code's list",
			fix: 'Connect Figma to Claude: claude.ai, Settings, Connectors',
		};

		renderWithApp(<SetupCheck />, {
			bridge: fakeBridge({ checkSetup: vi.fn(async () => [git]), checkFigma: vi.fn(async () => figma) }),
		});

		expect(await screen.findByText('This Mac has everything the app needs.')).toBeInTheDocument();
		expect(screen.getByText('1/1')).toBeInTheDocument();

		const row = (await screen.findByText('Figma connected to Claude')).closest('li') as HTMLElement;

		expect(within(row).getByText('Connect Figma to Claude: claude.ai, Settings, Connectors')).toBeInTheDocument();
		expect(within(row).getAllByText('Optional').length).toBeGreaterThan(0);
		expect(within(row).queryByText('Missing')).not.toBeInTheDocument();
		expect(row).not.toHaveClass('bg-bad-bg/30');
	});

	test('the setup lead does not wait for the Figma hint', async () => {
		renderWithApp(<SetupCheck />, {
			bridge: fakeBridge({
				checkSetup: vi.fn(async () => [git]),
				checkFigma: vi.fn(() => new Promise<SetupItem>(() => {})),
			}),
		});

		expect(await screen.findByText('This Mac has everything the app needs.')).toBeInTheDocument();
		expect(screen.getByText('Git')).toBeInTheDocument();
		expect(screen.queryByText('Figma connected to Claude')).not.toBeInTheDocument();
	});

	test('Check again stays enabled while the Figma hint is still running', async () => {
		renderWithApp(<SetupCheck />, {
			bridge: fakeBridge({
				checkSetup: vi.fn(async () => [git]),
				checkFigma: vi.fn(() => new Promise<SetupItem>(() => {})),
			}),
		});

		await screen.findByText('This Mac has everything the app needs.');
		expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled();
	});

	test('a connected Figma shows as ready, after the required rows', async () => {
		renderWithApp(<SetupCheck />, { bridge: fakeBridge({ checkSetup: vi.fn(async () => [git]) }) });

		const rows = await screen.findAllByRole('listitem');

		await waitFor(() => expect(screen.getByText('claude.ai Figma')).toBeInTheDocument());
		expect(within(screen.getAllByRole('listitem')[1]).getByText('Ready')).toBeInTheDocument();
		expect(rows[0]).toHaveTextContent('Git');
	});

	test('Check again runs the Figma hint once more too', async () => {
		const { bridge, user } = renderWithApp(<SetupCheck />, {
			bridge: fakeBridge({ checkSetup: vi.fn(async () => [git]) }),
		});

		await screen.findByText('claude.ai Figma');
		await user.click(screen.getByRole('button', { name: 'Check again' }));

		await waitFor(() => expect(bridge.checkFigma).toHaveBeenCalledTimes(2));
	});
});
