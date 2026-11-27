import { act, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Flow, FlowList, Project } from '../../../shared/types.ts';
import { keys } from '../../lib/queries.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { FlowsCard } from './FlowsCard.tsx';
import { ScanButton } from './ScanButton.tsx';

const flowFixture = (id: string, overrides: Partial<Flow> = {}): Flow => ({
	id,
	name: `Flow ${id}`,
	start: `/${id}`,
	access: 'logged-out',
	accessFrom: 'scan',
	origin: 'scan',
	edited: false,
	missing: false,
	state: 'active',
	hiddenAt: null,
	addedAt: null,
	screens: [
		{ id: `${id}-home`, name: 'Home', kind: 'page', origin: 'scan', edited: false, missing: false, deleted: false },
	],
	...overrides,
});

const listOf = (...flows: Flow[]): FlowList => ({ scannedAt: '2026-11-01T10:00:00.000Z', dismissed: [], flows });
const withRepo = projectFixture({ appRepo: '/tmp/alpha-app' });
/** The row of one flow. */
const rowOf = (name: string) => within(screen.getByText(name).closest('[role="row"]') as HTMLElement);

/** The flows panel with the scan button, which the project page keeps in its header. */
function Harness({
	project,
	onEditFlow = () => {},
}: {
	project: Project;
	onEditFlow?: (flowId: string | null) => void;
}) {
	return (
		<>
			<ScanButton project={project} />
			<FlowsCard project={project} onEditFlow={onEditFlow} />
		</>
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
		expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();

		await user.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(bridge.cancelScan).toHaveBeenCalledTimes(1);
	});

	test('treats the stack check as a running scan: shows its message with Cancel and disables the button', async () => {
		const { bridge } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
		});

		await screen.findByText('Flow a');
		await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'detecting', message: 'Checking the stack…' }));

		expect(await screen.findByText('Checking the stack…')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();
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

	test('shows the columns, the summary, a row for each flow and the legend', async () => {
		const first = flowFixture('a', {
			screens: [
				{ id: 'p', name: 'Home', kind: 'page', origin: 'scan', edited: false, missing: false, deleted: false },
				{ id: 'q', name: 'Cart', kind: 'page', origin: 'scan', edited: false, missing: false, deleted: false },
				{ id: 's', name: 'Error', kind: 'state', origin: 'scan', edited: false, missing: false, deleted: false },
			],
		});
		const second = flowFixture('b', { access: 'logged-in' });
		const third = flowFixture('c', { access: 'unknown', screens: [] });

		renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(first, second, third)) }),
		});

		await screen.findByText('Flow a');

		for (const name of ['Flow', 'Starts', 'Screens', 'Status']) {
			expect(screen.getByRole('columnheader', { name })).toBeInTheDocument();
		}
		expect(screen.getByText('3 active · 4 screens')).toBeInTheDocument();

		const a = rowOf('Flow a');

		expect(a.getByText('/a')).toBeInTheDocument();
		expect(a.getByText('Logged out')).toBeInTheDocument();
		expect(a.getByText('3 screens')).toBeInTheDocument();
		expect(a.getByText('2 pages · 1 state')).toBeInTheDocument();
		expect(a.getByText('Ready')).toBeInTheDocument();
		expect(rowOf('Flow b').getByText('Logged in')).toBeInTheDocument();
		expect(rowOf('Flow b').getByText('1 screen')).toBeInTheDocument();
		expect(rowOf('Flow c').getByText('Not sure')).toBeInTheDocument();
		expect(rowOf('Flow c').getByText('0 screens')).toBeInTheDocument();
		expect(rowOf('Flow c').queryByText(/pages?\b/)).not.toBeInTheDocument();
		expect(screen.getByText('Pages')).toBeInTheDocument();
		expect(screen.getByText('States (modals, errors, empty lists)')).toBeInTheDocument();
	});

	test('marks a flow that the last scan did not find', async () => {
		renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				getFlows: vi.fn(async () => listOf(flowFixture('a', { missing: true }), flowFixture('b'))),
			}),
		});

		await screen.findByText('Flow a');

		expect(rowOf('Flow a').getByText('Not found in last scan')).toBeInTheDocument();
		expect(rowOf('Flow b').queryByText('Not found in last scan')).not.toBeInTheDocument();
	});

	test('says why the flows could not be loaded, instead of "Loading flows…"', async () => {
		renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				getFlows: vi.fn(async () => {
					throw new Error('Disk is gone');
				}),
			}),
		});

		expect(await screen.findByRole('status')).toHaveTextContent("Couldn't load the flows: Disk is gone");
		expect(screen.queryByText('Loading flows…')).not.toBeInTheDocument();
	});

	test('Delete flow asks first and then saves the whole list with the flow marked deleted', async () => {
		const confirm = vi.fn(() => true);
		const saved = listOf(
			flowFixture('a', { state: 'deleted', hiddenAt: '2026-11-28T10:00:00.000Z' }),
			flowFixture('b')
		);
		const { bridge, client, user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				getFlows: vi.fn(async () => listOf(flowFixture('a'), flowFixture('b'))),
				saveFlows: vi.fn(async () => ({ ok: true as const, list: saved })),
			}),
		});

		vi.stubGlobal('confirm', confirm);
		await screen.findByText('Flow a');
		await user.click(rowOf('Flow a').getByRole('button', { name: 'Delete flow' }));

		expect(confirm).toHaveBeenCalledWith("Delete Flow a? A scan won't add it back.");
		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			{
				id: 'a',
				name: 'Flow a',
				start: '/a',
				access: 'logged-out',
				state: 'deleted',
				screens: [{ id: 'a-home', name: 'Home', kind: 'page', deleted: false }],
			},
			{
				id: 'b',
				name: 'Flow b',
				start: '/b',
				access: 'logged-out',
				state: 'active',
				screens: [{ id: 'b-home', name: 'Home', kind: 'page', deleted: false }],
			},
		]);
		await waitFor(() => expect(client.getQueryData(keys.flows('alpha'))).toEqual(saved));
	});

	test('a deleted or ignored flow is not listed', async () => {
		renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				getFlows: vi.fn(async () =>
					listOf(flowFixture('a'), flowFixture('b', { state: 'ignored' }), flowFixture('c', { state: 'deleted' }))
				),
			}),
		});

		await screen.findByText('Flow a');

		expect(screen.queryByText('Flow b')).not.toBeInTheDocument();
		expect(screen.queryByText('Flow c')).not.toBeInTheDocument();
		expect(screen.getAllByRole('row')).toHaveLength(2);
		expect(screen.getByText('1 active · 1 screen')).toBeInTheDocument();
	});

	test('does not delete when the designer says no', async () => {
		const { bridge, user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
		});

		vi.stubGlobal(
			'confirm',
			vi.fn(() => false)
		);
		await screen.findByText('Flow a');
		await user.click(rowOf('Flow a').getByRole('button', { name: 'Delete flow' }));

		expect(bridge.saveFlows).not.toHaveBeenCalled();
	});

	test('a refused delete says why in the panel, and leaves the scan status alone', async () => {
		const { user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				getFlows: vi.fn(async () => listOf(flowFixture('a'))),
				saveFlows: vi.fn(async () => ({ ok: false as const, errors: { '0.name': 'Give the flow a name.' } })),
			}),
		});

		vi.stubGlobal(
			'confirm',
			vi.fn(() => true)
		);
		await screen.findByText('Flow a');
		await user.click(rowOf('Flow a').getByRole('button', { name: 'Delete flow' }));

		expect(await screen.findByRole('status')).toHaveTextContent('Give the flow a name.');
		expect(screen.getByText(/^Scanned .* ago\.$/)).toBeInTheDocument();
		expect(screen.getByText('Flow a')).toBeInTheDocument();
	});

	test('a delete that fails says the flow could not be deleted, never that a scan failed', async () => {
		const saveFlows = vi
			.fn()
			.mockRejectedValueOnce(new Error('Disk full'))
			.mockResolvedValueOnce({ ok: false as const, errors: {} })
			.mockResolvedValueOnce({ ok: true as const, list: listOf() });
		const { user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))), saveFlows }),
		});

		vi.stubGlobal(
			'confirm',
			vi.fn(() => true)
		);
		await screen.findByText('Flow a');
		await user.click(rowOf('Flow a').getByRole('button', { name: 'Delete flow' }));
		expect(await screen.findByRole('status')).toHaveTextContent("Couldn't delete the flow: Disk full");

		await user.click(rowOf('Flow a').getByRole('button', { name: 'Delete flow' }));
		expect(await screen.findByText("The flow couldn't be deleted.")).toBeInTheDocument();
		expect(screen.queryByText(/scan failed/i)).not.toBeInTheDocument();

		// A delete that works clears the message.
		await user.click(rowOf('Flow a').getByRole('button', { name: 'Delete flow' }));
		await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
	});

	test('Add flow, a flow name and Edit flow open the editor', async () => {
		const onEditFlow = vi.fn();
		const { user } = renderWithApp(<Harness project={withRepo} onEditFlow={onEditFlow} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'), flowFixture('b'))) }),
		});

		await user.click(await screen.findByRole('button', { name: 'Add flow' }));
		await user.click(screen.getByRole('button', { name: 'Flow a' }));
		await user.click(rowOf('Flow b').getByRole('button', { name: 'Edit flow' }));

		expect(onEditFlow).toHaveBeenNthCalledWith(1, null);
		expect(onEditFlow).toHaveBeenNthCalledWith(2, 'a');
		expect(onEditFlow).toHaveBeenNthCalledWith(3, 'b');
	});

	test('rows have no login select: a flow is changed in the editor', async () => {
		renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
		});

		await screen.findByText('Flow a');

		expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
	});

	test('the scan button reads "Refresh" once the project was scanned, and "Scan project" before', async () => {
		const { unmount } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
		});

		expect(await screen.findByRole('button', { name: 'Refresh' })).toBeEnabled();
		unmount();

		renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => ({ scannedAt: null, dismissed: [], flows: [] })) }),
		});

		expect(await screen.findByRole('button', { name: 'Scan project' })).toBeEnabled();
	});
});
