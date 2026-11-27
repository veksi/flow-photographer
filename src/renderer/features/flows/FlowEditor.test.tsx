import { act, screen, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { Flow, FlowList } from '../../../shared/types.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { FlowEditor } from './FlowEditor.tsx';

const screenFixture = (id: string, name: string): Flow['screens'][number] => ({
	id,
	name,
	kind: 'page',
	origin: 'scan',
	edited: false,
	missing: false,
	deleted: false,
});

const flowFixture = (id: string, screens: Flow['screens']): Flow => ({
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
	screens,
});

const listOf = (...flows: Flow[]): FlowList => ({ scannedAt: null, dismissed: [], flows });
const project = projectFixture();
const handlers = () => ({ onSaved: vi.fn(), onCancel: vi.fn() });

const screenNames = () => screen.getAllByLabelText('Screen name').map((input) => (input as HTMLInputElement).value);

describe('FlowEditor', () => {
	test('adds, renames, reorders and removes screens, then saves', async () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A'), screenFixture('s2', 'B')]));
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		const second = () => screen.getAllByLabelText('Screen name')[1] as HTMLElement;

		await user.clear(second());
		await user.type(second(), 'B2');
		await user.click(screen.getByRole('button', { name: 'Add screen' }));

		// The new row takes the focus.
		expect(screen.getAllByLabelText('Screen name')[2]).toHaveFocus();
		await user.type(screen.getAllByLabelText('Screen name')[2] as HTMLElement, 'C');
		await user.click(screen.getAllByRole('button', { name: 'Move up' })[2] as HTMLElement);
		expect(screenNames()).toEqual(['A', 'C', 'B2']);
		await user.click(screen.getAllByRole('button', { name: 'Remove screen' })[0] as HTMLElement);
		expect(screenNames()).toEqual(['C', 'B2']);
		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			{
				id: 'a',
				name: 'Flow a',
				start: '/a',
				access: 'logged-out',
				state: 'active',
				screens: [
					{ name: 'C', kind: 'page', deleted: false },
					{ id: 's2', name: 'B2', kind: 'page', deleted: false },
					{ id: 's1', name: 'A', kind: 'page', deleted: true },
				],
			},
		]);
	});

	test('a screen added by hand and then removed is not sent', async () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A')]));
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.click(screen.getByRole('button', { name: 'Add screen' }));
		await user.type(screen.getAllByLabelText('Screen name')[1] as HTMLElement, 'Extra');
		await user.click(screen.getAllByRole('button', { name: 'Remove screen' })[1] as HTMLElement);
		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			expect.objectContaining({ screens: [{ id: 's1', name: 'A', kind: 'page', deleted: false }] }),
		]);
	});

	test('screens deleted earlier are not shown and not sent', async () => {
		const gone = { ...screenFixture('s2', 'Gone'), deleted: true };
		const list = listOf(flowFixture('a', [screenFixture('s1', 'Here'), gone]));
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		expect(screenNames()).toEqual(['Here']);
		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		const [, edits] = vi.mocked(bridge.saveFlows).mock.calls[0] ?? [];

		expect(edits?.[0]?.screens.map((s) => s.id)).toEqual(['s1']);
	});

	test('disables Move up on the first row and Move down on the last', () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A'), screenFixture('s2', 'B')]));

		renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		expect(screen.getAllByRole('button', { name: 'Move up' })[0]).toBeDisabled();
		expect(screen.getAllByRole('button', { name: 'Move down' })[1]).toBeDisabled();
		expect(screen.getAllByRole('button', { name: 'Move down' })[0]).toBeEnabled();
	});

	test('adds a new flow after the others, with the kind of each screen', async () => {
		const other = flowFixture('a', []);
		const saved = listOf(other);
		const { bridge, user } = renderWithApp(
			<FlowEditor project={project} list={listOf(other)} flowId={null} {...handlers()} />,
			{ bridge: fakeBridge({ saveFlows: vi.fn(async () => ({ ok: true as const, list: saved })) }) }
		);

		expect(screen.getByRole('heading', { level: 1, name: 'Add a flow to Alpha' })).toBeInTheDocument();
		expect(screen.getByLabelText('Name')).toHaveFocus();
		expect(screen.getByLabelText('Starts at (path)')).toHaveValue('/');
		expect(screen.getByRole('radio', { name: 'Not sure' })).toBeChecked();
		await user.type(screen.getByLabelText('Name'), 'Checkout');
		await user.clear(screen.getByLabelText('Starts at (path)'));
		await user.type(screen.getByLabelText('Starts at (path)'), '  /cart ');
		await user.click(screen.getByRole('radio', { name: 'Logged in' }));
		await user.click(screen.getByRole('button', { name: 'Add screen' }));
		await user.type(screen.getByLabelText('Screen name'), 'Cart');
		await user.click(
			within(screen.getByRole('radiogroup', { name: 'Page or state' })).getByRole('radio', { name: 'State' })
		);
		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			{ id: 'a', name: 'Flow a', start: '/a', access: 'logged-out', state: 'active', screens: [] },
			{
				name: 'Checkout',
				start: '/cart',
				access: 'logged-in',
				state: 'active',
				screens: [{ name: 'Cart', kind: 'state', deleted: false }],
			},
		]);
	});

	test('hands the saved list to onSaved, and Cancel calls onCancel', async () => {
		const saved = listOf(flowFixture('a', []));
		const { onSaved, onCancel } = handlers();
		const { user } = renderWithApp(
			<FlowEditor
				project={project}
				list={listOf(flowFixture('a', []))}
				flowId="a"
				onSaved={onSaved}
				onCancel={onCancel}
			/>,
			{ bridge: fakeBridge({ saveFlows: vi.fn(async () => ({ ok: true as const, list: saved })) }) }
		);

		expect(screen.getByRole('heading', { level: 1, name: 'Edit Flow a' })).toBeInTheDocument();
		await user.click(screen.getByRole('button', { name: 'Save flow' }));
		await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
		await user.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	test('shows the name error under Name', async () => {
		const { user } = renderWithApp(<FlowEditor project={project} list={listOf()} flowId={null} {...handlers()} />, {
			bridge: fakeBridge({
				saveFlows: vi.fn(async () => ({ ok: false as const, errors: { '0.name': 'Give the flow a name.' } })),
			}),
		});

		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		const error = await screen.findByText('Give the flow a name.');

		expect(error.previousElementSibling).toBe(screen.getByLabelText('Name'));
		expect(screen.getByRole('button', { name: 'Save flow' })).toBeEnabled();
	});

	test('a missing screen name marks that row and shows "Every screen needs a name."', async () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A'), screenFixture('s2', '')]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />, {
			bridge: fakeBridge({
				saveFlows: vi.fn(async () => ({
					ok: false as const,
					errors: { '0.screens.1.name': 'Name every screen.' },
				})),
			}),
		});

		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(await screen.findByText('Every screen needs a name.')).toBeInTheDocument();

		const [first, second] = screen.getAllByLabelText('Screen name');

		expect(first).not.toHaveAttribute('aria-invalid');
		expect(second).toHaveAttribute('aria-invalid', 'true');
	});

	test('shows the first error when none belongs to a field, and the message when saving throws', async () => {
		const saveFlows = vi
			.fn()
			.mockResolvedValueOnce({ ok: false, errors: { '5.name': 'Elsewhere.' } })
			.mockRejectedValueOnce(new Error('Disk full'));
		const { user } = renderWithApp(
			<FlowEditor project={project} list={listOf(flowFixture('a', []))} flowId="a" {...handlers()} />,
			{ bridge: fakeBridge({ saveFlows }) }
		);

		await user.click(screen.getByRole('button', { name: 'Save flow' }));
		expect(await screen.findByText('Elsewhere.')).toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Save flow' }));
		expect(await screen.findByText('Disk full')).toBeInTheDocument();
		expect(screen.queryByText('Elsewhere.')).not.toBeInTheDocument();
	});

	test('the login setting is a segmented control and saves the picked access', async () => {
		const list = listOf(flowFixture('a', []));
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		expect(screen.getByRole('radiogroup', { name: 'The flow starts' })).toBeInTheDocument();
		expect(screen.getByRole('radio', { name: 'Logged out' })).toBeChecked();
		await user.click(screen.getByRole('radio', { name: 'Logged in' }));
		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [expect.objectContaining({ id: 'a', access: 'logged-in' })]);
	});

	test('the top bar shows the breadcrumb, and "Unsaved changes" once the form differs from what was opened', async () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A')]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent(/Alpha\s*\/\s*Flow a/);
		expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();

		await user.type(screen.getByLabelText('Name'), '!');
		expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

		await user.type(screen.getByLabelText('Name'), '{Backspace}');
		expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();

		await user.click(screen.getByRole('radio', { name: 'State' }));
		expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
	});

	test('a new flow is called "New flow" in the breadcrumb and has no Delete flow button', () => {
		renderWithApp(<FlowEditor project={project} list={listOf()} flowId={null} {...handlers()} />);

		expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent(/Alpha\s*\/\s*New flow/);
		expect(screen.getByText('Added by you')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Delete flow' })).not.toBeInTheDocument();
	});

	test('numbers the screens and counts pages and states', () => {
		const states = { ...screenFixture('s2', 'B'), kind: 'state' as const };
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A'), states, screenFixture('s3', 'C')]));

		renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		expect(screen.getByText('3 screens · 2 pages · 1 state')).toBeInTheDocument();
	});

	test('a flow without screens shows just "0 screens"', () => {
		renderWithApp(<FlowEditor project={project} list={listOf()} flowId={null} {...handlers()} />);

		expect(screen.getByText('0 screens')).toBeInTheDocument();
	});

	test('filtering hides rows, but Save sends every screen in order', async () => {
		const state = { ...screenFixture('s2', 'Empty list'), kind: 'state' as const };
		const list = listOf(flowFixture('a', [screenFixture('s1', 'Offer list'), state, screenFixture('s3', 'Vehicle')]));
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.type(screen.getByLabelText('Filter screens'), 'list');
		expect(screenNames()).toEqual(['Offer list', 'Empty list']);
		expect(screen.getByText('Showing 2 of 3')).toBeInTheDocument();

		await user.click(screen.getByRole('radio', { name: 'States' }));
		expect(screenNames()).toEqual(['Empty list']);
		expect(screen.getByText('Showing 1 of 3')).toBeInTheDocument();
		// The row keeps its place in the whole list.
		expect(screen.getByText('2')).toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			expect.objectContaining({
				screens: [
					{ id: 's1', name: 'Offer list', kind: 'page', deleted: false },
					{ id: 's2', name: 'Empty list', kind: 'state', deleted: false },
					{ id: 's3', name: 'Vehicle', kind: 'page', deleted: false },
				],
			}),
		]);
	});

	test('"Showing X of N" is not there while nothing is hidden', async () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A')]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		expect(screen.queryByText(/^Showing/)).not.toBeInTheDocument();
		await user.type(screen.getByLabelText('Filter screens'), 'zzz');
		expect(screen.getByText('Showing 0 of 1')).toBeInTheDocument();
	});

	test('Move up and Move down skip the rows a filter hides', async () => {
		const list = listOf(
			flowFixture('a', [screenFixture('s1', 'Cart one'), screenFixture('s2', 'Other'), screenFixture('s3', 'Cart two')])
		);
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.type(screen.getByLabelText('Filter screens'), 'cart');
		expect(screen.getAllByRole('button', { name: 'Move up' })[0]).toBeDisabled();
		expect(screen.getAllByRole('button', { name: 'Move down' })[1]).toBeDisabled();

		await user.click(screen.getAllByRole('button', { name: 'Move up' })[1] as HTMLElement);
		expect(screenNames()).toEqual(['Cart two', 'Cart one']);

		await user.clear(screen.getByLabelText('Filter screens'));
		expect(screenNames()).toEqual(['Cart two', 'Cart one', 'Other']);
	});

	test('a row being edited stays visible, and keeps the focus, until the filter changes', async () => {
		const state = { ...screenFixture('s2', 'Other'), kind: 'state' as const };
		const list = listOf(flowFixture('a', [screenFixture('s1', 'Cart'), screenFixture('s3', 'Home'), state]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		// Switching a row's kind while "Pages" is shown.
		await user.click(screen.getByRole('radio', { name: 'Pages' }));
		expect(screenNames()).toEqual(['Cart', 'Home']);
		await user.click(
			within(screen.getAllByRole('radiogroup', { name: 'Page or state' })[0] as HTMLElement).getByRole('radio', {
				name: 'State',
			})
		);
		expect(screenNames()).toEqual(['Cart', 'Home']);
		expect(
			within(screen.getAllByRole('radiogroup', { name: 'Page or state' })[0] as HTMLElement).getByRole('radio', {
				name: 'State',
			})
		).toHaveFocus();

		// Changing the filter lets the row go.
		await user.click(screen.getByRole('radio', { name: 'All' }));
		await user.click(screen.getByRole('radio', { name: 'Pages' }));
		expect(screenNames()).toEqual(['Home']);

		// Renaming a row so it no longer matches the text.
		await user.type(screen.getByLabelText('Filter screens'), 'home');
		await user.clear(screen.getByLabelText('Screen name'));
		await user.type(screen.getByLabelText('Screen name'), 'Zed');
		expect(screenNames()).toEqual(['Zed']);
		expect(screen.getByLabelText('Screen name')).toHaveFocus();
	});

	test('a screen the last scan did not find carries a "Not found in last scan" marker, a found one does not', () => {
		const lost = { ...screenFixture('s2', 'Gone'), missing: true };
		const list = listOf(flowFixture('a', [screenFixture('s1', 'Here'), lost]));

		renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		const rows = screen.getAllByRole('listitem');

		expect(within(rows[0] as HTMLElement).queryByText('Not found in last scan')).not.toBeInTheDocument();
		expect(within(rows[1] as HTMLElement).getByText('Not found in last scan')).toBeInTheDocument();
	});

	test('the marker stays with its screen when it moves, and a screen added by hand has none', async () => {
		const lost = { ...screenFixture('s1', 'Gone'), missing: true };
		const list = listOf(flowFixture('a', [lost, screenFixture('s2', 'Here')]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.click(screen.getAllByRole('button', { name: 'Move down' })[0] as HTMLElement);
		await user.click(screen.getByRole('button', { name: 'Add screen' }));

		const rows = screen.getAllByRole('listitem');

		expect(within(rows[0] as HTMLElement).queryByText('Not found in last scan')).not.toBeInTheDocument();
		expect(within(rows[1] as HTMLElement).getByText('Not found in last scan')).toBeInTheDocument();
		expect(within(rows[2] as HTMLElement).queryByText('Not found in last scan')).not.toBeInTheDocument();
	});

	test('a flow without screens says "No screens yet." until one is added', async () => {
		const { user } = renderWithApp(
			<FlowEditor project={project} list={listOf(flowFixture('a', []))} flowId="a" {...handlers()} />
		);

		expect(screen.getByText('No screens yet.')).toBeInTheDocument();
		await user.click(screen.getByRole('button', { name: 'Add screen' }));
		expect(screen.queryByText('No screens yet.')).not.toBeInTheDocument();
	});

	test('the filter box shows a focus ring on its label', () => {
		renderWithApp(<FlowEditor project={project} list={listOf()} flowId={null} {...handlers()} />);

		expect(screen.getByLabelText('Filter screens').closest('label')).toHaveClass('focus-within:outline-2');
	});

	test('an error on a row the filter hides still shows "Every screen needs a name."', async () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A'), screenFixture('s2', '')]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />, {
			bridge: fakeBridge({
				saveFlows: vi.fn(async () => ({
					ok: false as const,
					errors: { '0.screens.1.name': 'Name every screen.' },
				})),
			}),
		});

		await user.type(screen.getByLabelText('Filter screens'), 'A');
		expect(screenNames()).toEqual(['A']);
		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(await screen.findByText('Every screen needs a name.')).toBeInTheDocument();
		await user.clear(screen.getByLabelText('Filter screens'));
		expect(screen.getAllByLabelText('Screen name')[1]).toHaveAttribute('aria-invalid', 'true');
	});

	test('the side panel says how the flow was found', () => {
		const flow = { ...flowFixture('a', []), edited: true };

		renderWithApp(<FlowEditor project={project} list={listOf(flow)} flowId="a" {...handlers()} />);

		expect(screen.getByText('Scan, renamed by you')).toBeInTheDocument();
	});

	test('Delete flow asks first, then saves the list with this flow marked deleted and hands it to onSaved', async () => {
		const confirm = vi.fn(() => true);
		const saved = listOf(flowFixture('b', []));
		const { onSaved } = handlers();
		const { bridge, user } = renderWithApp(
			<FlowEditor
				project={project}
				list={listOf(flowFixture('a', []), flowFixture('b', []))}
				flowId="a"
				onSaved={onSaved}
				onCancel={vi.fn()}
			/>,
			{ bridge: fakeBridge({ saveFlows: vi.fn(async () => ({ ok: true as const, list: saved })) }) }
		);

		vi.stubGlobal('confirm', confirm);
		await user.click(screen.getByRole('button', { name: 'Delete flow' }));

		expect(confirm).toHaveBeenCalledWith("Delete Flow a? A scan won't add it back.");
		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			{ id: 'a', name: 'Flow a', start: '/a', access: 'logged-out', state: 'deleted', screens: [] },
			{ id: 'b', name: 'Flow b', start: '/b', access: 'logged-out', state: 'active', screens: [] },
		]);
		await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
		vi.unstubAllGlobals();
	});

	test('Delete flow does nothing when the designer says no, and shows the error when the save fails', async () => {
		const saveFlows = vi.fn(async () => ({ ok: false as const, errors: { '0.name': 'Nope.' } }));
		const { user } = renderWithApp(
			<FlowEditor project={project} list={listOf(flowFixture('a', []))} flowId="a" {...handlers()} />,
			{ bridge: fakeBridge({ saveFlows }) }
		);

		vi.stubGlobal(
			'confirm',
			vi.fn(() => false)
		);
		await user.click(screen.getByRole('button', { name: 'Delete flow' }));
		expect(saveFlows).not.toHaveBeenCalled();

		vi.stubGlobal(
			'confirm',
			vi.fn(() => true)
		);
		await user.click(screen.getByRole('button', { name: 'Delete flow' }));
		expect(await screen.findByText('Nope.')).toBeInTheDocument();
		vi.unstubAllGlobals();
	});

	test('Delete flow is disabled while the delete is being saved, and says when it throws', async () => {
		let fail: (error: Error) => void = () => undefined;
		const saveFlows = vi.fn(
			() =>
				new Promise<never>((_resolve, reject) => {
					fail = reject;
				})
		);
		const { user } = renderWithApp(
			<FlowEditor project={project} list={listOf(flowFixture('a', []))} flowId="a" {...handlers()} />,
			{ bridge: fakeBridge({ saveFlows }) }
		);

		vi.stubGlobal(
			'confirm',
			vi.fn(() => true)
		);
		await user.click(screen.getByRole('button', { name: 'Delete flow' }));
		expect(screen.getByRole('button', { name: 'Delete flow' })).toBeDisabled();

		await act(async () => fail(new Error('Disk full')));
		expect(await screen.findByText("Couldn't delete the flow: Disk full")).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Delete flow' })).toBeEnabled();
		vi.unstubAllGlobals();
	});

	test('keeps the typed values when an event arrives', async () => {
		const { bridge, user } = renderWithApp(
			<FlowEditor project={project} list={listOf()} flowId={null} {...handlers()} />
		);

		await user.type(screen.getByLabelText('Name'), 'Checkout');
		await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'done' }));

		expect(screen.getByLabelText('Name')).toHaveValue('Checkout');
	});
});
