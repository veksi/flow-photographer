import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { DesignReviewView, Screen, StoredDesignReview } from '../../../shared/types.ts';
import { designLinkFixture, fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { DesignReviewModal } from './DesignReviewModal.tsx';

// The canvas itself is tested with `ImageCanvas`; here it shows what it was given.
vi.mock('../../ui/ImageCanvas.tsx', () => ({
	ImageCanvas: ({
		bytes,
		label,
		areas,
		focus,
	}: {
		bytes: Uint8Array;
		label: string;
		areas?: unknown[];
		focus?: number | null;
	}) => (
		<canvas
			role="img"
			aria-label={label}
			data-bytes={Array.from(bytes).join(',')}
			data-areas={JSON.stringify(areas ?? [])}
			data-focus={focus === null || focus === undefined ? '' : String(focus)}
		/>
	),
}));

const project = projectFixture();
const summary: Screen = {
	id: 'summary',
	name: 'Summary',
	kind: 'page',
	origin: 'scan',
	edited: false,
	missing: false,
	deleted: false,
};
const image = new Uint8Array([1, 2, 3]);
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const stored = (overrides: Partial<StoredDesignReview['result']> = {}): StoredDesignReview => ({
	result: {
		summary: 'The cards are tighter than in the design.',
		differences: [
			{
				area: { x: 10, y: 20, width: 300, height: 40 },
				kind: 'spacing',
				note: 'The gap under the title is 8 px, not 16.',
			},
			{ area: { x: 40, y: 900, width: 200, height: 60 }, kind: 'missing', note: 'The Share button is not there.' },
		],
		frame: { width: 1440, height: 1024 },
		...overrides,
	},
	sha256: 'hash',
	variant: 'default',
	fileKey: designLinkFixture.fileKey,
	nodeId: designLinkFixture.nodeId,
	at: minutesAgo(3),
});
const view = (overrides: Partial<DesignReviewView> = {}): DesignReviewView => ({
	link: designLinkFixture,
	review: null,
	stale: false,
	variant: 'default',
	image,
	...overrides,
});

function setup(shown: DesignReviewView, onClose = vi.fn()) {
	const result = renderWithApp(
		<DesignReviewModal project={project} flowId="offers" screen={summary} onClose={onClose} />,
		{
			bridge: fakeBridge({ getDesignReview: vi.fn(async () => shown) }),
		}
	);

	return { ...result, onClose };
}

const running = { projectId: 'alpha', flowId: 'offers', screenId: 'summary', state: 'running' as const };

afterEach(() => {
	vi.restoreAllMocks();
});

describe('DesignReviewModal', () => {
	test('nothing stored: the screenshot and one button, no run', async () => {
		const { bridge, user } = setup(view());

		expect(await screen.findByRole('heading', { name: 'Summary' })).toBeInTheDocument();
		expect(await screen.findByRole('img', { name: 'Summary' })).toHaveAttribute('data-bytes', '1,2,3');
		expect(screen.getByText('Uses Claude tokens.')).toBeInTheDocument();
		expect(bridge.startDesignReview).not.toHaveBeenCalled();

		await user.click(screen.getByRole('button', { name: 'Compare with design' }));

		expect(bridge.startDesignReview).toHaveBeenCalledTimes(1);
		expect(bridge.startDesignReview).toHaveBeenCalledWith('alpha', 'offers', 'summary');
	});

	test('while it runs: what Claude is doing, Cancel, and a disabled compare button; another screen changes nothing', async () => {
		const { bridge, user } = setup(view());

		await screen.findByRole('img', { name: 'Summary' });
		await act(async () => bridge.emitDesignReview({ ...running, screenId: 'list' }));

		expect(screen.queryByText('Claude is comparing with the design…')).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Compare with design' })).toBeEnabled();

		await act(async () => bridge.emitDesignReview(running));

		expect(await screen.findByText('Claude is comparing with the design…')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Compare with design' })).toBeDisabled();

		await user.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(bridge.cancelDesignReview).toHaveBeenCalledTimes(1);
	});

	test('the button is disabled the moment it is clicked, before main says anything', async () => {
		const { bridge, user } = setup(view());

		vi.mocked(bridge.startDesignReview).mockImplementation(() => new Promise(() => {}));
		await user.click(await screen.findByRole('button', { name: 'Compare with design' }));

		expect(screen.getByRole('button', { name: 'Compare with design' })).toBeDisabled();
		expect(screen.getByText('Claude is comparing with the design…')).toBeInTheDocument();
	});

	test('a start main refuses shows the reason and brings the button back', async () => {
		const { bridge, user } = setup(view());

		vi.mocked(bridge.startDesignReview).mockRejectedValue(new Error('Another comparison is running.'));
		await user.click(await screen.findByRole('button', { name: 'Compare with design' }));

		expect(await screen.findByText(/Another comparison is running\./)).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Compare with design' })).toBeEnabled();
	});

	test('a stored comparison shows at once, with numbered areas and notes, and the way to compare again', async () => {
		const { bridge } = setup(view({ review: stored() }));
		const canvas = await screen.findByRole('img', { name: 'Summary' });

		expect(JSON.parse(canvas.getAttribute('data-areas') ?? '[]')).toEqual([
			{ x: 10, y: 20, width: 300, height: 40, label: '1' },
			{ x: 40, y: 900, width: 200, height: 60, label: '2' },
		]);

		const items = within(screen.getByRole('list')).getAllByRole('listitem');

		expect(items).toHaveLength(2);
		expect(items[0]).toHaveTextContent('1');
		expect(items[0]).toHaveTextContent('Spacing');
		expect(items[0]).toHaveTextContent('The gap under the title is 8 px, not 16.');
		expect(items[1]).toHaveTextContent('2');
		expect(items[1]).toHaveTextContent('Missing');
		expect(items[1]).toHaveTextContent('The Share button is not there.');
		expect(screen.getByText('The cards are tighter than in the design.')).toBeInTheDocument();
		expect(screen.getByText('Compared 3 min ago')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Compare again' })).toBeEnabled();
		expect(screen.queryByRole('button', { name: 'Compare with design' })).not.toBeInTheDocument();
		expect(screen.queryByText('The screenshot changed since this comparison')).not.toBeInTheDocument();
		expect(bridge.startDesignReview).not.toHaveBeenCalled();
	});

	test('a note scrolls to its area: clicking it focuses that area on the canvas', async () => {
		const { user } = setup(view({ review: stored() }));
		const canvas = await screen.findByRole('img', { name: 'Summary' });

		expect(canvas).toHaveAttribute('data-focus', '');

		await user.click(screen.getByRole('button', { name: /The Share button is not there\./ }));

		expect(canvas).toHaveAttribute('data-focus', '1');

		await user.click(screen.getByRole('button', { name: /The gap under the title/ }));

		expect(canvas).toHaveAttribute('data-focus', '0');
	});

	test('stale: says the screenshot changed, next to Compare again', async () => {
		setup(view({ review: stored(), stale: true }));

		expect(await screen.findByText('The screenshot changed since this comparison')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Compare again' })).toBeInTheDocument();
	});

	test('no differences: says so, with no list', async () => {
		setup(view({ review: stored({ summary: 'It matches.', differences: [] }) }));

		expect(await screen.findByText('No differences found.')).toBeInTheDocument();
		expect(screen.getByText('It matches.')).toBeInTheDocument();
		expect(screen.queryByRole('list')).not.toBeInTheDocument();
	});

	test('a failed event: its message as text in the error colour, and the button is back', async () => {
		const { bridge } = setup(view());

		await screen.findByRole('img', { name: 'Summary' });
		await act(async () => bridge.emitDesignReview(running));
		await act(async () =>
			bridge.emitDesignReview({
				...running,
				state: 'failed',
				message: 'Connect Figma to Claude: claude.ai, Settings, Connectors',
			})
		);

		const message = await screen.findByText('Connect Figma to Claude: claude.ai, Settings, Connectors');

		expect(message).toHaveClass('text-bad-fg');
		expect(screen.getByRole('button', { name: 'Compare with design' })).toBeEnabled();
		expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
	});

	test('a cancelled event brings the button back without a message', async () => {
		const { bridge } = setup(view());

		await screen.findByRole('img', { name: 'Summary' });
		await act(async () => bridge.emitDesignReview(running));
		await act(async () => bridge.emitDesignReview({ ...running, state: 'cancelled' }));

		await waitFor(() => expect(screen.getByRole('button', { name: 'Compare with design' })).toBeEnabled());
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	test('done reads the review again, so the new comparison shows', async () => {
		const { bridge } = setup(view());

		await screen.findByRole('img', { name: 'Summary' });
		vi.mocked(bridge.getDesignReview).mockResolvedValue(view({ review: stored() }));
		await act(async () => bridge.emitDesignReview({ ...running, state: 'done' }));

		expect(await screen.findByText('Compared 3 min ago')).toBeInTheDocument();
		expect(bridge.getDesignReview).toHaveBeenCalledTimes(2);
	});

	test('Open in Figma opens the checked link through main, and the modal has no link and no img', async () => {
		const open = vi.spyOn(window, 'open').mockReturnValue(null);
		const { container, user } = setup(view({ review: stored() }));

		await screen.findByRole('img', { name: 'Summary' });
		await user.click(screen.getByRole('button', { name: 'Open in Figma' }));

		expect(open).toHaveBeenCalledTimes(1);
		expect(open).toHaveBeenCalledWith(designLinkFixture.url, '_blank');
		expect(container.querySelector('a[href]')).toBeNull();
		expect(document.querySelector('a[href]')).toBeNull();
		expect(document.querySelector('img')).toBeNull();
	});

	test('a stored link that is not a Figma address has no Open in Figma button', async () => {
		setup(view({ link: { ...designLinkFixture, url: 'https://example.com/design/x' }, review: stored() }));

		await screen.findByRole('img', { name: 'Summary' });

		expect(screen.queryByRole('button', { name: 'Open in Figma' })).not.toBeInTheDocument();
	});

	test('no picture: says so, with no canvas', async () => {
		setup(view({ image: null, variant: null }));

		expect(await screen.findByText("Couldn't show this picture.")).toBeInTheDocument();
		expect(screen.queryByRole('img')).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Compare with design' })).toBeDisabled();
	});

	test('no link: says there is no frame, and offers no comparison', async () => {
		setup(view({ link: null }));

		expect(await screen.findByText('This screen has no design frame linked.')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Compare with design' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Open in Figma' })).not.toBeInTheDocument();
	});

	test('a read that fails says so', async () => {
		const bridge = fakeBridge({
			getDesignReview: vi.fn(async () => {
				throw new Error('disk gone');
			}),
		});

		renderWithApp(<DesignReviewModal project={project} flowId="offers" screen={summary} onClose={() => {}} />, {
			bridge,
		});

		expect(await screen.findByText(/Couldn't read the comparison: .*disk gone/)).toBeInTheDocument();
	});

	test('Escape, the backdrop and Close close it; a click inside does not; a running comparison is not cancelled', async () => {
		const { bridge, onClose, user } = setup(view());

		await screen.findByRole('img', { name: 'Summary' });
		await act(async () => bridge.emitDesignReview(running));

		const dialog = screen.getByRole('dialog', { hidden: true });

		fireEvent.click(screen.getByRole('heading', { name: 'Summary' }));
		expect(onClose).not.toHaveBeenCalled();

		fireEvent.mouseDown(dialog);
		fireEvent.click(dialog);
		expect(onClose).toHaveBeenCalledTimes(1);

		expect(fireEvent(dialog, new Event('cancel', { cancelable: true }))).toBe(false);
		expect(onClose).toHaveBeenCalledTimes(2);

		await user.click(screen.getByRole('button', { name: 'Close' }));

		expect(onClose).toHaveBeenCalledTimes(3);
		expect(bridge.cancelDesignReview).not.toHaveBeenCalled();
	});

	test('reopened while a run goes on, it shows the run', async () => {
		const { bridge, unmount, client } = setup(view());

		await screen.findByRole('img', { name: 'Summary' });
		await act(async () => bridge.emitDesignReview(running));
		unmount();

		renderWithApp(<DesignReviewModal project={project} flowId="offers" screen={summary} onClose={() => {}} />, {
			bridge,
			client,
		});

		expect(await screen.findByText('Claude is comparing with the design…')).toBeInTheDocument();
		await waitFor(() => expect(screen.getByRole('button', { name: 'Compare with design' })).toBeDisabled());
	});
});

test('a running comparison shows what it has used of Claude', async () => {
	const { bridge } = setup(view());

	await screen.findByRole('img', { name: 'Summary' });
	await act(async () => bridge.emitDesignReview(running));
	await act(async () =>
		bridge.emitUsage({
			runId: 'run-1',
			job: 'review',
			projectId: 'alpha',
			tokens: 84_000,
			share: 1.6,
			plan: null,
			done: false,
		})
	);

	expect(await screen.findByText('84k tokens · 2% of 5-hour limit')).toBeInTheDocument();
});

test('a comparison the app stopped says why, not as an error', async () => {
	const { bridge } = setup(view());
	const why = 'Your Claude use rose by 41% of the 5-hour limit during this run, so it was stopped.';

	await screen.findByRole('img', { name: 'Summary' });
	await act(async () => bridge.emitDesignReview(running));
	await act(async () => bridge.emitDesignReview({ ...running, state: 'cancelled', message: why }));

	expect(await screen.findByText(why)).not.toHaveClass('text-bad-fg');
	expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	await waitFor(() => expect(screen.getByRole('button', { name: 'Compare with design' })).toBeEnabled());
});
