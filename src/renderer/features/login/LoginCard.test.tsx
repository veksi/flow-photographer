import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi, type Mock } from 'vitest';
import type { SessionStatus } from '../../../shared/types.ts';
import { keys, useProjects } from '../../lib/queries.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { LoginCard } from './LoginCard.tsx';

const project = projectFixture({ id: 'alpha' });

function Projects() {
	useProjects();

	return null;
}

function bridgeWith(status: SessionStatus) {
	return fakeBridge({ checkSession: vi.fn(async () => status) });
}

afterEach(() => {
	vi.useRealTimers();
});

describe('LoginCard', () => {
	test('says it is checking while the saved login is checked', () => {
		renderWithApp(<LoginCard project={project} />, {
			bridge: fakeBridge({ checkSession: vi.fn(() => new Promise<SessionStatus>(() => {})) }),
		});

		expect(screen.getByRole('heading', { level: 2, name: 'Test environment' })).toBeInTheDocument();
		expect(screen.getByText('https://alpha.example.com')).toBeInTheDocument();
		expect(screen.getByText('Checking the saved login…')).toBeInTheDocument();
		expect(screen.getByText('Checking…')).toBeInTheDocument();
		expect(screen.queryByRole('button')).not.toBeInTheDocument();
	});

	test('keeps the title and the status pill on one row', () => {
		renderWithApp(<LoginCard project={project} />, {
			bridge: fakeBridge({ checkSession: vi.fn(() => new Promise<SessionStatus>(() => {})) }),
		});

		const row = screen.getByRole('heading', { level: 2, name: 'Test environment' }).parentElement?.parentElement;

		expect(row).toContainElement(screen.getByText('Checking…'));
		expect(row).not.toHaveClass('flex-wrap');
	});

	test('waits for the designer while a login window is open', async () => {
		const { bridge, user } = renderWithApp(<LoginCard project={project} />);

		await screen.findAllByText('Not logged in');
		await act(async () => bridge.emitLogin({ projectId: 'alpha', state: 'waiting' }));

		expect(await screen.findByText('Waiting for you to log in in the browser window')).toBeInTheDocument();
		expect(screen.getByText('The window closes by itself once you reach the app.')).toBeInTheDocument();
		expect(screen.getByText('Waiting')).toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: "I'm logged in" }));
		expect(bridge.confirmLogin).toHaveBeenCalledTimes(1);

		await user.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(bridge.cancelLogin).toHaveBeenCalledTimes(1);
	});

	test('waits the same way while the main process says busy', async () => {
		renderWithApp(<LoginCard project={project} />, { bridge: bridgeWith({ state: 'busy' }) });

		expect(await screen.findByText('Waiting for you to log in in the browser window')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: "I'm logged in" })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
	});

	test('shows when the saved login was made', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-27T12:00:00.000Z'));

		renderWithApp(<LoginCard project={project} />, {
			bridge: bridgeWith({ state: 'logged-in', savedAt: '2026-11-27T11:55:00.000Z' }),
		});

		expect(await screen.findByText('Logged in · saved 5 min ago')).toBeInTheDocument();
		expect(screen.getByText('Logged in')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Check again' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument();
	});

	test('falls back to the time saved on the project', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-27T12:00:00.000Z'));

		renderWithApp(
			<LoginCard
				project={projectFixture({
					session: { savedAt: '2026-11-27T09:00:00.000Z', origin: 'https://alpha.example.com' },
				})}
			/>,
			{ bridge: bridgeWith({ state: 'logged-in' }) }
		);

		expect(await screen.findByText('Logged in · saved 3 h ago')).toBeInTheDocument();
	});

	test('says only "Logged in" when no time is known', async () => {
		renderWithApp(<LoginCard project={project} />, { bridge: bridgeWith({ state: 'logged-in' }) });

		// The pill and the line both say it.
		expect(await screen.findAllByText('Logged in')).toHaveLength(2);
	});

	test('offers to log in again when the session expired', async () => {
		const { bridge, user } = renderWithApp(<LoginCard project={project} />, {
			bridge: bridgeWith({ state: 'expired' }),
		});

		expect(await screen.findByText('Session expired')).toBeInTheDocument();
		expect(screen.getByText('Expired')).toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Log in again' }));
		expect(bridge.startLogin).toHaveBeenCalledWith('alpha');
	});

	test('shows why the address is unreachable', async () => {
		renderWithApp(<LoginCard project={project} />, {
			bridge: bridgeWith({ state: 'unreachable', message: 'Connection refused.' }),
		});

		expect(await screen.findByText("Can't reach the address")).toBeInTheDocument();
		expect(screen.getByText('Connection refused.')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Check again' })).toBeInTheDocument();
	});

	test('offers a new login after a timeout', async () => {
		const { bridge } = renderWithApp(<LoginCard project={project} />);

		await screen.findAllByText('Not logged in');
		await act(async () => bridge.emitLogin({ projectId: 'alpha', state: 'timed-out' }));

		expect(await screen.findByText('Login timed out')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
	});

	test('shows the error and both ways forward', async () => {
		renderWithApp(<LoginCard project={project} />, {
			bridge: bridgeWith({ state: 'error', message: 'Browser crashed.' }),
		});

		expect(await screen.findByText('Browser crashed.')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Check again' })).toBeInTheDocument();
	});

	test('shows a general message when an error has none', async () => {
		renderWithApp(<LoginCard project={project} />, { bridge: bridgeWith({ state: 'error' }) });

		expect(await screen.findByText('Something went wrong.')).toBeInTheDocument();
	});

	test('says not logged in, with the detail when there is one', async () => {
		renderWithApp(<LoginCard project={project} />, {
			bridge: bridgeWith({ state: 'none', message: 'The login was cleared.' }),
		});

		expect(await screen.findAllByText('Not logged in')).toHaveLength(2);
		expect(screen.getByText('The login was cleared.')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
	});

	test.each<[SessionStatus, string, string]>([
		[{ state: 'logged-in' }, 'text-ok-fg', 'Logged in'],
		[{ state: 'expired' }, 'text-bad-fg', 'Expired'],
		[{ state: 'none' }, 'text-neutral-fg', 'Not logged in'],
		[{ state: 'busy' }, 'text-info-fg', 'Waiting'],
		[{ state: 'unreachable' }, 'text-bad-fg', 'Unreachable'],
		[{ state: 'error' }, 'text-bad-fg', 'Error'],
	])('shows a %j login as a pill', async (status, tone, label) => {
		renderWithApp(<LoginCard project={project} />, { bridge: bridgeWith(status) });

		const pill = (await screen.findAllByText(label)).find((element) => element.classList.contains(tone));

		expect(pill).toBeDefined();
		expect(within(screen.getByRole('region', { name: 'Test environment' })).getAllByText(label)).toContain(pill);
	});

	test('shows why the login could not start', async () => {
		const { user } = renderWithApp(<LoginCard project={project} />, {
			bridge: fakeBridge({
				startLogin: vi.fn(async () => {
					throw new Error("Error invoking remote method 'login:start': Error: Boom");
				}),
			}),
		});

		await user.click(await screen.findByRole('button', { name: 'Log in' }));

		expect(await screen.findByText("Couldn't start the login: Boom")).toBeInTheDocument();
	});

	test('Check again checks the saved login once more', async () => {
		const { bridge, user } = renderWithApp(<LoginCard project={project} />, {
			bridge: bridgeWith({ state: 'logged-in' }),
		});

		await user.click(await screen.findByRole('button', { name: 'Check again' }));

		expect(await screen.findAllByText('Logged in')).toHaveLength(2);
		expect(bridge.checkSession).toHaveBeenCalledTimes(2);
	});

	test('a Log out refused while screenshots are being taken says why and stays logged in', async () => {
		const bridge = bridgeWith({ state: 'logged-in' });
		const message = 'Screenshots are being taken with this login. Wait for them or cancel them, then log out.';

		(bridge.logout as Mock).mockRejectedValue(
			new Error(`Error invoking remote method 'login:logout': Error: ${message}`)
		);

		const { user } = renderWithApp(<LoginCard project={project} />, { bridge });

		await user.click(await screen.findByRole('button', { name: 'Log out' }));

		expect(await screen.findByText(message)).toBeInTheDocument();
		expect(screen.getAllByText('Logged in')).toHaveLength(2);
	});

	test('Log out logs out, then shows not logged in and reloads the projects', async () => {
		const { bridge, client, user } = renderWithApp(
			<>
				<Projects />
				<LoginCard project={project} />
			</>,
			{ bridge: bridgeWith({ state: 'logged-in' }) }
		);

		await user.click(await screen.findByRole('button', { name: 'Log out' }));

		expect(bridge.logout).toHaveBeenCalledWith('alpha');
		expect(await screen.findAllByText('Not logged in')).toHaveLength(2);
		expect(client.getQueryData(keys.session('alpha'))).toEqual({ state: 'none' });
		await waitFor(() => expect(bridge.listProjects).toHaveBeenCalledTimes(2));
	});
});
