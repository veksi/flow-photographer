import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Conflict, Flow, FlowList } from '../../../shared/types.ts';
import { keys } from '../../lib/queries.ts';
import { emptyFlows, fakeBridge, projectFixture, type FakeBridge } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { ProjectPage } from '../projects/ProjectPage.tsx';

const now = new Date('2026-11-27T10:00:00.000Z');
const threeDaysAgo = '2026-11-24T10:00:00.000Z';

const screenOf = (id: string, name: string, overrides: Partial<Flow['screens'][number]> = {}) => ({
	id,
	name,
	kind: 'page' as const,
	origin: 'scan' as const,
	edited: false,
	missing: false,
	deleted: false,
	...overrides,
});

const flowOf = (id: string, name: string, start: string, overrides: Partial<Flow> = {}): Flow => ({
	id,
	name,
	start,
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
	screens: [],
	...overrides,
});

const sign = flowOf('sign', 'Contract signing', '/contracts/1/sign', {
	state: 'deleted',
	hiddenAt: threeDaysAgo,
	screens: [screenOf('sign-form', 'Form'), screenOf('sign-done', 'Done', { kind: 'state' })],
});
const checkout = flowOf('checkout', 'Checkout', '/checkout', {
	screens: [screenOf('card', 'Card payment', { deleted: true }), screenOf('cart', 'Cart')],
});

const names = ['Form', 'Review', 'Sign', 'Confirm', 'Receipt', 'Email'];
const flowConflict: Conflict = {
	id: 'flow:signature',
	kind: 'flow',
	hiddenId: 'sign',
	reason: 'The route moved.',
	from: 'claude',
	item: {
		id: 'signature',
		name: 'Sign the contract',
		start: '/contracts/1/signature',
		access: 'logged-out',
		screens: names.map((name, index) => ({ name, kind: index < 3 ? ('page' as const) : ('state' as const) })),
	},
};
const screenConflict: Conflict = {
	id: 'screen:checkout:card-payment',
	kind: 'screen',
	flowId: 'checkout',
	hiddenId: 'card',
	reason: 'Same name',
	from: 'app',
	item: { name: 'Pay by card', kind: 'state' },
};

const listOf = (flows: Flow[], ...conflicts: Conflict[]): FlowList => ({ ...emptyFlows, flows, conflicts });
const withBoth = listOf([sign, checkout], flowConflict, screenConflict);
const withScreen = listOf([sign, checkout], screenConflict);

function renderPage(list: FlowList, overrides: Partial<FakeBridge> = {}) {
	return renderWithApp(<ProjectPage project={projectFixture()} onEdit={() => {}} onEditFlow={() => {}} />, {
		bridge: fakeBridge({ getFlows: vi.fn(async () => list), ...overrides }),
	});
}

/** The page with the review open: the dialog, once the banner has shown. */
async function openReview(list: FlowList, overrides: Partial<FakeBridge> = {}) {
	const rendered = renderPage(list, overrides);

	await rendered.user.click(await screen.findByRole('button', { name: 'Review' }));

	return { ...rendered, dialog: within(screen.getByRole('dialog')) };
}

beforeEach(() => {
	vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
	vi.setSystemTime(now);
});

afterEach(() => {
	vi.useRealTimers();
});

describe('the possible-duplicates banner', () => {
	test('counts the pending duplicates and opens the review', async () => {
		const { user } = renderPage(withBoth);

		expect(await screen.findByRole('status')).toHaveTextContent(
			'2 possible duplicates from the last scan are waiting for you.'
		);
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Review' }));

		expect(screen.getByRole('dialog', { name: 'Which one should stay?' })).toBeInTheDocument();
	});

	test('reads in the singular with one duplicate', async () => {
		renderPage(withScreen);

		expect(await screen.findByRole('status')).toHaveTextContent(
			'1 possible duplicate from the last scan is waiting for you.'
		);
	});

	test('is not there without pending duplicates', async () => {
		renderPage(listOf([sign, checkout]));

		await screen.findByText('Checkout');

		expect(screen.queryByRole('status')).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Review' })).not.toBeInTheDocument();
	});

	test('skips a conflict whose hidden item is not in the list', async () => {
		const orphans: Conflict[] = [
			{ ...flowConflict, id: 'gone-flow', hiddenId: 'nowhere' },
			{ ...screenConflict, id: 'gone-screen', hiddenId: 'nowhere' },
			{ ...screenConflict, id: 'gone-parent', flowId: 'nowhere' },
		];

		renderPage(listOf([sign, checkout], ...orphans, screenConflict));

		expect(await screen.findByRole('status')).toHaveTextContent('1 possible duplicate');
	});
});

describe('the possible-duplicates modal', () => {
	test('opens by itself when a scan ends with duplicates, not when the page is just opened', async () => {
		const reloaded = vi.fn(async () => withBoth);
		const getFlows = vi.fn(async () => listOf([sign, checkout]));
		const { bridge, client } = renderPage(listOf([sign, checkout]), { getFlows });

		await screen.findByText('Checkout');
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

		getFlows.mockImplementation(reloaded);
		await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'done', message: 'Found 2 flows.' }));

		expect(await screen.findByRole('dialog', { name: 'Which one should stay?' })).toBeInTheDocument();
		expect(client.getQueryData(keys.flows('alpha'))).toEqual(withBoth);
	});

	test('stays closed on a page opened after a scan that finished earlier', async () => {
		const { client, rerender } = renderPage(withBoth);

		await screen.findByRole('button', { name: 'Review' });
		act(() => client.setQueryData(keys.scan('alpha'), { projectId: 'alpha', state: 'done' }));
		expect(await screen.findByRole('dialog')).toBeInTheDocument();

		// Leaving the project and coming back: the page starts again, and the scan state is still `done`.
		rerender(<ProjectPage key="again" project={projectFixture()} onEdit={() => {}} onEditFlow={() => {}} />);

		expect(await screen.findByRole('button', { name: 'Review' })).toBeInTheDocument();
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	});

	test('shows one conflict: both cards, the reason, and the new one selected', async () => {
		const { dialog } = await openReview(withBoth);

		expect(dialog.getByText('Duplicate 1 of 2')).toBeInTheDocument();
		expect(dialog.getByRole('heading', { name: 'Which one should stay?' })).toBeInTheDocument();
		expect(
			dialog.getByText(
				'The last scan found a flow that looks like one you deleted. Select the one to keep. The app remembers your choice for later scans.'
			)
		).toBeInTheDocument();
		expect(dialog.getByText('Why Claude flagged it: The route moved.')).toBeInTheDocument();

		const [fresh, old] = dialog.getAllByRole('radio');

		expect(fresh).toHaveAttribute('aria-checked', 'true');
		expect(old).toHaveAttribute('aria-checked', 'false');

		const fresher = within(fresh as HTMLElement);

		expect(fresher.getByText('New from the scan')).toBeInTheDocument();
		expect(fresher.getByText('Sign the contract')).toBeInTheDocument();
		expect(fresher.getByText('/contracts/1/signature')).toBeInTheDocument();
		expect(fresher.getByText('6 screens')).toBeInTheDocument();
		for (const name of names.slice(0, 4)) expect(fresher.getByText(name)).toBeInTheDocument();
		expect(fresher.queryByText('Receipt')).not.toBeInTheDocument();
		expect(fresher.getByText('+2 more')).toBeInTheDocument();
		expect(fresher.getByText('Adds it as an active flow. The deleted one stays deleted.')).toBeInTheDocument();

		const older = within(old as HTMLElement);

		expect(older.getByText('Deleted 3 days ago')).toBeInTheDocument();
		expect(older.getByText('Contract signing')).toBeInTheDocument();
		expect(older.getByText('/contracts/1/sign')).toBeInTheDocument();
		expect(older.getByText('2 screens')).toBeInTheDocument();
		expect(older.getByText('1 page · 1 state')).toBeInTheDocument();
		expect(older.getByText('Keeps your list as it is. The new one is dropped.')).toBeInTheDocument();
		expect(dialog.getByText('Keeps: Sign the contract')).toBeInTheDocument();
	});

	test('arrow keys move the choice between the cards', async () => {
		const { user, dialog } = await openReview(withBoth);
		const [fresh, old] = dialog.getAllByRole('radio');

		(fresh as HTMLElement).focus();
		await user.keyboard('{ArrowRight}');

		expect(old).toHaveAttribute('aria-checked', 'true');
		expect(old).toHaveFocus();
		expect(dialog.getByText('Keeps: Contract signing')).toBeInTheDocument();

		await user.keyboard('{ArrowLeft}');

		expect(fresh).toHaveAttribute('aria-checked', 'true');
	});

	test('selecting the old card and pressing Select drops the new one, then shows the next conflict', async () => {
		const resolveConflict = vi.fn(async () => withScreen);
		const { bridge, client, user, dialog } = await openReview(withBoth, { resolveConflict });

		await user.click(dialog.getAllByRole('radio')[1] as HTMLElement);

		expect(dialog.getByText('Keeps: Contract signing')).toBeInTheDocument();

		await user.click(dialog.getByRole('button', { name: 'Select' }));

		expect(bridge.resolveConflict).toHaveBeenCalledWith('alpha', 'flow:signature', 'old');
		expect(await dialog.findByText('Duplicate 2 of 2')).toBeInTheDocument();
		expect(dialog.queryByText('Duplicate 1 of 1')).not.toBeInTheDocument();
		expect(client.getQueryData(keys.flows('alpha'))).toEqual(withScreen);
		expect(dialog.getByText('Keeps: Pay by card')).toBeInTheDocument();
	});

	test('after Select, focus moves to the selected card of the next conflict', async () => {
		const resolveConflict = vi.fn(async () => withScreen);
		const { user, dialog } = await openReview(withBoth, { resolveConflict });

		await user.click(dialog.getAllByRole('radio')[1] as HTMLElement);
		await user.click(dialog.getByRole('button', { name: 'Select' }));
		await dialog.findByText('Duplicate 2 of 2');

		expect(dialog.getAllByRole('radio')[0]).toHaveAttribute('aria-checked', 'true');
		expect(dialog.getAllByRole('radio')[0]).toHaveFocus();
	});

	test("Select with the new card sends 'new', and the modal closes after the last conflict", async () => {
		const resolveConflict = vi.fn(async () => listOf([sign, checkout]));
		const { bridge, user, dialog } = await openReview(withScreen, { resolveConflict });

		await user.click(dialog.getByRole('button', { name: 'Select' }));

		expect(bridge.resolveConflict).toHaveBeenCalledWith('alpha', 'screen:checkout:card-payment', 'new');
		await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
		expect(screen.queryByRole('status')).not.toBeInTheDocument();
	});

	test("a screen conflict says screen, shows Page or State, and the app's own reason", async () => {
		const { dialog } = await openReview(withScreen);

		expect(dialog.getByText(/^The last scan found a screen that looks like one you deleted\./)).toBeInTheDocument();
		expect(dialog.getByText('Why it was flagged: Same name')).toBeInTheDocument();

		const [fresh, old] = dialog.getAllByRole('radio').map((radio) => within(radio));

		expect(fresh?.getByText('New from the scan')).toBeInTheDocument();
		expect(fresh?.getByText('Pay by card')).toBeInTheDocument();
		expect(fresh?.getByText('State')).toBeInTheDocument();
		expect(fresh?.getByText('Adds it to the flow. The deleted one stays deleted.')).toBeInTheDocument();
		expect(old?.getByText('Deleted')).toBeInTheDocument();
		expect(old?.getByText('Card payment')).toBeInTheDocument();
		expect(old?.getByText('Page')).toBeInTheDocument();
	});

	test('an ignored flow reads ignored', async () => {
		const ignored = { ...sign, state: 'ignored' as const };
		const { dialog } = await openReview(listOf([ignored, checkout], flowConflict));

		expect(dialog.getByText(/found a flow that looks like one you ignored\./)).toBeInTheDocument();

		const [fresh, old] = dialog.getAllByRole('radio').map((radio) => within(radio));

		expect(old?.getByText('Ignored 3 days ago')).toBeInTheDocument();
		expect(fresh?.getByText('Adds it as an active flow. The ignored one stays ignored.')).toBeInTheDocument();
	});

	test('Decide later closes without deciding, and the banner stays', async () => {
		const { bridge, user, dialog } = await openReview(withBoth);

		await user.click(dialog.getByRole('button', { name: 'Decide later' }));

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(bridge.resolveConflict).not.toHaveBeenCalled();
		expect(screen.getByRole('status')).toHaveTextContent('2 possible duplicates');
	});

	test('Escape closes without deciding, and the banner stays', async () => {
		const { bridge } = await openReview(withBoth);

		fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));

		await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
		expect(bridge.resolveConflict).not.toHaveBeenCalled();
		expect(screen.getByRole('status')).toHaveTextContent('2 possible duplicates');
	});

	test('a click on the backdrop closes, a click inside does not', async () => {
		const { user, dialog } = await openReview(withBoth);

		await user.click(dialog.getByRole('heading', { name: 'Which one should stay?' }));

		expect(screen.getByRole('dialog')).toBeInTheDocument();

		await user.click(screen.getByRole('dialog'));

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	});

	test('a failed Select says why and keeps the dialog open', async () => {
		const resolveConflict = vi.fn(async () => {
			throw new Error('The list is locked.');
		});
		const { user, dialog } = await openReview(withBoth, { resolveConflict });

		await user.click(dialog.getByRole('button', { name: 'Select' }));

		expect(await dialog.findByText("Couldn't save your choice: The list is locked.")).toBeInTheDocument();
		expect(dialog.getByText('Duplicate 1 of 2')).toBeInTheDocument();
		expect(dialog.getByRole('button', { name: 'Select' })).toBeEnabled();
	});
});
