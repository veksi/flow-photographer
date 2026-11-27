import { act, screen } from '@testing-library/react';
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
		await user.click(screen.getByRole('button', { name: 'Save' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			{
				id: 'a',
				name: 'Flow a',
				start: '/a',
				access: 'logged-out',
				screens: [
					{ name: 'C', kind: 'page' },
					{ id: 's2', name: 'B2', kind: 'page' },
				],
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
		expect(screen.getByLabelText('Login')).toHaveValue('unknown');
		await user.type(screen.getByLabelText('Name'), 'Checkout');
		await user.clear(screen.getByLabelText('Starts at (path)'));
		await user.type(screen.getByLabelText('Starts at (path)'), '  /cart ');
		await user.selectOptions(screen.getByLabelText('Login'), 'Logged in');
		await user.click(screen.getByRole('button', { name: 'Add screen' }));
		await user.type(screen.getByLabelText('Screen name'), 'Cart');
		await user.selectOptions(screen.getByLabelText('Page or state'), 'State');
		await user.click(screen.getByRole('button', { name: 'Save' }));

		expect(bridge.saveFlows).toHaveBeenCalledWith('alpha', [
			{ id: 'a', name: 'Flow a', start: '/a', access: 'logged-out', screens: [] },
			{ name: 'Checkout', start: '/cart', access: 'logged-in', screens: [{ name: 'Cart', kind: 'state' }] },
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
		await user.click(screen.getByRole('button', { name: 'Save' }));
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

		await user.click(screen.getByRole('button', { name: 'Save' }));

		const error = await screen.findByText('Give the flow a name.');

		expect(error.previousElementSibling).toBe(screen.getByLabelText('Name'));
		expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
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

		await user.click(screen.getByRole('button', { name: 'Save' }));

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

		await user.click(screen.getByRole('button', { name: 'Save' }));
		expect(await screen.findByText('Elsewhere.')).toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Save' }));
		expect(await screen.findByText('Disk full')).toBeInTheDocument();
		expect(screen.queryByText('Elsewhere.')).not.toBeInTheDocument();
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
