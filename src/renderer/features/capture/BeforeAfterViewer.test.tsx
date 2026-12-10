import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type { CaptureCompare, CaptureEntry, CaptureRecord, Flow, Project, Screen } from '../../../shared/types.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { BeforeAfterViewer } from './BeforeAfterViewer.tsx';

const screenOf: Screen = {
	id: 'new-offer',
	name: 'New offer',
	kind: 'page',
	origin: 'scan',
	edited: false,
	missing: false,
	deleted: false,
};
const flow: Flow = {
	id: 'offers',
	name: 'Offers',
	start: '/offers',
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
	screens: [screenOf],
};
const project: Project = projectFixture({ variants: { widths: [1440, 390], themes: ['light'], languages: [] } });

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const entry = (
	variant: string,
	width: number,
	height: number,
	previousHeight: number,
	compare: CaptureCompare,
	diff: string | null
): CaptureEntry => ({
	file: `/tmp/alpha/offers/01-new-offer/${variant}.png`,
	takenAt: minutesAgo(3),
	commit: 'abc1234def5678',
	sha256: `hash-${variant}`,
	width,
	height,
	masked: { counts: { email: 0, iban: 0, phone: 0, card: 0, secret: 0 }, selectors: {}, invalid: [], areas: [] },
	previous: {
		file: `/tmp/alpha/offers/01-new-offer/${variant}.previous.png`,
		takenAt: minutesAgo(60),
		commit: '0123456789abcd',
		sha256: `old-${variant}`,
		width,
		height: previousHeight,
		masked: { counts: { email: 0, iban: 0, phone: 0, card: 0, secret: 0 }, selectors: {}, invalid: [], areas: [] },
	},
	compare,
	diff,
});
const recordOf = (explanation: string | null = 'A row is new.'): CaptureRecord => ({
	version: 1,
	lastRun: null,
	screens: {
		[screenStoreKey('offers', 'new-offer')]: {
			captures: {
				'1440': entry(
					'1440',
					1440,
					2100,
					2100,
					{ result: 'changed', changedShare: 0.04, sizeChanged: false, explanation },
					'/tmp/diff/1440.png'
				),
				'390': entry(
					'390',
					1440,
					2380,
					2100,
					{ result: 'changed', changedShare: null, sizeChanged: true, explanation: null },
					null
				),
			},
			last: null,
		},
	},
});

const bitmap = () => ({ width: 1440, height: 2100, close: vi.fn() });

afterEach(() => {
	// Before the stubs go, so a canvas still loading doesn't reach the real getContext.
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function open(record = recordOf()) {
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
		drawImage: vi.fn(),
		strokeRect: vi.fn(),
		fillText: vi.fn(),
	} as unknown as CanvasRenderingContext2D);
	vi.stubGlobal(
		'createImageBitmap',
		vi.fn(async () => bitmap())
	);

	const onClose = vi.fn();
	const view = renderWithApp(
		<BeforeAfterViewer project={project} flow={flow} screen={screenOf} record={record} onClose={onClose} />,
		{ bridge: fakeBridge({ getCaptureImage: vi.fn(async () => new Uint8Array([1, 2])) }) }
	);

	return { ...view, onClose };
}

const picked = (group: string) =>
	screen
		.getAllByRole('radio')
		.filter((radio) => radio.closest('[role="radiogroup"]')?.getAttribute('aria-label') === group)
		.find((radio) => radio.getAttribute('aria-checked') === 'true')?.textContent;

describe('BeforeAfterViewer', () => {
	test('opens on the most changed variant, side by side', async () => {
		const { bridge } = open();

		expect(await screen.findByRole('dialog', { name: 'New offer' })).toBeInTheDocument();
		expect(screen.getByRole('radio', { name: '1440' })).toBeInTheDocument();
		expect(picked('Variant')).toBe('390');
		expect(screen.getByRole('radiogroup', { name: 'View' })).toBeInTheDocument();
		expect(screen.getByRole('radio', { name: 'Slider' })).toBeInTheDocument();
		expect(screen.getByRole('radio', { name: 'Difference' })).toBeInTheDocument();
		expect(picked('View')).toBe('Side by side');

		const before = await screen.findByRole('img', { name: 'Before' });
		const after = await screen.findByRole('img', { name: 'After' });

		// One scroll for both.
		expect(before.closest('.overflow-auto')).not.toBeNull();
		expect(before.closest('.overflow-auto')).toBe(after.closest('.overflow-auto'));
		expect(bridge.getCaptureImage).toHaveBeenCalledWith('alpha', 'offers', 'new-offer', '390', 'previous');
		expect(bridge.getCaptureImage).toHaveBeenCalledWith('alpha', 'offers', 'new-offer', '390', 'current');
		expect(document.querySelector('img')).toBeNull();
	});

	test('the size change is said in words', async () => {
		const { bridge, user } = open();

		expect(await screen.findByText('Size changed: 1440×2100 → 1440×2380')).toBeInTheDocument();
		await user.click(screen.getByRole('radio', { name: 'Difference' }));

		expect(screen.getByText('No difference image: the size changed.')).toBeInTheDocument();
		expect(bridge.getCaptureImage).not.toHaveBeenCalledWith(
			expect.anything(),
			expect.anything(),
			expect.anything(),
			expect.anything(),
			'diff'
		);
	});

	test('slider: a range from the middle clips the After layer', async () => {
		const { user } = open();

		await user.click(screen.getByRole('radio', { name: '1440' }));
		await user.click(screen.getByRole('radio', { name: 'Slider' }));

		const range = screen.getByRole('slider', { name: 'Slider position' });

		expect(range).toHaveValue('50');

		const after = await screen.findByRole('img', { name: 'After' });

		fireEvent.change(range, { target: { value: '30' } });
		// jsdom writes the zeros as 0px; the page sets inset(0 70% 0 0).
		expect((after.closest('[data-layer]') as HTMLElement).style.clipPath).toBe('inset(0px 70% 0px 0px)');
		expect(screen.getByRole('img', { name: 'Before' }).closest('.overflow-auto')).toBe(after.closest('.overflow-auto'));
	});

	test('difference shows the difference image', async () => {
		const { bridge, user } = open();

		await user.click(screen.getByRole('radio', { name: '1440' }));
		await user.click(screen.getByRole('radio', { name: 'Difference' }));

		expect(await screen.findByRole('img', { name: 'Difference' })).toBeInTheDocument();
		expect(bridge.getCaptureImage).toHaveBeenCalledWith('alpha', 'offers', 'new-offer', '1440', 'diff');
	});

	test('the explanation and the share show', async () => {
		const { user } = open();

		await user.click(screen.getByRole('radio', { name: '1440' }));

		expect(screen.getByText('A row is new.')).toBeInTheDocument();
		expect(screen.getByText('4% of the screen changed')).toBeInTheDocument();
		expect(screen.getByText('Taken 3 min ago')).toBeInTheDocument();
	});

	test('a "Not explained" line shows as it is', async () => {
		const { user } = open(recordOf('Not explained (limit of 20 per run).'));

		await user.click(screen.getByRole('radio', { name: '1440' }));

		expect(screen.getByText('Not explained (limit of 20 per run).')).toBeInTheDocument();
	});

	test('Escape closes it', async () => {
		const { onClose } = open();

		fireEvent(await screen.findByRole('dialog', { name: 'New offer' }), new Event('cancel', { cancelable: true }));

		await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
	});
});
