import { act, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Flow, FlowList, Project } from '../../../shared/types.ts';
import { keys } from '../../lib/queries.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { FlowsCard } from './FlowsCard.tsx';

const flowFixture = (id: string, overrides: Partial<Flow> = {}): Flow => ({
	id,
	name: `Flow ${id}`,
	start: `/${id}`,
	access: 'logged-out',
	accessFrom: 'scan',
	origin: 'scan',
	edited: false,
	missing: false,
	screens: [{ id: `${id}-home`, name: 'Home', kind: 'page', origin: 'scan', edited: false, missing: false }],
	...overrides,
});

const listOf = (...flows: Flow[]): FlowList => ({ scannedAt: '2026-11-01T10:00:00.000Z', dismissed: [], flows });
/** The expanded part of one flow. */
const inFlow = (name: string) => within(screen.getByText(name).closest('details') as HTMLElement);
const withRepo = projectFixture({ appRepo: '/tmp/alpha-app' });

/** The card with its expanded flows held the way `App` holds them. */
function Harness({
	project,
	onEditFlow = () => {},
}: {
	project: Project;
	onEditFlow?: (flowId: string | null) => void;
}) {
	const [open, setOpen] = useState<Set<string>>(() => new Set());

	return (
		<FlowsCard
			project={project}
			openFlows={open}
			onToggle={(flowId, isOpen) =>
				setOpen((current) => {
					const next = new Set(current);

					if (isOpen) next.add(flowId);
					else next.delete(flowId);

					return next;
				})
			}
			onEditFlow={onEditFlow}
		/>
	);
}

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('FlowsCard', () => {
	test('shows the scan message with a Cancel button while scanning, and disables the scan button', async () => {
		const { bridge, user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
		});

		await screen.findByText('Flow a');
		await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'scanning', message: 'Reading the routes…' }));

		expect(await screen.findByText('Reading the routes…')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Scan again' })).toBeDisabled();

		await user.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(bridge.cancelScan).toHaveBeenCalledTimes(1);
	});

	test('keeps a running scan for the whole session, even after the project was left for a while', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });

		function Switcher() {
			const [shown, setShown] = useState(true);

			return (
				<>
					<button onClick={() => setShown((now) => !now)}>Toggle</button>
					{shown && <Harness project={withRepo} />}
				</>
			);
		}

		const { bridge, user } = renderWithApp(<Switcher />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
		});

		await screen.findByText('Flow a');
		await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'scanning', message: 'Reading the routes…' }));
		await user.click(screen.getByRole('button', { name: 'Toggle' }));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
		});
		await user.click(screen.getByRole('button', { name: 'Toggle' }));

		expect(await screen.findByText('Reading the routes…')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
		vi.useRealTimers();
	});

	test('starts a scan with a first message, and says so when it cannot start', async () => {
		const { bridge, client, user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				startScan: vi.fn(async () => {
					throw new Error("Error invoking remote method 'scan:start': Error: Claude is not installed.");
				}),
			}),
		});

		await user.click(await screen.findByRole('button', { name: 'Scan project' }));

		expect(bridge.startScan).toHaveBeenCalledWith('alpha');
		expect(await screen.findByText("Couldn't start the scan: Claude is not installed.")).toBeInTheDocument();
		expect(client.getQueryData(keys.scan('alpha'))).toMatchObject({ state: 'failed' });
	});

	test('says "Starting the scan…" right after the button is pressed', async () => {
		let resolve = () => {};
		const { user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ startScan: vi.fn(() => new Promise<void>((done) => (resolve = done))) }),
		});

		await user.click(await screen.findByRole('button', { name: 'Scan project' }));

		expect(screen.getByText('Starting the scan…')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Scan project' })).toBeDisabled();
		await act(async () => resolve());
	});

	test('asks for the app repo and disables the scan button without one', async () => {
		renderWithApp(<Harness project={projectFixture({ appRepo: null })} />);

		expect(await screen.findByText('Add the app repo to the project (Edit) to scan it for flows.')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Scan project' })).toBeDisabled();
	});

	test('says when the last scan was', async () => {
		renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				getFlows: vi.fn(async () => ({ ...listOf(), scannedAt: new Date().toISOString() })),
			}),
		});

		expect(await screen.findByText('Scanned just now.')).toBeInTheDocument();
		expect(screen.getByText(/^No flows yet\./)).toBeInTheDocument();
	});

	test('marks a flow and a screen that the last scan did not find', async () => {
		const missing = flowFixture('a', {
			missing: true,
			screens: [{ id: 's', name: 'Gone', kind: 'state', origin: 'scan', edited: false, missing: true }],
		});

		renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(missing)) }),
		});

		await screen.findByText('Flow a');

		expect(screen.getAllByText('Not found in last scan')).toHaveLength(2);
		expect(screen.getByText('1 screen')).toBeInTheDocument();
	});

	test('shows the load failure as the scan status', async () => {
		renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				getFlows: vi.fn(async () => {
					throw new Error('Disk is gone');
				}),
			}),
		});

		expect(await screen.findByText("Couldn't load the flows: Disk is gone")).toBeInTheDocument();
	});

	test('changing a flow’s access saves the whole list with only that flow changed', async () => {
		const first = flowFixture('a');
		const second = flowFixture('b', { access: 'unknown' });
		const saved = listOf(first, { ...second, access: 'logged-in' });
		const { bridge, client, user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				getFlows: vi.fn(async () => listOf(first, second)),
				saveFlows: vi.fn(async () => ({ ok: true as const, list: saved })),
			}),
		});

		await screen.findByText('Flow b');
		await user.click(screen.getByText('Flow b'));
		await user.selectOptions(inFlow('Flow b').getByRole('combobox', { name: /Starts/ }), 'Logged in');

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			{
				id: 'a',
				name: 'Flow a',
				start: '/a',
				access: 'logged-out',
				screens: [{ id: 'a-home', name: 'Home', kind: 'page' }],
			},
			{
				id: 'b',
				name: 'Flow b',
				start: '/b',
				access: 'logged-in',
				screens: [{ id: 'b-home', name: 'Home', kind: 'page' }],
			},
		]);
		await waitFor(() => expect(client.getQueryData(keys.flows('alpha'))).toEqual(saved));
	});

	test('Delete flow asks first and then saves the list without it', async () => {
		const confirm = vi.fn(() => true);
		const { bridge, user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'), flowFixture('b'))) }),
		});

		vi.stubGlobal('confirm', confirm);
		await screen.findByText('Flow a');
		await user.click(screen.getByText('Flow a'));
		await user.click(inFlow('Flow a').getByRole('button', { name: 'Delete flow' }));

		expect(confirm).toHaveBeenCalledWith("Delete Flow a? A scan won't add it back.");
		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			{
				id: 'b',
				name: 'Flow b',
				start: '/b',
				access: 'logged-out',
				screens: [{ id: 'b-home', name: 'Home', kind: 'page' }],
			},
		]);
	});

	test('does not delete when the designer says no', async () => {
		const { bridge, user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
		});

		vi.stubGlobal(
			'confirm',
			vi.fn(() => false)
		);
		await user.click(await screen.findByText('Flow a'));
		await user.click(inFlow('Flow a').getByRole('button', { name: 'Delete flow' }));

		expect(bridge.saveFlows).not.toHaveBeenCalled();
	});

	test('shows the first error of a failed save as the scan status', async () => {
		const { user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				getFlows: vi.fn(async () => listOf(flowFixture('a'))),
				saveFlows: vi.fn(async () => ({ ok: false as const, errors: { '0.name': 'Give the flow a name.' } })),
			}),
		});

		await user.click(await screen.findByText('Flow a'));
		await user.selectOptions(screen.getByRole('combobox', { name: /Starts/ }), 'Not sure');

		expect(await screen.findByText('Give the flow a name.')).toBeInTheDocument();
	});

	test('Add flow and Edit open the editor', async () => {
		const onEditFlow = vi.fn();
		const { user } = renderWithApp(<Harness project={withRepo} onEditFlow={onEditFlow} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
		});

		await user.click(await screen.findByRole('button', { name: 'Add flow' }));
		await user.click(screen.getByText('Flow a'));
		await user.click(screen.getByRole('button', { name: 'Edit' }));

		expect(onEditFlow).toHaveBeenNthCalledWith(1, null);
		expect(onEditFlow).toHaveBeenNthCalledWith(2, 'a');
	});

	test('an expanded flow stays expanded after a finished scan refetches the list', async () => {
		const { bridge, user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'), flowFixture('b'))) }),
		});

		await user.click(await screen.findByText('Flow b'));

		const details = () => screen.getByText('Flow b').closest('details');

		await waitFor(() => expect(details()).toHaveAttribute('open'));
		await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'done', message: 'Found 2 flows.' }));
		await waitFor(() => expect(bridge.getFlows).toHaveBeenCalledTimes(2));

		expect(screen.getByText('Found 2 flows.')).toBeInTheDocument();
		expect(details()).toHaveAttribute('open');
		expect(within(screen.getByText('Flow a').closest('details') as HTMLElement).getByText('Home')).not.toBeVisible();
	});
});
