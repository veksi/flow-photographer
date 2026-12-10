import { act, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import type { FigmaPlacementResult, RunSummary, RunWait, ScreenRef } from '../../../shared/types.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { CaptureStatus } from './CaptureStatus.tsx';
import { useCapture } from './useCapture.ts';

const project = projectFixture();
const summary = (figma?: FigmaPlacementResult): RunSummary => ({
	finishedAt: '2026-12-03T12:00:00.000Z',
	taken: 12,
	couldnt: 0,
	recipeBroke: 0,
	images: 12,
	missedImages: [],
	blocked: [],
	unmatched: [],
	invalid: [],
	loginExpired: false,
	cancelled: false,
	changed: 0,
	newScreens: 0,
	explain: 'off',
	...(figma ? { figma } : {}),
});
const linked: ScreenRef[] = [
	{ flowId: 'offers', screenId: 'summary' },
	{ flowId: 'offers', screenId: 'new-offer' },
];
const placedAll = (overrides: Partial<FigmaPlacementResult> = {}): FigmaPlacementResult => ({
	state: 'placed',
	placed: 12,
	total: 12,
	reason: null,
	linked,
	...overrides,
});

test('placing step shows progress, the Figma meter and Cancel', async () => {
	const { bridge, user } = renderWithApp(<CaptureStatus project={project} />);

	await act(async () =>
		bridge.emitCapture({ projectId: 'alpha', state: 'placing', message: 'Placing…', placing: { placed: 3, total: 12 } })
	);
	await act(async () =>
		bridge.emitUsage({
			runId: 'run-1',
			projectId: 'alpha',
			job: 'figma',
			tokens: 4_100,
			share: null,
			plan: null,
			done: false,
		})
	);

	expect(await screen.findByText('Placing in Figma')).toBeInTheDocument();
	expect(screen.getByText('Placed 3 of 12')).toBeInTheDocument();
	expect(await screen.findByText('4.1k tokens')).toBeInTheDocument();

	await user.click(screen.getByRole('button', { name: 'Cancel' }));

	expect(bridge.cancelFigmaPlacement).toHaveBeenCalledWith('alpha');
	expect(bridge.cancelCapture).not.toHaveBeenCalled();
});

test('placing step before the total is known shows the heading and no count', async () => {
	const { bridge } = renderWithApp(<CaptureStatus project={project} />);

	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'placing' }));

	expect(await screen.findByText('Placing in Figma')).toBeInTheDocument();
	expect(screen.queryByText(/^Placed /)).not.toBeInTheDocument();
	expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
});

test('summary: Open page and Compare linked screens (2) after placing', async () => {
	const { bridge, user } = renderWithApp(<CaptureStatus project={project} />);

	await act(async () =>
		bridge.emitCapture({
			projectId: 'alpha',
			state: 'done',
			message: '12 screens taken.',
			summary: summary(placedAll()),
		})
	);

	expect(await screen.findByText('Placed 12 screenshots in Figma.')).toBeInTheDocument();

	await user.click(screen.getByRole('button', { name: 'Open page' }));

	expect(bridge.openFigmaPage).toHaveBeenCalledWith('alpha');

	await user.click(screen.getByRole('button', { name: 'Compare linked screens (2)' }));

	expect(bridge.compareLinked).toHaveBeenCalledTimes(1);
	expect(bridge.compareLinked).toHaveBeenCalledWith('alpha', linked);
	expect(screen.queryByRole('button', { name: /Compare linked screens/ })).not.toBeInTheDocument();
});

test('summary: no Compare button when no placed screen is linked', async () => {
	const { bridge } = renderWithApp(<CaptureStatus project={project} />);

	await act(async () =>
		bridge.emitCapture({
			projectId: 'alpha',
			state: 'done',
			message: '12 screens taken.',
			summary: summary(placedAll({ linked: [] })),
		})
	);

	expect(await screen.findByRole('button', { name: 'Open page' })).toBeInTheDocument();
	expect(screen.queryByRole('button', { name: /Compare linked screens/ })).not.toBeInTheDocument();
});

test('summary: a partial placement has Open page, a skipped one has no buttons', async () => {
	const { bridge } = renderWithApp(<CaptureStatus project={project} />);

	await act(async () =>
		bridge.emitCapture({
			projectId: 'alpha',
			state: 'done',
			summary: summary(placedAll({ state: 'partial', placed: 10, reason: 'two files were missing', linked: [] })),
		})
	);

	expect(await screen.findByText('Placed 10 of 12 in Figma: two files were missing.')).toBeInTheDocument();
	expect(screen.getByRole('button', { name: 'Open page' })).toBeInTheDocument();

	await act(async () =>
		bridge.emitCapture({
			projectId: 'alpha',
			state: 'done',
			summary: summary(
				placedAll({
					state: 'skipped',
					placed: 0,
					linked: [],
					reason: 'Not placed in Figma: connect Figma to Claude (claude.ai, Settings, Connectors).',
				})
			),
		})
	);

	expect(
		await screen.findByText('Not placed in Figma: connect Figma to Claude (claude.ai, Settings, Connectors).')
	).toBeInTheDocument();
	expect(screen.queryByRole('button', { name: 'Open page' })).not.toBeInTheDocument();
	expect(screen.queryByRole('button', { name: /Compare linked screens/ })).not.toBeInTheDocument();
});

test('summary: the Compare button comes back after a new run places screens', async () => {
	const { bridge, user } = renderWithApp(<CaptureStatus project={project} />);
	const done = (finishedAt: string) =>
		act(async () =>
			bridge.emitCapture({
				projectId: 'alpha',
				state: 'done',
				summary: { ...summary(placedAll()), finishedAt },
			})
		);

	await done('2026-12-03T12:00:00.000Z');
	await user.click(await screen.findByRole('button', { name: 'Compare linked screens (2)' }));

	expect(screen.queryByRole('button', { name: /Compare linked screens/ })).not.toBeInTheDocument();

	await done('2026-12-03T13:00:00.000Z');

	expect(await screen.findByRole('button', { name: 'Compare linked screens (2)' })).toBeInTheDocument();
});

test('summary: a Compare that main refuses brings the button back and says why', async () => {
	const { bridge, user } = renderWithApp(<CaptureStatus project={project} />, {
		bridge: fakeBridge({
			compareLinked: vi.fn(async () => {
				throw new Error("Error invoking remote method 'design:compare-linked': Error: Not a linked screen.");
			}),
		}),
	});

	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'done', summary: summary(placedAll()) }));
	await user.click(await screen.findByRole('button', { name: 'Compare linked screens (2)' }));

	expect(await screen.findByRole('alert')).toHaveTextContent(
		"Couldn't compare the linked screens: Not a linked screen."
	);
	expect(screen.getByRole('button', { name: 'Compare linked screens (2)' })).toBeInTheDocument();
});

test('summary: Open page says so when the page could not be opened', async () => {
	const { bridge, user } = renderWithApp(<CaptureStatus project={project} />, {
		bridge: fakeBridge({ openFigmaPage: vi.fn(async () => false) }),
	});

	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'done', summary: summary(placedAll()) }));
	await user.click(await screen.findByRole('button', { name: 'Open page' }));

	expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't open the Figma page.");
});

const wait: RunWait = {
	kind: 'asked',
	flowId: 'offers',
	flowName: 'Offers',
	screenName: 'Summary',
	reason: 'Enter the code.',
	lastNote: null,
	deadline: null,
	inexact: false,
	error: null,
};

test('a running run has Pause next to Cancel, and Pause asks the bridge', async () => {
	const { bridge, user } = renderWithApp(<CaptureStatus project={project} />);

	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'running', message: 'Taking Summary…' }));
	await user.click(await screen.findByRole('button', { name: 'Pause' }));

	expect(bridge.pauseCapture).toHaveBeenCalledOnce();
	expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
});

test('a waiting event shows the wait panel in place of the progress line', async () => {
	const { bridge, user } = renderWithApp(<CaptureStatus project={project} />);

	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'running', message: 'Taking Summary…' }));
	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'waiting', wait }));

	expect(await screen.findByRole('heading', { name: 'Waiting for you' })).toBeInTheDocument();
	expect(screen.queryByText('Taking Summary…')).not.toBeInTheDocument();
	expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();

	await user.type(screen.getByRole('textbox'), 'Typed it.');
	await user.click(screen.getByRole('button', { name: 'Done, continue' }));

	expect(bridge.answerCapture).toHaveBeenCalledWith({ how: 'done', note: 'Typed it.' });

	await user.click(screen.getByRole('button', { name: 'Cancel run' }));

	expect(bridge.cancelCapture).toHaveBeenCalledOnce();
});

test('a run that is waiting still counts as running', async () => {
	function Running() {
		return <p>{useCapture(project).running ? 'running' : 'idle'}</p>;
	}

	const { bridge } = renderWithApp(<Running />);

	expect(screen.getByText('idle')).toBeInTheDocument();

	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'waiting', wait }));

	expect(await screen.findByText('running')).toBeInTheDocument();

	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'paused', wait: { ...wait, kind: 'paused' } }));

	expect(await screen.findByText('running')).toBeInTheDocument();
});
