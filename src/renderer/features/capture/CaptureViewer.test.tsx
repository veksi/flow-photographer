import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { handSentences } from '../../../shared/by-hand.ts';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type {
	CaptureEntry,
	CaptureRecord,
	Flow,
	Project,
	RecipeBook,
	RecipeStep,
	Screen,
	ScreenAttempt,
	ScreenCaptures,
} from '../../../shared/types.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { CaptureViewer } from './CaptureViewer.tsx';

// The canvas itself is tested with `ImageCanvas`; here it shows what it was given.
vi.mock('../../ui/ImageCanvas.tsx', () => ({
	ImageCanvas: ({ bytes, label, areas }: { bytes: Uint8Array; label: string; areas?: unknown[] }) => (
		<canvas
			role="img"
			aria-label={label}
			data-bytes={Array.from(bytes).join(',')}
			data-areas={JSON.stringify(areas ?? [])}
		/>
	),
}));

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
const project: Project = projectFixture({
	variants: { widths: [1440, 390], themes: ['light'], languages: [] },
});

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const areas = [
	{ x: 10, y: 20, width: 30, height: 40 },
	{ x: 50, y: 60, width: 70, height: 80 },
];
const entry = (overrides: Partial<CaptureEntry> = {}): CaptureEntry => ({
	file: '/tmp/alpha/offers/01-new-offer/1440.png',
	takenAt: minutesAgo(3),
	commit: 'abc1234def5678',
	sha256: 'hash',
	width: 1440,
	height: 2100,
	masked: { counts: { email: 2, iban: 0, phone: 0, card: 0, secret: 0 }, selectors: {}, invalid: [], areas },
	previous: null,
	compare: null,
	diff: null,
	...overrides,
});
const attempt = (overrides: Partial<ScreenAttempt> = {}): ScreenAttempt => ({
	at: minutesAgo(3),
	outcome: 'taken',
	reason: null,
	tried: [],
	blockedWrites: false,
	...overrides,
});
const recordOf = (own: ScreenCaptures): CaptureRecord => ({
	version: 1,
	lastRun: null,
	screens: { [screenStoreKey('offers', 'new-offer')]: own },
});
const takenRecord = recordOf({
	captures: { '1440': entry(), '390': entry({ sha256: 'hash-390', width: 390, height: 800 }) },
	last: attempt(),
});
const recipes: RecipeBook = {
	version: 1,
	screens: {
		[screenStoreKey('offers', 'new-offer')]: {
			recipe: {
				steps: [
					{ do: 'open', value: '/offers' },
					{ do: 'click', target: { testId: 'new-offer' } },
				],
				end: { path: '/offers/new', status: 200, heading: 'new offer' },
				language: null,
				savedAt: minutesAgo(10),
				broken: null,
			},
			byVariant: {},
		},
	},
};

function open(overrides: Parameters<typeof fakeBridge>[0] = {}, own: Project = project) {
	const onClose = vi.fn();
	const view = renderWithApp(<CaptureViewer project={own} flow={flow} screen={screenOf} onClose={onClose} />, {
		bridge: fakeBridge({
			getCaptures: vi.fn(async () => takenRecord),
			getRecipes: vi.fn(async () => recipes),
			getCaptureImage: vi.fn(async (_p, _f, _s, variant) => new Uint8Array([variant === '1440' ? 1 : 2])),
			...overrides,
		}),
	});

	return { ...view, onClose };
}

describe('CaptureViewer', () => {
	test("is a dialog named by the screen, with the flow's name over it", async () => {
		open();

		const dialog = await screen.findByRole('dialog', { name: 'New offer' });

		expect(within(dialog).getByRole('heading', { name: 'New offer' })).toBeInTheDocument();
		expect(within(dialog).getByText('Offers')).toBeInTheDocument();
	});

	test('shows the first variant, then the one picked', async () => {
		const { bridge, user } = open();

		const canvas = await screen.findByRole('img', { name: 'New offer, 1440' });

		expect(canvas).toHaveAttribute('data-bytes', '1');
		expect(bridge.getCaptureImage).toHaveBeenCalledWith('alpha', 'offers', 'new-offer', '1440', 'current');

		await user.click(screen.getByRole('radio', { name: '390' }));

		expect(await screen.findByRole('img', { name: 'New offer, 390' })).toHaveAttribute('data-bytes', '2');
		expect(bridge.getCaptureImage).toHaveBeenCalledWith('alpha', 'offers', 'new-offer', '390', 'current');
	});

	test('has no variant switch when the project has one variant', async () => {
		open(
			{ getCaptures: vi.fn(async () => recordOf({ captures: { default: entry() }, last: attempt() })) },
			projectFixture()
		);

		await screen.findByRole('img', { name: 'New offer' });

		expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
	});

	test('says when it was taken and from which commit', async () => {
		open();

		expect(await screen.findByText('Taken 3 min ago')).toBeInTheDocument();
		expect(screen.getByText('Commit abc1234')).toBeInTheDocument();
	});

	test('leaves the commit out when the app repo is not a git repo', async () => {
		open({
			getCaptures: vi.fn(async () => recordOf({ captures: { '1440': entry({ commit: null }) }, last: attempt() })),
		});

		await screen.findByText('Taken 3 min ago');

		expect(screen.queryByText(/Commit/)).not.toBeInTheDocument();
	});

	test('outlines the covered areas only while Show covered areas is on', async () => {
		const { user } = open();

		const canvas = await screen.findByRole('img', { name: 'New offer, 1440' });

		expect(canvas).toHaveAttribute('data-areas', '[]');

		await user.click(screen.getByRole('checkbox', { name: 'Show covered areas' }));

		expect(JSON.parse(canvas.getAttribute('data-areas') ?? '')).toEqual([
			{ ...areas[0], label: '1' },
			{ ...areas[1], label: '2' },
		]);

		await user.click(screen.getByRole('checkbox', { name: 'Show covered areas' }));

		expect(canvas).toHaveAttribute('data-areas', '[]');
	});

	test('lists the recipe in plain words, and clears it', async () => {
		const { bridge, user } = open({ clearRecipe: vi.fn(async () => ({ version: 1 as const, screens: {} })) });

		const steps = within(await screen.findByRole('list', { name: 'Recipe' })).getAllByRole('listitem');

		expect(steps.map((step) => step.textContent)).toEqual(['Open /offers', 'Click test id "new-offer"']);

		await user.click(screen.getByRole('button', { name: 'Clear recipe' }));

		expect(bridge.clearRecipe).toHaveBeenCalledWith('alpha', 'offers', 'new-offer');
		expect(await screen.findByText('Cleared. Claude reaches this screen afresh next time.')).toBeInTheDocument();
		expect(screen.queryByRole('list', { name: 'Recipe' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Clear recipe' })).not.toBeInTheDocument();
	});

	test('says so when clearing the recipe fails, and keeps the recipe', async () => {
		const { user } = open({
			clearRecipe: vi.fn(async () => {
				throw new Error('disk full');
			}),
		});

		await user.click(await screen.findByRole('button', { name: 'Clear recipe' }));

		expect(await screen.findByText("Couldn't clear the recipe: disk full")).toBeInTheDocument();
		expect(screen.getByRole('list', { name: 'Recipe' })).toBeInTheDocument();
	});

	test('says so when there is no recipe yet', async () => {
		open({ getRecipes: vi.fn(async () => ({ version: 1 as const, screens: {} })) });

		expect(await screen.findByText('No recipe yet. Claude finds this screen on the next run.')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Clear recipe' })).not.toBeInTheDocument();
	});

	test("shows why a screen couldn't be reached and the steps Claude tried, with no canvas", async () => {
		open({
			getCaptures: vi.fn(async () =>
				recordOf({
					captures: {},
					last: attempt({
						outcome: 'couldnt',
						reason: 'No link found.',
						tried: [
							{ tool: 'open', detail: '/offers', refused: null },
							{ tool: 'click', detail: 'e4 button "Pay"', refused: 'Submitting forms is not allowed.' },
						],
					}),
				})
			),
		});

		expect(await screen.findByText('No link found.')).toBeInTheDocument();

		const tried = within(screen.getByRole('list', { name: 'Steps Claude tried' })).getAllByRole('listitem');

		expect(tried.map((step) => step.textContent)).toEqual([
			'open /offers',
			'click e4 button "Pay"Refused: Submitting forms is not allowed.',
		]);
		expect(screen.getByText('Steps Claude tried')).toBeInTheDocument();
		expect(screen.queryByRole('img')).not.toBeInTheDocument();
		expect(screen.queryByRole('checkbox', { name: 'Show covered areas' })).not.toBeInTheDocument();
	});

	test('says so when a variant has no picture', async () => {
		open({ getCaptureImage: vi.fn(async () => null) });

		expect(await screen.findByText('There is no picture saved for this variant.')).toBeInTheDocument();
	});

	test('says so when the picture could not be read', async () => {
		open({
			getCaptureImage: vi.fn(async () => {
				throw new Error('gone');
			}),
		});

		expect(await screen.findByText("Couldn't read the picture: gone")).toBeInTheDocument();
	});

	test('closes with the button, Escape and a click on the backdrop', async () => {
		const { onClose, user } = open();

		const dialog = await screen.findByRole('dialog', { name: 'New offer' });

		await user.click(screen.getByRole('button', { name: 'Close' }));
		expect(onClose).toHaveBeenCalledTimes(1);

		fireEvent(dialog, new Event('cancel', { cancelable: true }));
		expect(onClose).toHaveBeenCalledTimes(2);

		await user.click(dialog);
		expect(onClose).toHaveBeenCalledTimes(3);

		await user.click(screen.getByText('Offers'));
		expect(onClose).toHaveBeenCalledTimes(3);
	});
});

test('viewer: Open in Figma opens the shown variant', async () => {
	const key = screenStoreKey('offers', 'new-offer');
	const { bridge, user } = open({ getFigmaFrames: vi.fn(async () => ({ [key]: ['1440', '390'] })) });

	await screen.findByRole('img', { name: 'New offer, 1440' });
	await user.click(await screen.findByRole('button', { name: 'Open in Figma' }));

	expect(bridge.openFigmaFrame).toHaveBeenLastCalledWith('alpha', 'offers', 'new-offer', '1440');

	await user.click(screen.getByRole('radio', { name: '390' }));
	await user.click(screen.getByRole('button', { name: 'Open in Figma' }));

	expect(bridge.openFigmaFrame).toHaveBeenLastCalledWith('alpha', 'offers', 'new-offer', '390');
});

test('viewer: no Open in Figma for a variant that was not placed', async () => {
	const key = screenStoreKey('offers', 'new-offer');
	const { bridge, user } = open({ getFigmaFrames: vi.fn(async () => ({ [key]: ['1440'] })) });

	await screen.findByRole('img', { name: 'New offer, 1440' });
	await waitFor(() => expect(bridge.getFigmaFrames).toHaveBeenCalled());
	expect(await screen.findByRole('button', { name: 'Open in Figma' })).toBeInTheDocument();

	await user.click(screen.getByRole('radio', { name: '390' }));
	await screen.findByRole('img', { name: 'New offer, 390' });

	expect(screen.queryByRole('button', { name: 'Open in Figma' })).not.toBeInTheDocument();
});

test('viewer: says so when the frame could not be opened', async () => {
	const key = screenStoreKey('offers', 'new-offer');
	const { user } = open({
		getFigmaFrames: vi.fn(async () => ({ [key]: ['1440'] })),
		openFigmaFrame: vi.fn(async () => false),
	});

	await user.click(await screen.findByRole('button', { name: 'Open in Figma' }));

	expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't open the frame in Figma.");
});

test('viewer: a screen left by a step by hand adds the hint to take it again', async () => {
	const { unmount } = open({
		getCaptures: vi.fn(async () =>
			recordOf({ captures: {}, last: attempt({ outcome: 'couldnt', reason: handSentences.skipped }) })
		),
	});

	expect(await screen.findByText(handSentences.skipped)).toBeInTheDocument();
	expect(screen.getByText('Take it again when you can do the step.')).toBeInTheDocument();
	unmount();

	open({
		getCaptures: vi.fn(async () =>
			recordOf({ captures: {}, last: attempt({ outcome: 'couldnt', reason: 'No link found.' }) })
		),
	});

	expect(await screen.findByText('No link found.')).toBeInTheDocument();
	expect(screen.queryByText('Take it again when you can do the step.')).not.toBeInTheDocument();
});

test('viewer: a hand step in the recipe list reads "You: …"', async () => {
	const own = recipes.screens[screenStoreKey('offers', 'new-offer')];
	const step = (note: string): RecipeStep => ({
		do: 'hand',
		hand: { reason: 'Log in', note, end: { path: '/offers', heading: 'offers' } },
	});

	open({
		getRecipes: vi.fn(async () => ({
			version: 1 as const,
			screens: {
				[screenStoreKey('offers', 'new-offer')]: {
					...own,
					recipe: { ...own.recipe!, steps: [step('Typed the code from my phone'), step('')] },
				},
			},
		})),
	});

	const steps = within(await screen.findByRole('list', { name: 'Recipe' })).getAllByRole('listitem');

	expect(steps.map((item) => item.textContent)).toEqual(['You: Typed the code from my phone', 'A step you do by hand']);
});
