import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { SetupItem } from '../../shared/types.ts';
import { keys } from '../lib/queries.ts';
import { fakeBridge, projectFixture, type FakeBridge } from '../test/fakeBridge.ts';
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

	test('the sidebar does not check every project session', async () => {
		const { bridge } = renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		await screen.findByRole('heading', { level: 1, name: 'Alpha' });

		expect(bridge.checkSession).not.toHaveBeenCalled();
	});

	test('shows the projects notice', async () => {
		renderWithApp(<App />, { bridge: bridgeWith([ok], [alpha], 'Could not read one project.') });

		expect(await screen.findByRole('status')).toHaveTextContent('Could not read one project.');
	});

	test('shows the version and commit in the top bar', async () => {
		renderWithApp(<App />, { bridge: bridgeWith([ok]) });

		expect(await screen.findByText('v0.1.0 · abc1234')).toBeInTheDocument();
		expect(screen.getByText('Flow Photographer')).toBeInTheDocument();
	});
});
