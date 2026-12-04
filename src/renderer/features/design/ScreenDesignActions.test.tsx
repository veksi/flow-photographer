import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type { CaptureEntry, CaptureRecord, Variants } from '../../../shared/types.ts';
import { designLinkFixture, fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { ScreenDesignActions } from './ScreenDesignActions.tsx';

const variants: Variants = { widths: [1440], themes: ['light'], languages: [] };
const project = projectFixture({ variants });
const key = screenStoreKey('offers', 'summary');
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
// A single variant is named `default`.
const record: CaptureRecord = {
	version: 1,
	lastRun: null,
	screens: { [key]: { captures: { default: entry }, last: null } },
};

function setup(options: { linked?: boolean; captured?: boolean } = {}) {
	const onCompare = vi.fn();
	const result = renderWithApp(
		<ScreenDesignActions project={project} flowId="offers" screenId="summary" onCompare={onCompare} />,
		{
			bridge: fakeBridge({
				getDesignLinks: vi.fn(async () => (options.linked ? { [key]: designLinkFixture } : {})),
				getCaptures: vi.fn(async () =>
					options.captured ? record : { version: 1 as const, screens: {}, lastRun: null }
				),
			}),
		}
	);

	return { ...result, onCompare };
}

const menuButton = () => screen.getByRole('button', { name: 'More actions' });

describe('ScreenDesignActions', () => {
	test('without a link shows only the menu button, and nothing about designs until the menu opens', async () => {
		const { bridge, container, user } = setup({ captured: true });

		await waitFor(() => expect(bridge.getDesignLinks).toHaveBeenCalled());
		await waitFor(() => expect(bridge.getCaptures).toHaveBeenCalled());

		expect(menuButton()).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Compare with design' })).not.toBeInTheDocument();
		expect(container.textContent).not.toMatch(/design|figma/i);
		expect(screen.queryByLabelText(/design|figma/i)).not.toBeInTheDocument();

		await user.click(menuButton());

		expect(screen.getByRole('menuitem', { name: 'Link design frame…' })).toBeInTheDocument();
		expect(screen.queryByRole('menuitem', { name: 'Unlink design frame' })).not.toBeInTheDocument();
	});

	test('links a frame: the typed text goes to main, a refusal stays under the field, success closes and refetches', async () => {
		const { bridge, user } = setup();

		vi.mocked(bridge.linkDesign).mockResolvedValueOnce({ ok: false, error: 'That is not a Figma link.' });

		await user.click(menuButton());
		await user.click(screen.getByRole('menuitem', { name: 'Link design frame…' }));

		const dialog = screen.getByRole('dialog', { name: 'Link design frame' });

		expect(dialog).toHaveTextContent('Right-click the frame in Figma, Copy link to selection.');

		const field = screen.getByLabelText('Figma link');

		expect(field).toHaveValue('');

		await user.type(field, 'nonsense');
		await user.click(screen.getByRole('button', { name: 'Save' }));

		expect(bridge.linkDesign).toHaveBeenCalledWith('alpha', 'offers', 'summary', 'nonsense');
		expect(await screen.findByText('That is not a Figma link.')).toBeInTheDocument();
		expect(screen.getByRole('dialog', { name: 'Link design frame' })).toBeInTheDocument();

		const loads = vi.mocked(bridge.getDesignLinks).mock.calls.length;

		await user.clear(field);
		await user.type(field, designLinkFixture.url);
		await user.click(screen.getByRole('button', { name: 'Save' }));

		await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
		expect(bridge.linkDesign).toHaveBeenLastCalledWith('alpha', 'offers', 'summary', designLinkFixture.url);
		await waitFor(() => expect(vi.mocked(bridge.getDesignLinks).mock.calls.length).toBeGreaterThan(loads));
	});

	test('Enter in the field saves, and Cancel and Escape close without a call', async () => {
		const { bridge, user } = setup();

		await user.click(menuButton());
		await user.click(screen.getByRole('menuitem', { name: 'Link design frame…' }));
		await user.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

		await user.click(menuButton());
		await user.click(screen.getByRole('menuitem', { name: 'Link design frame…' }));
		fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(bridge.linkDesign).not.toHaveBeenCalled();

		await user.click(menuButton());
		await user.click(screen.getByRole('menuitem', { name: 'Link design frame…' }));
		await user.type(screen.getByLabelText('Figma link'), 'x{Enter}');
		expect(bridge.linkDesign).toHaveBeenCalledWith('alpha', 'offers', 'summary', 'x');
	});

	test('a click on the backdrop closes the link dialog without a call', async () => {
		const { bridge, user } = setup();

		await user.click(menuButton());
		await user.click(screen.getByRole('menuitem', { name: 'Link design frame…' }));
		fireEvent.mouseDown(screen.getByRole('dialog'));
		fireEvent.click(screen.getByRole('dialog'));

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(bridge.linkDesign).not.toHaveBeenCalled();
	});

	test('linked with a capture: Compare with design, the current link in the field, and Unlink', async () => {
		const { bridge, onCompare, user } = setup({ linked: true, captured: true });

		await user.click(await screen.findByRole('button', { name: 'Compare with design' }));
		expect(onCompare).toHaveBeenCalledOnce();

		await user.click(menuButton());
		await user.click(screen.getByRole('menuitem', { name: 'Link design frame…' }));
		expect(screen.getByLabelText('Figma link')).toHaveValue(designLinkFixture.url);
		await user.click(screen.getByRole('button', { name: 'Cancel' }));

		const loads = vi.mocked(bridge.getDesignLinks).mock.calls.length;

		await user.click(menuButton());
		await user.click(screen.getByRole('menuitem', { name: 'Unlink design frame' }));

		expect(bridge.unlinkDesign).toHaveBeenCalledWith('alpha', 'offers', 'summary');
		await waitFor(() => expect(vi.mocked(bridge.getDesignLinks).mock.calls.length).toBeGreaterThan(loads));
	});

	test('a failed unlink says so in an alert, keeps the link, and clears on the next menu action', async () => {
		const { bridge, user } = setup({ linked: true, captured: true });

		vi.mocked(bridge.unlinkDesign).mockRejectedValueOnce(new Error('disk full'));
		await screen.findByRole('button', { name: 'Compare with design' });

		await user.click(menuButton());
		await user.click(screen.getByRole('menuitem', { name: 'Unlink design frame' }));

		expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't unlink the design frame: disk full");
		expect(screen.getByRole('button', { name: 'Compare with design' })).toBeInTheDocument();

		await user.click(menuButton());
		await user.click(screen.getByRole('menuitem', { name: 'Link design frame…' }));
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	test('linked without a capture has no compare button', async () => {
		const { bridge } = setup({ linked: true, captured: false });

		await waitFor(() => expect(bridge.getDesignLinks).toHaveBeenCalled());
		await waitFor(() => expect(bridge.getCaptures).toHaveBeenCalled());

		expect(screen.queryByRole('button', { name: 'Compare with design' })).not.toBeInTheDocument();
		expect(menuButton()).toBeInTheDocument();
	});
});

test('menu: Open in Figma only for a placed screen', async () => {
	const placed = renderWithApp(
		<ScreenDesignActions project={project} flowId="offers" screenId="summary" onCompare={vi.fn()} />,
		{ bridge: fakeBridge({ getFigmaFrames: vi.fn(async () => ({ [key]: ['default'] })) }) }
	);

	await waitFor(() => expect(placed.bridge.getFigmaFrames).toHaveBeenCalledWith('alpha'));
	await placed.user.click(menuButton());
	await placed.user.click(await screen.findByRole('menuitem', { name: 'Open in Figma' }));

	expect(placed.bridge.openFigmaFrame).toHaveBeenCalledWith('alpha', 'offers', 'summary', null);
	placed.unmount();

	const other = renderWithApp(
		<ScreenDesignActions project={project} flowId="offers" screenId="summary" onCompare={vi.fn()} />,
		{
			bridge: fakeBridge({ getFigmaFrames: vi.fn(async () => ({ [screenStoreKey('offers', 'other')]: ['default'] })) }),
		}
	);

	await waitFor(() => expect(other.bridge.getFigmaFrames).toHaveBeenCalled());
	await other.user.click(menuButton());

	expect(screen.getByRole('menuitem', { name: 'Link design frame…' })).toBeInTheDocument();
	expect(screen.queryByRole('menuitem', { name: 'Open in Figma' })).not.toBeInTheDocument();
});

test('menu: says so when Figma could not be opened', async () => {
	const { user } = renderWithApp(
		<ScreenDesignActions project={project} flowId="offers" screenId="summary" onCompare={vi.fn()} />,
		{
			bridge: fakeBridge({
				getFigmaFrames: vi.fn(async () => ({ [key]: ['default'] })),
				openFigmaFrame: vi.fn(async () => false),
			}),
		}
	);

	await user.click(menuButton());
	await user.click(await screen.findByRole('menuitem', { name: 'Open in Figma' }));

	expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't open the frame in Figma.");
});
