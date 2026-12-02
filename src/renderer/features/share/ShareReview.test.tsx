import { QueryObserver } from '@tanstack/react-query';
import { act, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ShareDifference } from '../../../shared/types.ts';
import { keys } from '../../lib/queries.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { ShareReview } from './ShareReview.tsx';

const addressId = '["setting","testAddress"]';
const flowId = '["flow","offers"]';
const screenId = '["screen","offers","empty"]';

const differences: ShareDifference[] = [
	{
		id: addressId,
		group: 'project',
		kind: 'changed',
		label: 'Test address',
		context: null,
		mine: { title: 'Test address', lines: ['https://alpha.example.com'] },
		theirs: { title: 'Test address', lines: ['https://staging.example.com'] },
	},
	{
		id: flowId,
		group: 'flows',
		kind: 'changed',
		label: 'Flow',
		context: null,
		mine: { title: 'Create an offer', lines: ['Starts at /offers', 'Logged in', 'Active'] },
		theirs: { title: 'Offers list', lines: ['Starts at /offers', 'Logged in', 'Ignored'] },
	},
	{
		id: screenId,
		group: 'flows',
		kind: 'new',
		label: 'Screen',
		context: 'Create an offer',
		mine: null,
		theirs: { title: 'Empty', lines: ['Page'] },
	},
];

function setup(bridge = fakeBridge()) {
	const onDone = vi.fn();
	const onCancel = vi.fn();
	const view = renderWithApp(
		<ShareReview
			projectId="alpha"
			text="flowphoto:1:abc"
			differences={differences}
			onDone={onDone}
			onCancel={onCancel}
		/>,
		{ bridge }
	);

	return { ...view, onDone, onCancel };
}

const group = (name: string) => screen.getByRole('radiogroup', { name });
const radio = (groupName: string, side: 'Mine' | 'Theirs') =>
	within(group(groupName)).getByRole('radio', { name: new RegExp(`^${side}`) });

describe('ShareReview', () => {
	it('lists the differences by group with the summary, Mine checked and new items added', () => {
		setup();

		expect(screen.getByRole('heading', { name: 'Project settings' })).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: 'Flows' })).toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'Recipes and design links' })).not.toBeInTheDocument();
		expect(screen.getByText('2 differences · 1 new item')).toBeInTheDocument();
		expect(radio('Test address', 'Mine')).toHaveAttribute('aria-checked', 'true');
		expect(radio('Test address', 'Theirs')).toHaveAttribute('aria-checked', 'false');
		expect(radio('Flow', 'Mine')).toHaveAttribute('aria-checked', 'true');
		expect(within(radio('Flow', 'Theirs')).getByText('Offers list')).toBeInTheDocument();
		expect(screen.getByRole('switch', { name: 'Add Screen Empty in Create an offer' })).toHaveAttribute(
			'aria-checked',
			'true'
		);
	});

	it('moves between Mine and Theirs with the arrow keys', async () => {
		const { user } = setup();

		radio('Test address', 'Mine').focus();
		await user.keyboard('{ArrowRight}');
		expect(radio('Test address', 'Theirs')).toHaveAttribute('aria-checked', 'true');
		expect(radio('Test address', 'Theirs')).toHaveFocus();
		await user.keyboard('{ArrowLeft}');
		expect(radio('Test address', 'Mine')).toHaveAttribute('aria-checked', 'true');
	});

	it('sets every difference with the shortcuts, and leaves Add as it is', async () => {
		const { user } = setup();

		await user.click(screen.getByRole('switch', { name: /^Add Screen Empty/ }));
		await user.click(screen.getByRole('button', { name: 'Use theirs for all' }));
		expect(radio('Test address', 'Theirs')).toHaveAttribute('aria-checked', 'true');
		expect(radio('Flow', 'Theirs')).toHaveAttribute('aria-checked', 'true');
		expect(screen.getByRole('switch', { name: /^Add Screen Empty/ })).toHaveAttribute('aria-checked', 'false');

		await user.click(screen.getByRole('button', { name: 'Keep mine for all' }));
		expect(radio('Test address', 'Mine')).toHaveAttribute('aria-checked', 'true');
		expect(radio('Flow', 'Mine')).toHaveAttribute('aria-checked', 'true');
	});

	it('sends exactly the choices on Apply', async () => {
		const { bridge, user, onDone } = setup();

		await user.click(radio('Test address', 'Theirs'));
		await user.click(screen.getByRole('switch', { name: /^Add Screen Empty/ }));
		await user.click(screen.getByRole('button', { name: 'Apply' }));

		expect(bridge.applyShareChoices).toHaveBeenCalledWith('alpha', 'flowphoto:1:abc', {
			[addressId]: 'theirs',
			[flowId]: 'mine',
			[screenId]: 'skip',
		});
		expect(onDone).toHaveBeenCalledWith({ ok: true, project: projectFixture(), loggedOut: false });
	});

	it('keeps the choices and shows an error from Apply', async () => {
		const bridge = fakeBridge({
			applyShareChoices: vi.fn(async () => ({ ok: false as const, error: 'Wait for the scan to finish.' })),
		});
		const { user, onDone } = setup(bridge);

		await user.click(radio('Test address', 'Theirs'));
		await user.click(screen.getByRole('button', { name: 'Apply' }));

		expect(await screen.findByRole('status')).toHaveTextContent('Wait for the scan to finish.');
		expect(radio('Test address', 'Theirs')).toHaveAttribute('aria-checked', 'true');
		expect(onDone).not.toHaveBeenCalled();
	});

	it('a failed Update mine reads the project again', async () => {
		const bridge = fakeBridge({
			applyShareChoices: vi.fn(async () => ({ ok: false as const, error: 'Saved the flows, but not the recipes.' })),
		});
		const { user, client } = setup(bridge);

		// The project's page is behind the dialog and still shows its flows.
		const page = new QueryObserver(client, { queryKey: keys.flows('alpha'), queryFn: () => bridge.getFlows('alpha') });
		const stop = page.subscribe(() => {});

		await vi.waitFor(() => expect(bridge.getFlows).toHaveBeenCalledTimes(1));
		await user.click(screen.getByRole('button', { name: 'Apply' }));
		await screen.findByRole('status');

		await vi.waitFor(() => expect(bridge.getFlows).toHaveBeenCalledTimes(2));
		stop();
	});

	it('writes nothing on Cancel', async () => {
		const { bridge, user, onCancel } = setup();

		await user.click(screen.getByRole('button', { name: 'Cancel' }));
		await act(async () => {});
		expect(onCancel).toHaveBeenCalledOnce();
		expect(bridge.applyShareChoices).not.toHaveBeenCalled();
	});
});
