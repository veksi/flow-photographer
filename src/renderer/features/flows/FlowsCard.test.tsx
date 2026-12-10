import { act, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type {
	CaptureEntry,
	CaptureRecord,
	CaptureScope,
	Flow,
	FlowList,
	Project,
	RunSummary,
} from '../../../shared/types.ts';
import { keys } from '../../lib/queries.ts';
import { useCapture } from '../capture/useCapture.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { emptyFilter } from './flowFilter.ts';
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
	files: [],
	notes: '',
	screens: [
		{ id: `${id}-home`, name: 'Home', kind: 'page', origin: 'scan', edited: false, missing: false, deleted: false },
	],
	...overrides,
});

const listOf = (...flows: Flow[]): FlowList => ({
	scannedAt: '2026-11-01T10:00:00.000Z',
	dismissed: [],
	conflicts: [],
	resolved: [],
	sharedFiles: [],
	flows,
});
/** Active `a` and `b`, ignored `c` and deleted `d`. */
const hiddenList = (first: Flow = flowFixture('a')) =>
	listOf(
		first,
		flowFixture('b'),
		flowFixture('c', { state: 'ignored', hiddenAt: '2026-11-02T10:00:00.000Z' }),
		flowFixture('d', { state: 'deleted', hiddenAt: '2026-11-03T10:00:00.000Z' })
	);
/** What `saveFlows` gets for the flow `id` of `flowFixture` in a new state. */
const editOf = (id: string, state: Flow['state']) => ({
	id,
	name: `Flow ${id}`,
	start: `/${id}`,
	state,
	screens: [{ id: `${id}-home`, name: 'Home', kind: 'page', deleted: false }],
});
const withRepo = projectFixture({ appRepo: '/tmp/alpha-app' });
/** The row of one flow. */
const rowOf = (name: string) => within(screen.getByText(name).closest('[role="row"]') as HTMLElement);

/** Opens the menu `menu` of the filter bar and ticks the choices that start with each of `choices`. */
async function tick(user: UserEvent, menu: string, ...choices: string[]) {
	await user.click(screen.getByRole('button', { name: new RegExp(`^${menu}`) }));

	for (const choice of choices)
		await user.click(screen.getByRole('menuitemcheckbox', { name: new RegExp(`^${choice}`) }));

	await user.keyboard('{Escape}');
}

/** The flows panel with the scan button, which the project page keeps in its header. */
function Harness({
	project,
	onEditFlow = () => {},
	onTake = () => {},
}: {
	project: Project;
	onEditFlow?: (flowId: string | null) => void;
	onTake?: (scope: CaptureScope, filtered: boolean) => void;
}) {
	return (
		<>
			<ScanButton project={project} />
			<FlowsCard project={project} onEditFlow={onEditFlow} onTake={onTake} />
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

	test('Delete flow asks first and sends only that flow as deleted', async () => {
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
		expect(bridge.saveFlows).toHaveBeenCalledTimes(1);
		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [editOf('a', 'deleted')]);
		await waitFor(() => expect(client.getQueryData(keys.flows('alpha'))).toEqual(saved));
	});

	test('shows active flows only, and counts only what is not deleted', async () => {
		const first = flowFixture('a');

		first.screens.push({
			id: 'a-gone',
			name: 'Gone',
			kind: 'page',
			origin: 'scan',
			edited: false,
			missing: false,
			deleted: true,
		});
		renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => hiddenList(first)) }),
		});

		await screen.findByText('Flow a');

		expect(screen.getByText('Flow b')).toBeInTheDocument();
		expect(screen.queryByText('Flow c')).not.toBeInTheDocument();
		expect(screen.queryByText('Flow d')).not.toBeInTheDocument();
		expect(screen.getAllByRole('row')).toHaveLength(3);
		expect(screen.getByText('2 active · 2 screens')).toBeInTheDocument();
		expect(rowOf('Flow a').getByText('1 screen')).toBeInTheDocument();
	});

	test('Status offers Ignored and Deleted only when something is hidden', async () => {
		const { unmount, user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => hiddenList()) }),
		});

		await user.click(await screen.findByRole('button', { name: 'Status' }));

		expect(screen.getByRole('menuitemcheckbox', { name: 'Ignored · 1' })).toBeInTheDocument();
		expect(screen.getByRole('menuitemcheckbox', { name: 'Deleted · 1' })).toBeInTheDocument();
		unmount();

		const second = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
		});

		await screen.findByText('Flow a');
		await second.user.click(screen.getByRole('button', { name: 'Status' }));

		expect(screen.getByRole('menuitemcheckbox', { name: 'Ready · 1' })).toBeInTheDocument();
		expect(screen.queryByRole('menuitemcheckbox', { name: /^Ignored/ })).not.toBeInTheDocument();
		expect(screen.queryByRole('menuitemcheckbox', { name: /^Deleted/ })).not.toBeInTheDocument();
	});

	test('Ignored and Deleted show the hidden flows with their pill and how to bring them back', async () => {
		const { user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => hiddenList()) }),
		});

		await screen.findByText('Flow a');
		await tick(user, 'Status', 'Ignored', 'Deleted');

		expect(screen.queryByText('Flow a')).not.toBeInTheDocument();
		expect(rowOf('Flow c').getByText('Ignored')).toBeInTheDocument();
		expect(rowOf('Flow c').getByRole('button', { name: 'Include again' })).toBeInTheDocument();
		expect(rowOf('Flow d').getByText('Deleted')).toBeInTheDocument();
		expect(rowOf('Flow d').getByRole('button', { name: 'Restore' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Edit flow' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Ignore flow' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Delete flow' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Flow c' })).not.toBeInTheDocument();
		expect(screen.getByText('2 active · 2 screens')).toBeInTheDocument();
	});

	test('Ignore hides the flow without asking', async () => {
		const confirm = vi.fn(() => true);
		const { bridge, user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => hiddenList()) }),
		});

		vi.stubGlobal('confirm', confirm);
		await screen.findByText('Flow a');
		await user.click(rowOf('Flow a').getByRole('button', { name: 'Ignore flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledTimes(1);
		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [editOf('a', 'ignored')]);
		expect(confirm).not.toHaveBeenCalled();
	});

	test('Restore and Include again save the flow as active', async () => {
		const { bridge, user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				getFlows: vi.fn(async () => hiddenList()),
				saveFlows: vi.fn(async () => ({ ok: true as const, list: hiddenList() })),
			}),
		});

		await screen.findByText('Flow a');
		await tick(user, 'Status', 'Ignored', 'Deleted');
		await user.click(rowOf('Flow c').getByRole('button', { name: 'Include again' }));
		await user.click(rowOf('Flow d').getByRole('button', { name: 'Restore' }));

		expect(bridge.saveFlows).toHaveBeenNthCalledWith(1, 'alpha', [editOf('c', 'active')]);
		expect(bridge.saveFlows).toHaveBeenNthCalledWith(2, 'alpha', [editOf('d', 'active')]);
	});

	test('the hidden Status choices go with the last hidden flow, and the flows come back as active', async () => {
		const saved = listOf(flowFixture('a'), flowFixture('b'), flowFixture('c'));
		const { user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				getFlows: vi.fn(async () => listOf(flowFixture('a'), flowFixture('c', { state: 'ignored' }))),
				saveFlows: vi.fn(async () => ({ ok: true as const, list: saved })),
			}),
		});

		await screen.findByText('Flow a');
		await tick(user, 'Status', 'Ignored');
		expect(screen.queryByText('Flow a')).not.toBeInTheDocument();
		await user.click(rowOf('Flow c').getByRole('button', { name: 'Include again' }));

		expect(await screen.findByText('Flow a')).toBeInTheDocument();
		expect(screen.getByText('Flow b')).toBeInTheDocument();
		expect(screen.getByText('Flow c')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Status' })).toBeInTheDocument();
	});

	test('says so, and does not send the designer to scan, when every flow is hidden', async () => {
		const { user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				getFlows: vi.fn(async () =>
					listOf(flowFixture('c', { state: 'ignored' }), flowFixture('d', { state: 'deleted' }))
				),
			}),
		});

		expect(await screen.findByText(/^No active flows\./)).toBeInTheDocument();
		await user.click(screen.getByRole('button', { name: 'Status' }));
		expect(screen.getByRole('menuitemcheckbox', { name: 'Ignored · 1' })).toBeInTheDocument();
		expect(screen.queryByText(/No flows yet/)).not.toBeInTheDocument();
	});

	test('a flow added by the last Refresh shows New', async () => {
		renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({
				getFlows: vi.fn(async () =>
					listOf(flowFixture('a', { addedAt: '2026-11-01T10:00:00.000Z' }), flowFixture('b'))
				),
			}),
		});

		await screen.findByText('Flow a');

		expect(rowOf('Flow a').getByText('New')).toBeInTheDocument();
		expect(rowOf('Flow b').getByText('Ready')).toBeInTheDocument();
	});

	test.each([
		['Ignore flow', 'ignore', 'ignored', false],
		['Delete flow', 'delete', 'deleted', true],
	])('%s says why it failed: a rejected save, and a refused one', async (button, verb, past, asks) => {
		const saveFlows = vi
			.fn()
			.mockRejectedValueOnce(new Error('Disk full'))
			.mockResolvedValueOnce({ ok: false as const, errors: {} })
			.mockResolvedValueOnce({ ok: false as const, errors: { '0.name': 'Give the flow a name.' } });
		const { user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))), saveFlows }),
		});

		if (asks)
			vi.stubGlobal(
				'confirm',
				vi.fn(() => true)
			);
		await screen.findByText('Flow a');
		await user.click(rowOf('Flow a').getByRole('button', { name: button }));
		expect(await screen.findByRole('status')).toHaveTextContent(`Couldn't ${verb} the flow: Disk full`);

		await user.click(rowOf('Flow a').getByRole('button', { name: button }));
		expect(await screen.findByText(`The flow couldn't be ${past}.`)).toBeInTheDocument();

		await user.click(rowOf('Flow a').getByRole('button', { name: button }));
		expect(await screen.findByRole('status')).toHaveTextContent('Give the flow a name.');
	});

	test('a failed restore says the flow could not be restored', async () => {
		const saveFlows = vi
			.fn()
			.mockRejectedValueOnce(new Error('Disk full'))
			.mockResolvedValueOnce({ ok: false as const, errors: {} });
		const { user } = renderWithApp(<Harness project={withRepo} />, {
			bridge: fakeBridge({ getFlows: vi.fn(async () => hiddenList()), saveFlows }),
		});

		await screen.findByText('Flow a');
		await tick(user, 'Status', 'Deleted');
		await user.click(rowOf('Flow d').getByRole('button', { name: 'Restore' }));
		expect(await screen.findByRole('status')).toHaveTextContent("Couldn't restore the flow: Disk full");

		await user.click(rowOf('Flow d').getByRole('button', { name: 'Restore' }));
		expect(await screen.findByText("The flow couldn't be restored.")).toBeInTheDocument();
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
			bridge: fakeBridge({
				getFlows: vi.fn(async () => ({
					scannedAt: null,
					dismissed: [],
					conflicts: [],
					resolved: [],
					sharedFiles: [],
					flows: [],
				})),
			}),
		});

		expect(await screen.findByRole('button', { name: 'Scan project' })).toBeEnabled();
	});

	describe('Take screenshots of this flow', () => {
		test('each active flow has the button, and it asks for that flow only', async () => {
			const onTake = vi.fn();
			const { user } = renderWithApp(<Harness project={withRepo} onTake={onTake} />, {
				bridge: fakeBridge({ getFlows: vi.fn(async () => hiddenList()) }),
			});

			await screen.findByText('Flow a');
			expect(screen.getAllByRole('button', { name: 'Take screenshots of this flow' })).toHaveLength(2);

			await user.click(rowOf('Flow b').getByRole('button', { name: 'Take screenshots of this flow' }));

			expect(onTake).toHaveBeenCalledTimes(1);
			expect(onTake).toHaveBeenCalledWith({ kind: 'flows', flowIds: ['b'] }, false);
		});

		test('hidden flows have none', async () => {
			const { user } = renderWithApp(<Harness project={withRepo} />, {
				bridge: fakeBridge({ getFlows: vi.fn(async () => hiddenList()) }),
			});

			await screen.findByText('Flow a');
			await tick(user, 'Status', 'Ignored', 'Deleted');

			expect(screen.getByText('Flow c')).toBeInTheDocument();
			expect(screen.queryByRole('button', { name: 'Take screenshots of this flow' })).not.toBeInTheDocument();
		});

		test('the buttons wait while a run is going', async () => {
			const { bridge } = renderWithApp(<Harness project={withRepo} />, {
				bridge: fakeBridge({ getFlows: vi.fn(async () => hiddenList()) }),
			});
			const buttons = () => screen.getAllByRole('button', { name: 'Take screenshots of this flow' });

			await screen.findByText('Flow a');
			for (const button of buttons()) expect(button).toBeEnabled();

			await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'running' }));
			await waitFor(() => expect(buttons()[0]).toBeDisabled());
			expect(buttons()[1]).toBeDisabled();

			await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'done' }));
			await waitFor(() => expect(buttons()[0]).toBeEnabled());
			expect(buttons()[1]).toBeEnabled();
		});
	});
});

describe('FlowsCard run status', () => {
	const summary: RunSummary = {
		finishedAt: '2026-11-30T12:00:00.000Z',
		taken: 14,
		couldnt: 2,
		recipeBroke: 0,
		images: 14,
		missedImages: [],
		blocked: [{ method: 'POST', path: '/api/offers', count: 2 }],
		unmatched: [],
		invalid: [],
		loginExpired: false,
		cancelled: false,
		changed: 3,
		newScreens: 1,
		explain: 'off',
	};
	const flows = () => fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) });

	test('shows what the run is doing with a Cancel button that cancels it', async () => {
		const { bridge, user } = renderWithApp(<Harness project={withRepo} />, { bridge: flows() });

		await screen.findByText('Flow a');
		await act(async () =>
			bridge.emitCapture({ projectId: 'alpha', state: 'running', message: "Flow 2 of 5 · Reaching 'Offer summary'…" })
		);

		expect(await screen.findByText("Flow 2 of 5 · Reaching 'Offer summary'…")).toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(bridge.cancelCapture).toHaveBeenCalledTimes(1);
		expect(bridge.cancelScan).not.toHaveBeenCalled();
	});

	test('wins over the scan line while it runs', async () => {
		const { bridge } = renderWithApp(<Harness project={withRepo} />, { bridge: flows() });

		await screen.findByText('Flow a');
		await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'scanning', message: 'Reading the routes…' }));
		await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'running', message: 'Flow 1 of 1' }));

		expect(await screen.findByText('Flow 1 of 1')).toBeInTheDocument();
		expect(screen.queryByText('Reading the routes…')).not.toBeInTheDocument();
		expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
	});

	test('shows each line of the summary when it is done, and the scan line comes back', async () => {
		const { bridge } = renderWithApp(<Harness project={withRepo} />, { bridge: flows() });

		await screen.findByText('Flow a');
		await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'running', message: 'Flow 1 of 1' }));
		await act(async () =>
			bridge.emitCapture({
				projectId: 'alpha',
				state: 'done',
				message: "14 screens taken: 3 changed, 1 new. 2 couldn't be reached.",
				summary,
			})
		);

		expect(await screen.findByText("14 screens taken: 3 changed, 1 new. 2 couldn't be reached.")).toBeInTheDocument();
		expect(screen.getByText('Blocked 2 write requests: POST /api/offers ×2')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
		expect(screen.getByText(/^Scanned /)).toBeInTheDocument();
	});

	test('starts a cancelled summary with Cancelled.', async () => {
		const { bridge } = renderWithApp(<Harness project={withRepo} />, { bridge: flows() });

		await screen.findByText('Flow a');
		await act(async () =>
			bridge.emitCapture({
				projectId: 'alpha',
				state: 'cancelled',
				message: 'Cancelled.',
				summary: { ...summary, cancelled: true },
			})
		);

		expect(
			await screen.findByText("Cancelled. 14 screens taken: 3 changed, 1 new. 2 couldn't be reached.")
		).toBeInTheDocument();
	});

	test('shows a failed run in the error colour', async () => {
		const { bridge } = renderWithApp(<Harness project={withRepo} />, { bridge: flows() });

		await screen.findByText('Flow a');
		await act(async () =>
			bridge.emitCapture({
				projectId: 'alpha',
				state: 'failed',
				message: 'Log in first: use the Log in card, then take the screenshots.',
			})
		);

		expect(await screen.findByText('Log in first: use the Log in card, then take the screenshots.')).toHaveClass(
			'text-bad-fg'
		);
	});

	test('shows a start that could not be made', async () => {
		function Starter() {
			const { start } = useCapture(withRepo);

			return <button onClick={() => void start({ kind: 'project' }, withRepo.variants, false)}>Go</button>;
		}

		const { user } = renderWithApp(
			<>
				<Starter />
				<Harness project={withRepo} />
			</>,
			{
				bridge: fakeBridge({
					getFlows: vi.fn(async () => listOf(flowFixture('a'))),
					startCapture: vi.fn(async () => {
						throw new Error("Error invoking remote method 'capture:start': Error: Nothing to take.");
					}),
				}),
			}
		);

		await screen.findByText('Flow a');
		await user.click(screen.getByRole('button', { name: 'Go' }));

		expect(await screen.findByText("Couldn't start the screenshots: Nothing to take.")).toHaveClass('text-bad-fg');
	});
});

test('a running scan and a running capture show what they have used of Claude, next to Cancel', async () => {
	const { bridge } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
	});
	const live = { runId: 'run-1', projectId: 'alpha', plan: null, done: false };

	await screen.findByText('Flow a');
	await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'scanning', message: 'Reading the routes…' }));
	await act(async () => bridge.emitUsage({ ...live, job: 'scan', tokens: 12_400, share: 2.2 }));

	expect(await screen.findByText('12.4k tokens · 2% of 5-hour limit')).toBeInTheDocument();
	expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();

	await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'done' }));
	await act(async () => bridge.emitUsage({ ...live, job: 'scan', tokens: 12_400, share: 2.2, done: true }));
	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'running', message: 'Flow 1 of 1' }));
	await act(async () => bridge.emitUsage({ ...live, runId: 'run-2', job: 'capture', tokens: 1_200_000, share: null }));

	expect(await screen.findByText('1.2M tokens')).toBeInTheDocument();
	expect(screen.queryByText('12.4k tokens · 2% of 5-hour limit')).not.toBeInTheDocument();
});

test('a capture the app stopped says why in its summary, not that it was cancelled', async () => {
	const { bridge } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
	});
	const why =
		'Your Claude use rose by 41% of the 5-hour limit during this run, so it was stopped. 3 screens taken: nothing changed.';

	await screen.findByText('Flow a');
	await act(async () =>
		bridge.emitCapture({
			projectId: 'alpha',
			state: 'cancelled',
			message: why,
			summary: {
				finishedAt: '2026-12-03T12:00:00.000Z',
				taken: 3,
				couldnt: 0,
				recipeBroke: 0,
				images: 3,
				missedImages: [],
				blocked: [],
				unmatched: [],
				invalid: [],
				loginExpired: false,
				cancelled: true,
				changed: 0,
				newScreens: 0,
				explain: 'off',
				usage: {
					models: { sonnet: { input: 2_000_000, output: 100_000, cacheCreate: 0, cacheRead: 0, costUsd: 0 } },
					turns: 0,
					tokens: 2_100_000,
					costUsd: 0,
					share: 41,
					stopped: 'share',
					partial: true,
				},
			},
		})
	);

	expect(await screen.findByText(why)).toBeInTheDocument();
	expect(screen.queryByText(/^Cancelled\./)).not.toBeInTheDocument();
	expect(screen.getByText('Sonnet · 2.1M tokens · stopped at 41% of the 5-hour limit')).toBeInTheDocument();
});

test('a scan the app stopped says why, instead of "Scan cancelled."', async () => {
	const { bridge } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
	});
	const why = 'Your Claude use rose by 41% of the 5-hour limit during this run, so it was stopped.';

	await screen.findByText('Flow a');
	await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'cancelled', message: why }));

	expect(await screen.findByText(why)).toBeInTheDocument();
	expect(screen.queryByText('Scan cancelled.')).not.toBeInTheDocument();
});

test('a scan the designer cancelled still says "Scan cancelled."', async () => {
	const { bridge } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
	});

	await screen.findByText('Flow a');
	await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'cancelled' }));

	expect(await screen.findByText('Scan cancelled.')).toBeInTheDocument();
});

test('a capture that reached the plan limit fails with the limit message first, in the error colour', async () => {
	const { bridge } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
	});
	const why = 'Your Claude limit is reached. It resets at Fri 14:00. 3 screens taken: nothing changed.';

	await screen.findByText('Flow a');
	await act(async () =>
		bridge.emitCapture({
			projectId: 'alpha',
			state: 'failed',
			message: why,
			summary: {
				finishedAt: '2026-12-03T12:00:00.000Z',
				taken: 3,
				couldnt: 0,
				recipeBroke: 0,
				images: 3,
				missedImages: [],
				blocked: [],
				unmatched: [],
				invalid: [],
				loginExpired: false,
				cancelled: true,
				changed: 0,
				newScreens: 0,
				explain: 'off',
				usage: { models: {}, turns: 0, tokens: 0, costUsd: 0, share: null, stopped: 'limit' },
			},
		})
	);

	expect(await screen.findByText(why)).toHaveClass('text-bad-fg');
});

const sameShot = { compare: { result: 'same' } } as CaptureEntry;
const capturedRecord = (...storeKeys: string[]): CaptureRecord => ({
	version: 1,
	lastRun: null,
	screens: Object.fromEntries(storeKeys.map((key) => [key, { captures: { default: sameShot }, last: null }])),
});

test('the filter: a partly matching flow says how many of its screens match', async () => {
	const flow = flowFixture('a');

	flow.screens.push({
		id: 'a-modal',
		name: 'Modal',
		kind: 'state',
		origin: 'scan',
		edited: false,
		missing: false,
		deleted: false,
	});

	const { user } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flow)) }),
	});

	await screen.findByText('Flow a');
	expect(rowOf('Flow a').queryByText(/screens match/)).not.toBeInTheDocument();

	await tick(user, 'More', 'State');

	expect(rowOf('Flow a').getByText('1 of 2 screens match')).toBeInTheDocument();
});

test('the filter: nothing matching says so, and Clear filters brings the flows back', async () => {
	const { user } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'), flowFixture('b'))) }),
	});
	const box = await screen.findByRole('searchbox', { name: 'Search flows and screens' });

	await user.type(box, 'zzz');

	expect(await screen.findByText('No flows match these filters.')).toBeInTheDocument();
	expect(screen.queryByText('Flow a')).not.toBeInTheDocument();

	await user.click(screen.getByRole('button', { name: 'Clear filters' }));

	expect(screen.getByText('Flow a')).toBeInTheDocument();
	expect(screen.getByText('Flow b')).toBeInTheDocument();
	expect(box).toHaveValue('');
});

test('the filter: Status shows hidden flows with their count, and none are shown without it', async () => {
	const { user } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => hiddenList()) }),
	});

	await screen.findByText('Flow a');

	expect(screen.getAllByRole('row')).toHaveLength(3);
	expect(screen.queryByText('Flow c')).not.toBeInTheDocument();

	await user.click(screen.getByRole('button', { name: 'Status' }));

	expect(screen.getByRole('menuitemcheckbox', { name: 'Ignored · 1' })).toBeInTheDocument();
	expect(screen.getByRole('menuitemcheckbox', { name: 'Deleted · 1' })).toBeInTheDocument();

	await user.click(screen.getByRole('menuitemcheckbox', { name: 'Ignored · 1' }));

	expect(screen.getAllByRole('row')).toHaveLength(2);
	expect(screen.getByText('Flow c')).toBeInTheDocument();
	expect(screen.queryByText('Flow a')).not.toBeInTheDocument();
	expect(screen.queryByText('Flow d')).not.toBeInTheDocument();
});

test('the filter: restoring the last hidden flow drops the hidden Status choices', async () => {
	const saved = listOf(flowFixture('a'), flowFixture('c'));
	const { client, user } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({
			getFlows: vi.fn(async () => listOf(flowFixture('a'), flowFixture('c', { state: 'ignored' }))),
			saveFlows: vi.fn(async () => ({ ok: true as const, list: saved })),
		}),
	});

	await screen.findByText('Flow a');
	await tick(user, 'Status', 'Ignored');
	await user.click(rowOf('Flow c').getByRole('button', { name: 'Include again' }));

	expect(await screen.findByText('Flow a')).toBeInTheDocument();
	expect(client.getQueryData<{ status: string[] }>(keys.flowsFilter('alpha'))?.status).toEqual([]);

	await user.click(screen.getByRole('button', { name: 'Status' }));

	expect(screen.queryByRole('menuitemcheckbox', { name: /^Ignored/ })).not.toBeInTheDocument();
	expect(screen.queryByRole('menuitemcheckbox', { name: /^Deleted/ })).not.toBeInTheDocument();
	expect(screen.queryByRole('button', { name: 'Remove filter: Ignored' })).not.toBeInTheDocument();
});

test('the filter: with every flow hidden and no filter, the panel says where to find them', async () => {
	const { user } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({
			getFlows: vi.fn(async () =>
				listOf(flowFixture('c', { state: 'ignored' }), flowFixture('d', { state: 'deleted' }))
			),
		}),
	});

	expect(
		await screen.findByText('No active flows. Choose Ignored or Deleted under Status to bring one back.')
	).toBeInTheDocument();

	await tick(user, 'Status', 'Ignored');

	expect(screen.getByText('Flow c')).toBeInTheDocument();
	expect(screen.queryByText(/^No active flows/)).not.toBeInTheDocument();
});

test('the filter: the rows follow a run that ends while a filter is set', async () => {
	const { client, user } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'), flowFixture('b'))) }),
	});

	await screen.findByText('Flow a');
	await tick(user, 'Screenshots', 'No screenshot');

	expect(screen.getByText('Flow a')).toBeInTheDocument();
	expect(screen.getByText('Flow b')).toBeInTheDocument();

	act(() => client.setQueryData(keys.captures('alpha'), capturedRecord(screenStoreKey('a', 'a-home'))));

	await waitFor(() => expect(screen.queryByText('Flow a')).not.toBeInTheDocument());
	expect(screen.getByText('Flow b')).toBeInTheDocument();
	expect(screen.getByText('1 of 2 flows · 1 screen')).toBeInTheDocument();
});

test('the camera of a partly matching flow takes its matching screens only', async () => {
	const flow = flowFixture('a');

	flow.screens.push({
		id: 'a-empty',
		name: 'Empty',
		kind: 'state',
		origin: 'scan',
		edited: false,
		missing: false,
		deleted: false,
	});

	const onTake = vi.fn();
	const { user } = renderWithApp(<Harness project={withRepo} onTake={onTake} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flow)) }),
	});

	await screen.findByText('Flow a');
	expect(rowOf('Flow a').getByRole('button', { name: 'Take screenshots of this flow' })).toBeInTheDocument();

	await tick(user, 'More', 'State');
	await user.click(rowOf('Flow a').getByRole('button', { name: 'Take the 1 matching screen of this flow' }));

	expect(onTake).toHaveBeenCalledOnce();
	expect(onTake).toHaveBeenCalledWith({ kind: 'screens', screens: [{ flowId: 'a', screenId: 'a-empty' }] }, true);
});

test('the camera of a fully matching flow takes the flow, as before', async () => {
	const onTake = vi.fn();
	const { user } = renderWithApp(<Harness project={withRepo} onTake={onTake} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
	});

	await screen.findByText('Flow a');
	await tick(user, 'Access', 'Logged out');
	await user.click(rowOf('Flow a').getByRole('button', { name: 'Take screenshots of this flow' }));

	expect(onTake).toHaveBeenCalledWith({ kind: 'flows', flowIds: ['a'] }, false);
});

test('the search box keeps the caret when text is typed in the middle', async () => {
	const { user } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
	});
	const box = await screen.findByRole('searchbox', { name: 'Search flows and screens' });

	await user.type(box, 'abcd');
	(box as HTMLInputElement).setSelectionRange(1, 1);
	await user.keyboard('XY');

	expect(box).toHaveValue('aXYbcd');
	await waitFor(() => expect(box).toHaveValue('aXYbcd'));
});

test('the search box empties when Clear is pressed', async () => {
	const { user } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
	});
	const box = await screen.findByRole('searchbox', { name: 'Search flows and screens' });

	await user.type(box, 'Flow');
	await user.click(await screen.findByRole('button', { name: 'Clear' }));

	await waitFor(() => expect(box).toHaveValue(''));
});

test('the search box follows a filter set from outside', async () => {
	const { client } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => listOf(flowFixture('a'))) }),
	});
	const box = await screen.findByRole('searchbox', { name: 'Search flows and screens' });

	act(() => client.setQueryData(keys.flowsFilter('alpha'), { ...emptyFilter, text: 'offer' }));

	await waitFor(() => expect(box).toHaveValue('offer'));
});

test('restoring the last hidden flow keeps what was typed in the search box during the save', async () => {
	const saved = listOf(flowFixture('a'), flowFixture('c'));
	let finish: () => void = () => {};
	const { client, user } = renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({
			getFlows: vi.fn(async () => listOf(flowFixture('a'), flowFixture('c', { state: 'ignored' }))),
			saveFlows: vi.fn(
				() =>
					new Promise<{ ok: true; list: FlowList }>((resolve) => {
						finish = () => resolve({ ok: true, list: saved });
					})
			),
		}),
	});

	await screen.findByText('Flow a');
	await tick(user, 'Status', 'Ignored');
	await user.click(rowOf('Flow c').getByRole('button', { name: 'Include again' }));
	await user.type(screen.getByRole('searchbox', { name: 'Search flows and screens' }), 'flow');
	await act(async () => finish());

	await waitFor(() =>
		expect(client.getQueryData(keys.flowsFilter('alpha'))).toEqual({ ...emptyFilter, status: [], text: 'flow' })
	);
	expect(screen.getByRole('searchbox', { name: 'Search flows and screens' })).toHaveValue('flow');
});

test('a flow whose recipes have a step by hand carries the Needs you mark', async () => {
	renderWithApp(<Harness project={withRepo} />, {
		bridge: fakeBridge({
			getFlows: vi.fn(async () => listOf(flowFixture('a'), flowFixture('b'))),
			getRecipes: vi.fn(async () => ({
				version: 1 as const,
				screens: {
					[screenStoreKey('a', 'a-home')]: {
						recipe: {
							steps: [{ do: 'hand' as const, hand: { reason: 'Log in', note: '', end: { path: '/', heading: '' } } }],
							end: { path: '/', status: 200, heading: 'home' },
							language: null,
							savedAt: '2026-12-01T10:00:00.000Z',
							broken: null,
						},
						byVariant: {},
					},
				},
			})),
		}),
	});

	await screen.findByText('Flow b');

	expect(await rowOf('Flow a').findByText('Needs you')).toBeInTheDocument();
	expect(rowOf('Flow b').queryByText('Needs you')).not.toBeInTheDocument();
});
