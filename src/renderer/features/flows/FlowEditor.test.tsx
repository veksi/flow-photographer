import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, test, vi, type Mock } from 'vitest';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type {
	CaptureCompare,
	CaptureEntry,
	CaptureRecord,
	Flow,
	FlowList,
	OutdatedReport,
	ScreenAttempt,
} from '../../../shared/types.ts';
import { bestEffort } from '../capture/changeText.ts';
import { createQueryClient, keys } from '../../lib/queries.ts';
import { designLinkFixture, fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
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
	files: [],
	notes: '',
	screens,
});

const listOf = (...flows: Flow[]): FlowList => ({
	scannedAt: null,
	dismissed: [],
	conflicts: [],
	resolved: [],
	sharedFiles: [],
	flows,
});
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
				notes: '',
				state: 'active',
				screens: [
					{ id: 's1', name: 'A', kind: 'page', deleted: true },
					{ name: 'C', kind: 'page', deleted: false },
					{ id: 's2', name: 'B2', kind: 'page', deleted: false },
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

	test('screens deleted earlier are not in the rows, and are sent back as deleted', async () => {
		const gone = { ...screenFixture('s2', 'Gone'), deleted: true };
		const list = listOf(flowFixture('a', [screenFixture('s1', 'Here'), gone]));
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		expect(screenNames()).toEqual(['Here']);
		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			expect.objectContaining({
				screens: [
					{ id: 's1', name: 'Here', kind: 'page', deleted: false },
					{ id: 's2', name: 'Gone', kind: 'page', deleted: true },
				],
			}),
		]);
	});

	test('the editor sends only its own flow', async () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A')]), flowFixture('b', [screenFixture('s2', 'B')]));
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledTimes(1);
		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			{
				id: 'a',
				name: 'Flow a',
				start: '/a',
				notes: '',
				state: 'active',
				screens: [{ id: 's1', name: 'A', kind: 'page', deleted: false }],
			},
		]);
	});

	test('disables Move up on the first row and Move down on the last', () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A'), screenFixture('s2', 'B')]));

		renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		expect(screen.getAllByRole('button', { name: 'Move up' })[0]).toBeDisabled();
		expect(screen.getAllByRole('button', { name: 'Move down' })[1]).toBeDisabled();
		expect(screen.getAllByRole('button', { name: 'Move down' })[0]).toBeEnabled();
	});

	test('a new flow is sent alone, active, with the kind of each screen', async () => {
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
			{
				name: 'Checkout',
				start: '/cart',
				access: 'logged-in',
				notes: '',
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

	test('a save leaves the login setting out when the designer did not change it', async () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A')]));
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.type(screen.getByLabelText('Name'), ' 2');
		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		const [edit] = (bridge.saveFlows as Mock).mock.calls[0]?.[1] ?? [];

		expect(edit).toMatchObject({ id: 'a', name: 'Flow a 2' });
		expect(edit).not.toHaveProperty('access');
	});

	test('a login setting changed and changed back is left out too', async () => {
		const list = listOf(flowFixture('a', []));
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.click(screen.getByRole('radio', { name: 'Logged in' }));
		await user.click(screen.getByRole('radio', { name: 'Logged out' }));
		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect((bridge.saveFlows as Mock).mock.calls[0]?.[1][0]).not.toHaveProperty('access');
	});

	test('a new flow always sends its login setting', async () => {
		const { bridge, user } = renderWithApp(
			<FlowEditor project={project} list={listOf()} flowId={null} {...handlers()} />
		);

		await user.type(screen.getByLabelText('Name'), 'Checkout');
		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [expect.objectContaining({ access: 'unknown' })]);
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

	test("the editor shows a flow's notes and saves a change to them", async () => {
		const list = listOf({ ...flowFixture('a', [screenFixture('s1', 'A')]), notes: 'Old' });
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		const notes = screen.getByRole('textbox', { name: 'Notes for Claude' });

		expect(notes).toHaveValue('Old');
		expect(notes).toHaveAttribute('rows', '3');
		expect(notes).toHaveAttribute('maxlength', '2000');
		expect(
			screen.getByText('Sent to Claude with this flow. Never write a password, a code or a link here.')
		).toBeInTheDocument();

		await user.type(notes, ' new');
		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [expect.objectContaining({ id: 'a', notes: 'Old new' })]);
	});

	test('a save that changes nothing else sends the notes it opened with', async () => {
		const list = listOf({ ...flowFixture('a', [screenFixture('s1', 'A')]), notes: 'Keep me' });
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.type(screen.getByLabelText('Name'), ' 2');
		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			expect.objectContaining({ name: 'Flow a 2', notes: 'Keep me' }),
		]);
	});

	test('a notes error from the store shows under the field', async () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A')]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />, {
			bridge: fakeBridge({
				saveFlows: vi.fn(async () => ({ ok: false as const, errors: { '0.notes': 'Use at most 2000 characters.' } })),
			}),
		});

		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(await screen.findByText('Use at most 2000 characters.')).toBeInTheDocument();
		expect(screen.getByRole('textbox', { name: 'Notes for Claude' })).toHaveAccessibleDescription(
			/Use at most 2000 characters\./
		);
		expect(screen.queryByText("The flows couldn't be saved.")).not.toBeInTheDocument();
	});

	test('changed notes count as unsaved changes', async () => {
		const list = listOf({ ...flowFixture('a', [screenFixture('s1', 'A')]), notes: 'Old' });
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();

		await user.type(screen.getByRole('textbox', { name: 'Notes for Claude' }), '!');
		expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

		await user.type(screen.getByRole('textbox', { name: 'Notes for Claude' }), '{Backspace}');
		expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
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

	test('Delete flow asks first, then saves only this flow, marked deleted, and hands the list to onSaved', async () => {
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
			{ id: 'a', name: 'Flow a', start: '/a', state: 'deleted', screens: [] },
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

	test('the filter offers Deleted · N only when the flow has deleted screens', async () => {
		const gone = { ...screenFixture('s1', 'Gone'), deleted: true };
		const list = listOf(flowFixture('a', [gone, screenFixture('s2', 'B'), screenFixture('s3', 'C')]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		expect(screen.getByRole('radio', { name: 'Deleted · 1' })).toBeInTheDocument();
		await user.click(screen.getAllByRole('button', { name: 'Remove screen' })[0] as HTMLElement);
		expect(screen.getByRole('radio', { name: 'Deleted · 2' })).toBeInTheDocument();
	});

	test('a flow with no deleted screens has no Deleted choice', async () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A')]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		expect(screen.queryByRole('radio', { name: /^Deleted/ })).not.toBeInTheDocument();
		await user.click(screen.getByRole('button', { name: 'Remove screen' }));
		expect(screen.getByRole('radio', { name: 'Deleted · 1' })).toBeInTheDocument();
	});

	test('a screen added by hand and removed does not count as deleted', async () => {
		const { user } = renderWithApp(<FlowEditor project={project} list={listOf()} flowId={null} {...handlers()} />);

		await user.click(screen.getByRole('button', { name: 'Add screen' }));
		await user.click(screen.getByRole('button', { name: 'Remove screen' }));
		expect(screen.queryByRole('radio', { name: /^Deleted/ })).not.toBeInTheDocument();
	});

	test('Deleted lists the deleted screens with Restore, and a restored screen goes back to its place', async () => {
		const gone = { ...screenFixture('s2', 'y'), deleted: true };
		const list = listOf(flowFixture('a', [screenFixture('s1', 'x'), gone, screenFixture('s3', 'z')]));
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.click(screen.getByRole('radio', { name: 'Deleted · 1' }));

		const rows = screen.getAllByRole('listitem');

		expect(rows).toHaveLength(1);
		expect(within(rows[0] as HTMLElement).getByText('y')).toBeInTheDocument();
		expect(within(rows[0] as HTMLElement).getByRole('button', { name: 'Restore' })).toBeInTheDocument();
		expect(screen.queryByLabelText('Screen name')).not.toBeInTheDocument();
		expect(screen.queryByRole('radiogroup', { name: 'Page or state' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Move up' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Move down' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Remove screen' })).not.toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Restore' }));

		// The last deleted screen is back, so the filter returns to All.
		expect(screen.getByRole('radio', { name: 'All' })).toBeChecked();
		expect(screen.queryByRole('radio', { name: /^Deleted/ })).not.toBeInTheDocument();
		expect(screenNames()).toEqual(['x', 'y', 'z']);

		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			expect.objectContaining({
				screens: [
					{ id: 's1', name: 'x', kind: 'page', deleted: false },
					{ id: 's2', name: 'y', kind: 'page', deleted: false },
					{ id: 's3', name: 'z', kind: 'page', deleted: false },
				],
			}),
		]);
	});

	test('restoring one of several deleted screens stays under Deleted', async () => {
		const one = { ...screenFixture('s1', 'one'), deleted: true };
		const two = { ...screenFixture('s2', 'two'), deleted: true };
		const list = listOf(flowFixture('a', [one, two, screenFixture('s3', 'live')]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.click(screen.getByRole('radio', { name: 'Deleted · 2' }));
		await user.click(screen.getAllByRole('button', { name: 'Restore' })[0] as HTMLElement);

		expect(screen.getByRole('radio', { name: 'Deleted · 1' })).toBeChecked();
		expect(screen.getAllByRole('listitem')).toHaveLength(1);
		expect(screen.getByText('two')).toBeInTheDocument();
	});

	test('numbers count only the screens that are not deleted', () => {
		const gone = { ...screenFixture('s2', 'y'), deleted: true };
		const list = listOf(flowFixture('a', [screenFixture('s1', 'x'), gone, screenFixture('s3', 'z')]));

		renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		const rows = screen.getAllByRole('listitem');

		expect(rows).toHaveLength(2);
		expect(within(rows[0] as HTMLElement).getByText('1')).toBeInTheDocument();
		expect(within(rows[1] as HTMLElement).getByText('2')).toBeInTheDocument();
		expect(screen.getByText('2 screens · 2 pages · 0 states')).toBeInTheDocument();
	});

	test('Add screen and Move up and Move down are not offered under Deleted', async () => {
		const gone = { ...screenFixture('s2', 'y'), deleted: true };
		const list = listOf(flowFixture('a', [screenFixture('s1', 'x'), gone]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		expect(screen.getByRole('button', { name: 'Add screen' })).toBeInTheDocument();
		await user.click(screen.getByRole('radio', { name: 'Deleted · 1' }));
		expect(screen.queryByRole('button', { name: 'Add screen' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Move up' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Move down' })).not.toBeInTheDocument();
	});

	test('Showing X of N under Deleted compares with the deleted screens only', async () => {
		const one = { ...screenFixture('s1', 'one'), deleted: true };
		const two = { ...screenFixture('s2', 'two'), deleted: true };
		const list = listOf(flowFixture('a', [one, two, screenFixture('s3', 'live')]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.click(screen.getByRole('radio', { name: 'Deleted · 2' }));
		expect(screen.queryByText(/^Showing/)).not.toBeInTheDocument();
		await user.type(screen.getByLabelText('Filter screens'), 'one');
		expect(screen.getByText('Showing 1 of 2')).toBeInTheDocument();
	});

	test('a row edited and then removed does not stay in the list while the filter is unchanged', async () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A'), screenFixture('s2', 'B')]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.type(screen.getAllByLabelText('Screen name')[0] as HTMLElement, '!');
		await user.click(screen.getAllByRole('button', { name: 'Remove screen' })[0] as HTMLElement);

		expect(screenNames()).toEqual(['B']);
	});

	test('a deleted screen is not marked "Not found in last scan"', async () => {
		const lost = { ...screenFixture('s1', 'Gone'), missing: true, deleted: true };
		const list = listOf(flowFixture('a', [lost]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.click(screen.getByRole('radio', { name: 'Deleted · 1' }));
		expect(screen.queryByText('Not found in last scan')).not.toBeInTheDocument();
	});

	test('a removed screen goes back to its stored name and kind, in the rows and in the save', async () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A'), screenFixture('s2', 'B')]));
		const saveFlows = vi.fn(async () => ({ ok: true as const, list }));
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />, {
			bridge: fakeBridge({ saveFlows }),
		});

		const first = () => screen.getAllByLabelText('Screen name')[0] as HTMLElement;

		await user.clear(first());
		await user.click(
			within(screen.getAllByRole('radiogroup', { name: 'Page or state' })[0] as HTMLElement).getByRole('radio', {
				name: 'State',
			})
		);
		await user.click(screen.getAllByRole('button', { name: 'Remove screen' })[0] as HTMLElement);

		// Under Deleted it shows the stored name.
		await user.click(screen.getByRole('radio', { name: 'Deleted · 1' }));
		expect(within(screen.getByRole('listitem')).getByText('A')).toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			expect.objectContaining({
				screens: [
					{ id: 's1', name: 'A', kind: 'page', deleted: true },
					{ id: 's2', name: 'B', kind: 'page', deleted: false },
				],
			}),
		]);
	});

	test('a restored screen comes back with its stored name and kind', async () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A')]));
		const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		await user.type(screen.getByLabelText('Screen name'), ' edited');
		await user.click(screen.getByRole('button', { name: 'Remove screen' }));
		await user.click(screen.getByRole('radio', { name: 'Deleted · 1' }));
		await user.click(screen.getByRole('button', { name: 'Restore' }));

		expect(screenNames()).toEqual(['A']);
	});

	test('Move up and Move down step over a deleted row', async () => {
		const gone = { ...screenFixture('s2', 'y'), deleted: true };
		const list = listOf(flowFixture('a', [screenFixture('s1', 'x'), gone, screenFixture('s3', 'z')]));
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

		expect(screen.getAllByRole('button', { name: 'Move up' })[0]).toBeDisabled();
		expect(screen.getAllByRole('button', { name: 'Move down' })[1]).toBeDisabled();

		await user.click(screen.getAllByRole('button', { name: 'Move up' })[1] as HTMLElement);
		expect(screenNames()).toEqual(['z', 'x']);
		expect(screen.getAllByRole('button', { name: 'Move up' })[0]).toBeDisabled();
		expect(screen.getAllByRole('button', { name: 'Move down' })[1]).toBeDisabled();

		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			expect.objectContaining({
				screens: [
					{ id: 's3', name: 'z', kind: 'page', deleted: false },
					{ id: 's1', name: 'x', kind: 'page', deleted: false },
					{ id: 's2', name: 'y', kind: 'page', deleted: true },
				],
			}),
		]);
	});

	test('a refused save of a flow that is not first shows its error under Name', async () => {
		const list = listOf(flowFixture('a', []), flowFixture('b', []));
		const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="b" {...handlers()} />, {
			bridge: fakeBridge({
				saveFlows: vi.fn(async () => ({ ok: false as const, errors: { '0.name': 'Enter a name.' } })),
			}),
		});

		await user.click(screen.getByRole('button', { name: 'Save flow' }));

		const error = await screen.findByText('Enter a name.');

		expect(error.previousElementSibling).toBe(screen.getByLabelText('Name'));
		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [expect.objectContaining({ id: 'b' })]);
	});

	test('keeps the typed values when an event arrives', async () => {
		const { bridge, user } = renderWithApp(
			<FlowEditor project={project} list={listOf()} flowId={null} {...handlers()} />
		);

		await user.type(screen.getByLabelText('Name'), 'Checkout');
		await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'done' }));

		expect(screen.getByLabelText('Name')).toHaveValue('Checkout');
	});

	describe('Take this screen', () => {
		const list = listOf(flowFixture('a', [screenFixture('s1', 'A'), screenFixture('s2', 'B')]));
		const buttons = () => screen.queryAllByRole('button', { name: 'Take this screen' });

		test('a saved screen has the button, and it opens the sheet for that screen', async () => {
			const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

			expect(buttons()).toHaveLength(2);

			await user.click(buttons()[1] as HTMLElement);

			expect(screen.getByRole('dialog', { name: 'Take screenshots' })).toBeInTheDocument();
			expect(screen.getByText('1 flow · 1 screen × 1 variant = 1 screenshot')).toBeInTheDocument();

			await user.click(screen.getByRole('button', { name: 'Start' }));

			expect(bridge.startCapture).toHaveBeenCalledWith(
				'alpha',
				{ kind: 'screens', screens: [{ flowId: 'a', screenId: 's2' }] },
				{ widths: [1440], themes: ['light'], languages: [] },
				false
			);
			expect(screen.queryByRole('dialog', { name: 'Take screenshots' })).not.toBeInTheDocument();
		});

		test('a new row and a deleted row have none', async () => {
			const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

			await user.click(screen.getByRole('button', { name: 'Add screen' }));
			expect(screen.getAllByLabelText('Screen name')).toHaveLength(3);
			expect(buttons()).toHaveLength(2);

			await user.click(screen.getAllByRole('button', { name: 'Remove screen' })[0] as HTMLElement);

			// The removed screen is saved as deleted, so it is out of the list until restored.
			expect(buttons()).toHaveLength(1);
		});

		test('a flow that is not saved yet has none', async () => {
			const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId={null} {...handlers()} />);

			await user.click(screen.getByRole('button', { name: 'Add screen' }));

			expect(buttons()).toHaveLength(0);
		});

		test('a start that main refuses says why in the editor', async () => {
			const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

			(bridge.startCapture as Mock).mockImplementation(async () =>
				bridge.emitCapture({
					projectId: 'alpha',
					state: 'failed',
					message: 'Log in first: use the Log in card, then take the screenshots.',
				})
			);
			await user.click(buttons()[0] as HTMLElement);
			await user.click(screen.getByRole('button', { name: 'Start' }));

			expect(
				await screen.findByText('Log in first: use the Log in card, then take the screenshots.')
			).toBeInTheDocument();
		});

		test('a run that is going shows its progress with a Cancel that cancels it', async () => {
			const { bridge, user } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

			await act(async () =>
				bridge.emitCapture({ projectId: 'alpha', state: 'running', message: "Flow 1 of 1 · Reaching 'B'…" })
			);

			const progress = await screen.findByText("Flow 1 of 1 · Reaching 'B'…");

			await user.click(within(progress.parentElement as HTMLElement).getByRole('button', { name: 'Cancel' }));
			expect(bridge.cancelCapture).toHaveBeenCalled();
		});

		test('wait while a run is going', async () => {
			const { bridge } = renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />);

			await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'running' }));

			await waitFor(() => expect(buttons()[0]).toBeDisabled());
			expect(buttons()[1]).toBeDisabled();
		});
	});

	describe('Status pills', () => {
		const list = listOf(
			flowFixture('a', [
				screenFixture('s1', 'A'),
				screenFixture('s2', 'B'),
				screenFixture('s3', 'C'),
				screenFixture('s4', 'D'),
			])
		);
		const attempt = (overrides: Partial<ScreenAttempt>): ScreenAttempt => ({
			at: new Date(Date.now() - 3 * 60_000).toISOString(),
			outcome: 'taken',
			reason: null,
			tried: [],
			blockedWrites: false,
			...overrides,
		});
		const record: CaptureRecord = {
			version: 1,
			lastRun: null,
			screens: {
				[screenStoreKey('a', 's1')]: { captures: {}, last: attempt({ outcome: 'taken' }) },
				[screenStoreKey('a', 's2')]: { captures: {}, last: attempt({ outcome: 'couldnt', reason: 'No link found.' }) },
				[screenStoreKey('a', 's3')]: { captures: {}, last: attempt({ outcome: 'recipe-fixed' }) },
			},
		};
		const render = (own: CaptureRecord = record) =>
			renderWithApp(<FlowEditor project={project} list={list} flowId="a" {...handlers()} />, {
				bridge: fakeBridge({ getCaptures: vi.fn(async () => own) }),
			});
		/** The row of the screen with this name. */
		const rowOf = (name: string) =>
			within(
				screen
					.getAllByLabelText('Screen name')
					.find((input) => (input as HTMLInputElement).value === name)
					?.closest('li') as HTMLElement
			);

		test('each saved screen shows what the last run did to it', async () => {
			render();

			expect(await rowOf('A').findByText('Taken · 3 min ago')).toBeInTheDocument();
			expect(rowOf('B').getByText("Couldn't reach")).toBeInTheDocument();
			expect(rowOf('B').getByText('No link found.')).toBeInTheDocument();
			expect(rowOf('C').getByText('Recipe broke · Claude fixed it')).toBeInTheDocument();
			expect(rowOf('D').getByText('Not tried')).toBeInTheDocument();
		});

		test('a screen that was tried opens its viewer; one never tried has nothing to open', async () => {
			const { user } = render();

			await user.click(await rowOf('A').findByRole('button', { name: 'Taken · 3 min ago' }));

			expect(screen.getByRole('dialog', { name: 'A' })).toBeInTheDocument();

			await user.click(screen.getByRole('button', { name: 'Close' }));
			expect(screen.queryByRole('dialog', { name: 'A' })).not.toBeInTheDocument();

			await user.click(rowOf('B').getByRole('button', { name: "Couldn't reach" }));

			expect(screen.getByRole('dialog', { name: 'B' })).toBeInTheDocument();
			expect(rowOf('D').queryByRole('button', { name: 'Not tried' })).not.toBeInTheDocument();
		});

		test('a screen the designer added and has not saved has no pill', async () => {
			const { user } = render();

			await rowOf('A').findByText('Taken · 3 min ago');
			await user.click(screen.getByRole('button', { name: 'Add screen' }));

			const added = screen.getAllByLabelText('Screen name')[4]?.closest('li') as HTMLElement;

			expect(within(added).queryByText('Not tried')).not.toBeInTheDocument();
		});

		test('a flow that is not saved yet has no pills', async () => {
			const { user } = renderWithApp(<FlowEditor project={project} list={list} flowId={null} {...handlers()} />, {
				bridge: fakeBridge({ getCaptures: vi.fn(async () => record) }),
			});

			await user.click(screen.getByRole('button', { name: 'Add screen' }));

			expect(screen.queryByText('Not tried')).not.toBeInTheDocument();
		});
	});

	describe('Changed and outdated marks', () => {
		const list = listOf(
			flowFixture('offers', [
				screenFixture('new-offer', 'New offer'),
				screenFixture('offer-42', 'Offer 42'),
				screenFixture('offer-new', 'Offer new'),
			])
		);
		const entry = (compare: CaptureCompare): CaptureEntry => ({
			file: '/tmp/alpha/offers/default.png',
			takenAt: '2026-11-30T10:00:00.000Z',
			commit: 'abc1234',
			sha256: 'hash',
			width: 1440,
			height: 900,
			masked: { counts: { email: 0, iban: 0, phone: 0, card: 0, secret: 0 }, selectors: {}, invalid: [], areas: [] },
			previous: null,
			compare,
			diff: null,
		});
		const attempt: ScreenAttempt = {
			at: new Date(Date.now() - 3 * 60_000).toISOString(),
			outcome: 'taken',
			reason: null,
			tried: [],
			blockedWrites: false,
		};
		const captured = (compare: CaptureCompare) => ({ captures: { default: entry(compare) }, last: attempt });
		const record: CaptureRecord = {
			version: 1,
			lastRun: null,
			screens: {
				[screenStoreKey('offers', 'new-offer')]: captured({
					result: 'changed',
					changedShare: 0.04,
					sizeChanged: false,
					explanation: 'A row is new.',
				}),
				[screenStoreKey('offers', 'offer-42')]: captured({
					result: 'same',
					changedShare: 0,
					sizeChanged: false,
					explanation: null,
				}),
				[screenStoreKey('offers', 'offer-new')]: captured({
					result: 'new',
					changedShare: null,
					sizeChanged: false,
					explanation: null,
				}),
			},
		};
		const report: OutdatedReport = {
			commit: 'abc1234',
			notice: null,
			screens: {
				[screenStoreKey('offers', 'new-offer')]: { state: 'outdated', reason: 'src/pages/offers.tsx changed.' },
				[screenStoreKey('offers', 'offer-42')]: {
					state: 'cant-tell',
					reason: 'Refresh the flows to list the files behind this flow.',
				},
				[screenStoreKey('offers', 'offer-new')]: { state: 'maybe-outdated', reason: 'src/shared/api.ts changed.' },
			},
		};
		const render = (options: { client?: ReturnType<typeof createQueryClient> } = {}) =>
			renderWithApp(<FlowEditor project={project} list={list} flowId="offers" {...handlers()} />, {
				bridge: fakeBridge({
					getCaptures: vi.fn(async () => record),
					getOutdated: vi.fn(async () => report),
				}),
				...options,
			});
		const rowOf = (name: string) =>
			within(
				screen
					.getAllByLabelText('Screen name')
					.find((input) => (input as HTMLInputElement).value === name)
					?.closest('li') as HTMLElement
			);

		test('a changed screen shows its share, the explanation and an outdated mark with the best-effort note', async () => {
			render();

			const row = rowOf('New offer');

			expect(await row.findByRole('button', { name: 'Changed · 4%' })).toBeInTheDocument();
			expect(row.getByText('A row is new.')).toBeInTheDocument();

			// The title sits on the element around the pill.
			const title = (await row.findByText('Outdated')).closest('[title]')?.getAttribute('title') ?? '';

			expect(title).toMatch(/^src\/pages\/offers\.tsx changed\./);
			expect(title.endsWith(bestEffort)).toBe(true);
		});

		test('an unchanged screen has no changed pill, and Can’t tell is plain text with the reason as its title', async () => {
			render();

			const row = rowOf('Offer 42');
			const text = await row.findByText("Can't tell");

			expect(text).toHaveAttribute('title', 'Refresh the flows to list the files behind this flow.');
			expect(row.queryByRole('button', { name: /^Changed/ })).not.toBeInTheDocument();
		});

		test('a new screen is maybe outdated and has no New pill', async () => {
			render();

			const row = rowOf('Offer new');

			expect(await row.findByText('Maybe outdated')).toBeInTheDocument();
			expect(row.queryByText('New')).not.toBeInTheDocument();
			expect(row.queryByRole('button', { name: /^Changed/ })).not.toBeInTheDocument();
		});

		test('the changed pill opens the screen’s viewer', async () => {
			const { user } = render();

			await user.click(await rowOf('New offer').findByRole('button', { name: 'Changed · 4%' }));

			// The before and after, not the screenshot's viewer.
			expect(screen.getByRole('dialog', { name: 'New offer' })).toBeInTheDocument();
			expect(screen.getByRole('radiogroup', { name: 'View' })).toBeInTheDocument();
		});

		test('the status opens the screenshot’s viewer, not the before and after', async () => {
			const { user } = render();

			await user.click(await rowOf('New offer').findByRole('button', { name: /^Taken/ }));

			expect(screen.getByRole('dialog', { name: 'New offer' })).toBeInTheDocument();
			expect(screen.queryByRole('radiogroup', { name: 'View' })).not.toBeInTheDocument();
		});

		test('a report already cached is used without asking again', async () => {
			const client = createQueryClient();

			client.setQueryData(keys.outdated('alpha'), report);

			const { bridge } = render({ client });

			expect(await rowOf('New offer').findByText('Outdated')).toBeInTheDocument();
			await screen.findByText('A row is new.');
			expect(bridge.getOutdated).not.toHaveBeenCalled();
		});

		test('with nothing cached the editor asks once', async () => {
			const { bridge } = render();

			expect(await rowOf('New offer').findByText('Outdated')).toBeInTheDocument();
			expect(bridge.getOutdated).toHaveBeenCalledTimes(1);
			expect(bridge.getOutdated).toHaveBeenCalledWith('alpha');
		});
	});
});

describe('FlowEditor design actions', () => {
	const flow = flowFixture('offers', [screenFixture('summary', 'Summary'), screenFixture('list', 'List')]);
	const entry = {
		file: '/tmp/alpha/offers/default.png',
		takenAt: '2026-11-30T10:00:00.000Z',
		commit: 'abc1234',
		sha256: 'hash',
		width: 1440,
		height: 900,
		masked: { counts: { email: 0, iban: 0, phone: 0, card: 0, secret: 0 }, selectors: {}, invalid: [], areas: [] },
		previous: null,
		compare: null,
		diff: null,
	} satisfies CaptureEntry;
	// The project takes one variant, so its capture is named `default`.
	const record: CaptureRecord = {
		version: 1,
		lastRun: null,
		screens: {
			[screenStoreKey('offers', 'summary')]: { captures: { default: entry }, last: null },
			[screenStoreKey('offers', 'list')]: { captures: { default: entry }, last: null },
		},
	};
	const render = (list = listOf(flow)) =>
		renderWithApp(<FlowEditor project={project} list={list} flowId="offers" {...handlers()} />, {
			bridge: fakeBridge({
				getDesignLinks: vi.fn(async () => ({ [screenStoreKey('offers', 'summary')]: designLinkFixture })),
				getCaptures: vi.fn(async () => record),
			}),
		});
	const rowOf = (name: string) =>
		within(
			screen
				.getAllByLabelText('Screen name')
				.find((input) => (input as HTMLInputElement).value === name)
				?.closest('li') as HTMLElement
		);

	test('only the linked screen with a capture has Compare with design; every saved row has the menu', async () => {
		render();

		expect(await rowOf('Summary').findByRole('button', { name: 'Compare with design' })).toBeInTheDocument();
		expect(rowOf('List').queryByRole('button', { name: 'Compare with design' })).not.toBeInTheDocument();
		expect(screen.getAllByRole('button', { name: 'More actions' })).toHaveLength(2);
	});

	test('a new row and a deleted row have no menu', async () => {
		const { user } = render(
			listOf(flowFixture('offers', [...flow.screens, { ...screenFixture('gone', 'Gone'), deleted: true }]))
		);

		await user.click(screen.getByRole('button', { name: 'Add screen' }));
		expect(screen.getAllByLabelText('Screen name')).toHaveLength(3);
		expect(screen.getAllByRole('button', { name: 'More actions' })).toHaveLength(2);

		await user.click(screen.getByRole('radio', { name: /Deleted/ }));
		expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument();
	});

	test('Compare with design opens the review of that screen, and closing it leaves the editor as it was', async () => {
		const { bridge, user } = render();

		await user.click(await rowOf('Summary').findByRole('button', { name: 'Compare with design' }));

		expect(await screen.findByRole('dialog', { name: 'Summary' })).toBeInTheDocument();
		expect(bridge.getDesignReview).toHaveBeenCalledWith('alpha', 'offers', 'summary');
		expect(bridge.startDesignReview).not.toHaveBeenCalled();

		await user.click(screen.getByRole('button', { name: 'Close' }));

		expect(screen.queryByRole('dialog', { name: 'Summary' })).not.toBeInTheDocument();
	});

	test('an ignored flow offers no menu', () => {
		render(listOf({ ...flow, state: 'ignored' }));

		expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument();
	});
});
