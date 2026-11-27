import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { FlowList, SetupItem } from '../../shared/types.ts';
import { keys } from '../lib/queries.ts';
import { fakeBridge, projectFixture, type FakeBridge } from '../test/fakeBridge.ts';
import { stubMatchMedia } from '../test/matchMedia.ts';
import { renderWithApp } from '../test/render.tsx';
import { App } from './App.tsx';

const ok: SetupItem = { id: 'git', name: 'Git', ok: true, detail: 'git 2.50' };
const missing: SetupItem = { id: 'node', name: 'Node', ok: false, detail: 'Not found', fix: 'Install Node.' };
const alpha = projectFixture({ id: 'alpha', name: 'Alpha' });
const beta = projectFixture({ id: 'beta', name: 'Beta' });

function bridgeWith(items: SetupItem[], projects = [alpha, beta], notice: string | null = null): FakeBridge {
	return fakeBridge({
		checkSetup: vi.fn(async () => items),
		listProjects: vi.fn(async () => ({ projects, notice })),
	});
}

const dotOf = (button: HTMLElement) => button.querySelector('[data-tone]');

describe('App', () => {
	beforeEach(() => {
		stubMatchMedia();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	test('opens the newest project when setup is all ok', async () => {
		renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		expect(await screen.findByRole('heading', { level: 1, name: 'Alpha' })).toBeInTheDocument();
	});

	test('stays on setup when something is missing', async () => {
		renderWithApp(<App />, { bridge: bridgeWith([ok, missing]) });

		expect(await screen.findByText('One thing is missing. Fix it, then press Check again.')).toBeInTheDocument();
		expect(screen.getByRole('heading', { level: 1, name: 'Setup check' })).toBeInTheDocument();
		expect(screen.queryByRole('heading', { level: 1, name: 'Alpha' })).not.toBeInTheDocument();
	});

	test('stays on setup when there are no projects', async () => {
		renderWithApp(<App />, { bridge: bridgeWith([ok], []) });

		expect(await screen.findByText('This Mac has everything the app needs.')).toBeInTheDocument();
		expect(screen.getByText('No projects yet.')).toBeInTheDocument();
		expect(screen.getByRole('heading', { level: 1, name: 'Setup check' })).toBeInTheDocument();
	});

	test('does not jump to a project when the designer opens setup later', async () => {
		const { user } = renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		await user.click(screen.getByRole('button', { name: 'Setup' }));

		expect(await screen.findByRole('heading', { level: 1, name: 'Setup check' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Setup' })).toHaveAttribute('aria-current', 'page');
	});

	test('checks the Mac again each time Setup is opened', async () => {
		const { bridge, user } = renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		expect(bridge.checkSetup).toHaveBeenCalledTimes(1);

		await user.click(screen.getByRole('button', { name: 'Setup' }));

		await waitFor(() => expect(bridge.checkSetup).toHaveBeenCalledTimes(2));
	});

	test('opens another project from the sidebar', async () => {
		const { user } = renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		await user.click(screen.getByRole('button', { name: 'Beta' }));

		expect(screen.getByRole('heading', { level: 1, name: 'Beta' })).toBeInTheDocument();
	});

	test('Add project opens the project form', async () => {
		const { user } = renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		await user.click(screen.getByRole('button', { name: 'Add project' }));

		expect(screen.queryByRole('heading', { level: 1, name: 'Alpha' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Setup' })).not.toHaveAttribute('aria-current');
	});

	test("an event for another project doesn't change the view", async () => {
		const { bridge } = renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		await act(async () => bridge.emitScan({ projectId: 'beta', state: 'done' }));

		expect(screen.getByRole('heading', { level: 1, name: 'Alpha' })).toBeInTheDocument();
	});

	test('marks the current project and shows the status dots', async () => {
		const { client } = renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		act(() => {
			client.setQueryData(keys.session('alpha'), { state: 'logged-in' });
			client.setQueryData(keys.session('beta'), { state: 'expired' });
		});

		const alphaButton = screen.getByRole('button', { name: 'Alpha' });
		const betaButton = screen.getByRole('button', { name: 'Beta' });

		expect(alphaButton).toHaveAttribute('aria-current', 'page');
		expect(betaButton).not.toHaveAttribute('aria-current');
		await waitFor(() => expect(dotOf(alphaButton)).toHaveAttribute('data-tone', 'ok'));
		expect(dotOf(betaButton)).toHaveAttribute('data-tone', 'bad');
	});

	test('checks the open project only, not every project in the sidebar', async () => {
		const { bridge } = renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });

		expect(bridge.checkSession).toHaveBeenCalledTimes(1);
		expect(bridge.checkSession).toHaveBeenCalledWith('alpha');
	});

	test('Edit opens the form, and Cancel goes back to the project', async () => {
		const { user } = renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		await user.click(screen.getByRole('button', { name: 'Edit' }));

		expect(screen.getByRole('heading', { level: 1, name: 'Edit Alpha' })).toBeInTheDocument();
		expect(screen.getByLabelText('Name')).toHaveValue('Alpha');

		await user.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(screen.getByRole('heading', { level: 1, name: 'Alpha' })).toBeInTheDocument();
	});

	test('Cancel on a new project goes to setup', async () => {
		const { user } = renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		await user.click(screen.getByRole('button', { name: 'Add project' }));
		expect(screen.getByRole('heading', { level: 1, name: 'Add project' })).toBeInTheDocument();
		await user.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(await screen.findByRole('heading', { level: 1, name: 'Setup check' })).toBeInTheDocument();
	});

	test('saving opens the project and checks its login again', async () => {
		const bridge = bridgeWith([ok]);
		const { user } = renderWithApp(<App />, { bridge });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		await user.click(screen.getByRole('button', { name: 'Edit' }));
		await user.click(screen.getByRole('button', { name: 'Save' }));

		expect(await screen.findByRole('heading', { level: 1, name: 'Alpha' })).toBeInTheDocument();
		await waitFor(() => expect(bridge.checkSession).toHaveBeenCalledTimes(2));
	});

	test('deleting a project checks Setup, then opens the newest project left', async () => {
		vi.spyOn(window, 'confirm').mockReturnValue(true);

		const bridge = bridgeWith([ok]);
		const { user } = renderWithApp(<App />, { bridge });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		vi.mocked(bridge.listProjects).mockResolvedValue({ projects: [beta], notice: null });
		await user.click(screen.getByRole('button', { name: 'Edit' }));
		await user.click(screen.getByRole('button', { name: 'Delete project' }));

		expect(await screen.findByRole('heading', { level: 1, name: 'Beta' })).toBeInTheDocument();
		expect(bridge.deleteProject).toHaveBeenCalledWith('alpha');
		expect(bridge.checkSetup).toHaveBeenCalledTimes(2);
	});

	test('deleting the last project stays on setup', async () => {
		vi.spyOn(window, 'confirm').mockReturnValue(true);

		const bridge = bridgeWith([ok], [alpha]);
		const { user } = renderWithApp(<App />, { bridge });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		vi.mocked(bridge.listProjects).mockResolvedValue({ projects: [], notice: null });
		await user.click(screen.getByRole('button', { name: 'Edit' }));
		await user.click(screen.getByRole('button', { name: 'Delete project' }));

		expect(await screen.findByRole('heading', { level: 1, name: 'Setup check' })).toBeInTheDocument();
		expect(await screen.findByText('No projects yet.')).toBeInTheDocument();
	});

	test("an event for a project that was just deleted shows nothing and doesn't change the view", async () => {
		vi.spyOn(window, 'confirm').mockReturnValue(true);

		const bridge = bridgeWith([ok]);
		const { user } = renderWithApp(<App />, { bridge });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		vi.mocked(bridge.listProjects).mockResolvedValue({ projects: [beta], notice: null });
		await user.click(screen.getByRole('button', { name: 'Edit' }));
		await user.click(screen.getByRole('button', { name: 'Delete project' }));
		await screen.findByRole('heading', { level: 1, name: 'Beta' });

		await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'scanning', message: 'Still going…' }));
		await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'done' }));
		await act(async () => bridge.emitLogin({ projectId: 'alpha', state: 'waiting' }));

		expect(screen.getByRole('heading', { level: 1, name: 'Beta' })).toBeInTheDocument();
		expect(screen.queryByText('Still going…')).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Alpha' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Beta' })).toHaveAttribute('aria-current', 'page');
	});

	test('the form of a project that disappears falls back to setup instead of becoming Add project', async () => {
		const bridge = bridgeWith([ok]);
		const { client, user } = renderWithApp(<App />, { bridge });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		await user.click(screen.getByRole('button', { name: 'Edit' }));
		expect(screen.getByRole('heading', { level: 1, name: 'Edit Alpha' })).toBeInTheDocument();

		vi.mocked(bridge.listProjects).mockResolvedValue({ projects: [beta], notice: null });
		await act(async () => {
			await client.invalidateQueries({ queryKey: keys.projects });
		});

		expect(await screen.findByRole('heading', { level: 1, name: 'Setup check' })).toBeInTheDocument();
		expect(screen.queryByRole('heading', { level: 1, name: 'Add project' })).not.toBeInTheDocument();
	});

	test('shows the projects notice', async () => {
		renderWithApp(<App />, { bridge: bridgeWith([ok], [alpha], 'Could not read one project.') });

		expect(await screen.findByRole('status')).toHaveTextContent('Could not read one project.');
	});

	test('shows the version and update line in the sidebar', async () => {
		renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		expect((await screen.findByText('Up to date')).parentElement).toHaveTextContent('v0.1.0 · Up to date');
		expect(screen.getByText('Flow Photographer')).toBeInTheDocument();
	});

	test('searching the sidebar keeps the open project on screen', async () => {
		const { user } = renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });
		await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'zzz');

		expect(screen.getByText('No projects match.')).toBeInTheDocument();
		expect(screen.getByRole('heading', { level: 1, name: 'Alpha' })).toBeInTheDocument();

		await user.clear(screen.getByRole('searchbox', { name: 'Search projects' }));

		expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('aria-current', 'page');
	});

	describe('flows', () => {
		const flowList: FlowList = {
			scannedAt: null,
			dismissed: [],
			flows: [
				{
					id: 'cart',
					name: 'Cart',
					start: '/cart',
					access: 'logged-out',
					accessFrom: 'scan',
					origin: 'scan',
					edited: false,
					missing: false,
					screens: [],
				},
			],
		};
		const flowBridge = () =>
			fakeBridge({
				checkSetup: vi.fn(async () => [ok]),
				listProjects: vi.fn(async () => ({ projects: [alpha], notice: null })),
				getFlows: vi.fn(async () => flowList),
			});

		test('the flow editor keeps what is typed when a scan event refetches the flows', async () => {
			const bridge = flowBridge();
			const { user } = renderWithApp(<App />, { bridge });

			await user.click(await screen.findByRole('button', { name: 'Add flow' }));
			await user.type(screen.getByLabelText('Name'), 'Checkout');
			await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'done' }));
			await waitFor(() => expect(bridge.getFlows).toHaveBeenCalledTimes(2));

			expect(screen.getByRole('heading', { level: 1, name: 'Add a flow to Alpha' })).toBeInTheDocument();
			expect(screen.getByLabelText('Name')).toHaveValue('Checkout');
		});

		test('an expanded flow is still expanded after the editor is cancelled', async () => {
			const { user } = renderWithApp(<App />, { bridge: flowBridge() });

			await user.click(await screen.findByText('Cart'));
			await user.click(
				within(screen.getByText('Cart').closest('details') as HTMLElement).getByRole('button', { name: 'Edit' })
			);

			expect(await screen.findByRole('heading', { level: 1, name: 'Edit Cart' })).toBeInTheDocument();

			await user.click(screen.getByRole('button', { name: 'Cancel' }));

			expect(await screen.findByText('Cart')).toBeInTheDocument();
			await waitFor(() => expect(screen.getByText('Cart').closest('details')).toHaveAttribute('open'));
		});
	});
});
