import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { SetupItem } from '../../shared/types.ts';
import { fakeBridge, projectFixture } from '../test/fakeBridge.ts';
import { renderWithApp } from '../test/render.tsx';
import type { View } from './navigation.ts';
import { Sidebar } from './Sidebar.tsx';

const alpha = projectFixture({ id: 'alpha', name: 'Alpha', appRepo: '/Users/me/work/alpha-app' });
const beta = projectFixture({ id: 'beta', name: 'Beta' });
const setupItems: SetupItem[] = [
	{ id: 'git', name: 'Git', ok: true, detail: 'git 2.50' },
	{ id: 'node', name: 'Node', ok: true, detail: 'v24' },
	{ id: 'claude', name: 'Claude', ok: false, detail: 'Not found' },
];

function renderSidebar(view: View = { kind: 'project', id: 'alpha' }, projects = [alpha, beta]) {
	const handlers = {
		onOpenProject: vi.fn(),
		onAddProject: vi.fn(),
		onImport: vi.fn(),
		onOpenSetup: vi.fn(),
		onOpenUsage: vi.fn(),
		onOpenSettings: vi.fn(),
	};
	const bridge = fakeBridge({ checkSetup: vi.fn(async () => setupItems) });

	return { ...renderWithApp(<Sidebar projects={projects} view={view} {...handlers} />, { bridge }), ...handlers };
}

describe('Sidebar', () => {
	beforeEach(() => {
		localStorage.clear();
		delete document.documentElement.dataset.theme;
	});

	test('Import project opens the import, under Add project', async () => {
		const { user, onImport } = renderSidebar();
		const buttons = screen.getAllByRole('button').map((button) => button.textContent);

		expect(buttons.indexOf('Import project')).toBe(buttons.indexOf('Add project') + 1);
		await user.click(screen.getByRole('button', { name: 'Import project' }));
		expect(onImport).toHaveBeenCalledOnce();
	});

	test('lists the projects with their app repo folder or "No app repo"', () => {
		renderSidebar();

		expect(screen.getByText('alpha-app')).toBeInTheDocument();
		expect(screen.getByText('No app repo')).toBeInTheDocument();
	});

	test('puts the detected stack before the app repo folder in the description', () => {
		const angular = projectFixture({ id: 'alpha', name: 'Alpha', appRepo: '/tmp/alpha-app', stacks: ['angular'] });
		const unchecked = projectFixture({ id: 'beta', name: 'Beta', appRepo: '/tmp/alpha-app', stacks: null });

		renderSidebar({ kind: 'project', id: 'alpha' }, [angular, unchecked]);

		expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAccessibleDescription('Angular · alpha-app');
		expect(screen.getByRole('button', { name: 'Beta' })).toHaveAccessibleDescription('alpha-app');
	});

	test('marks the current project', () => {
		renderSidebar();

		expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('aria-current', 'page');
		expect(screen.getByRole('button', { name: 'Beta' })).not.toHaveAttribute('aria-current');
	});

	test('opens a project, Add project and Setup', async () => {
		const { user, onOpenProject, onAddProject, onOpenSetup } = renderSidebar();

		await user.click(screen.getByRole('button', { name: 'Beta' }));
		await user.click(screen.getByRole('button', { name: 'Add project' }));
		await user.click(screen.getByRole('button', { name: 'Setup' }));

		expect(onOpenProject).toHaveBeenCalledWith('beta');
		expect(onAddProject).toHaveBeenCalledTimes(1);
		expect(onOpenSetup).toHaveBeenCalledTimes(1);
	});

	test('filters the projects by name, ignoring case', async () => {
		const { user } = renderSidebar();

		await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'BET');

		expect(screen.getByRole('button', { name: 'Beta' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Alpha' })).not.toBeInTheDocument();
	});

	test('says so when no project matches, and when there are none at all', async () => {
		const { user, unmount } = renderSidebar();

		await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'zzz');

		expect(screen.getByText('No projects match.')).toBeInTheDocument();
		expect(screen.queryByText('No projects yet.')).not.toBeInTheDocument();

		unmount();
		renderSidebar({ kind: 'setup' }, []);

		expect(screen.getByText('No projects yet.')).toBeInTheDocument();
		expect(screen.queryByText('No projects match.')).not.toBeInTheDocument();
	});

	test('shows how many setup checks pass', async () => {
		renderSidebar();

		expect(await screen.findByText('2 of 3 ready')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Setup' })).toHaveAccessibleDescription('2 of 3 ready');
	});

	test('shows the version and update line in the header', async () => {
		renderSidebar();

		const line = (await screen.findByText('Up to date')).parentElement;

		expect(line).toHaveTextContent('v0.1.0 · Up to date');
		expect(screen.getByText('Flow Photographer')).toBeInTheDocument();
	});

	test('the theme switch sets data-theme and offers Dark, Light and System', async () => {
		const { user } = renderSidebar();
		const group = screen.getByRole('radiogroup', { name: 'Theme' });

		expect(
			within(group)
				.getAllByRole('radio')
				.map((radio) => radio.textContent)
		).toEqual(['Dark', 'Light', 'System']);

		await user.click(within(group).getByRole('radio', { name: 'Dark' }));
		expect(document.documentElement.dataset.theme).toBe('dark');

		await user.click(within(group).getByRole('radio', { name: 'Light' }));
		expect(document.documentElement.dataset.theme).toBe('light');
		expect(within(group).getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true');
	});
});

test('Usage and Settings open their pages', async () => {
	const { user, onOpenUsage, onOpenSettings } = renderSidebar({ kind: 'usage' });
	const usage = screen.getByRole('button', { name: 'Usage' });
	const settings = screen.getByRole('button', { name: 'Settings' });
	const setup = screen.getByRole('button', { name: 'Setup' });
	const before = (one: HTMLElement, other: HTMLElement) =>
		Boolean(one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING);

	expect(before(usage, settings)).toBe(true);
	expect(before(settings, setup)).toBe(true);
	expect(usage).toHaveAttribute('aria-current', 'page');
	expect(settings).not.toHaveAttribute('aria-current');
	expect(setup).not.toHaveAttribute('aria-current');
	expect(screen.getByRole('button', { name: 'Alpha' })).not.toHaveAttribute('aria-current');

	await user.click(usage);
	await user.click(settings);

	expect(onOpenUsage).toHaveBeenCalledOnce();
	expect(onOpenSettings).toHaveBeenCalledOnce();
});

test('a project whose run waits says Waiting for you, and Paused by you for a pause', async () => {
	const { bridge } = renderSidebar();
	const wait = {
		kind: 'asked' as const,
		flowId: 'offers',
		flowName: 'Offers',
		screenName: null,
		reason: 'Enter the code.',
		lastNote: null,
		deadline: null,
		inexact: false,
		error: null,
	};

	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'waiting', wait }));

	await waitFor(() =>
		expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAccessibleDescription('Waiting for you')
	);
	expect(screen.getByRole('button', { name: 'Beta' })).toHaveAccessibleDescription('No app repo');

	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'paused', wait: { ...wait, kind: 'paused' } }));

	await waitFor(() =>
		expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAccessibleDescription('Paused by you')
	);

	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'running' }));

	await waitFor(() => expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAccessibleDescription('alpha-app'));
});
