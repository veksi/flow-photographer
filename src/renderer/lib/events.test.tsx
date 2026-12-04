import { act, waitFor } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { SessionStatus, UsageLive, UsageWarning } from '../../shared/types.ts';
import { fakeBridge, projectFixture } from '../test/fakeBridge.ts';
import { renderWithApp } from '../test/render.tsx';
import { ProjectNavItem } from '../app/ProjectNavItem.tsx';
import { useDesignReview } from '../features/design/useDesignReview.ts';
import {
	keys,
	useCaptures,
	useFigmaFrames,
	useFlows,
	useOutdated,
	useProjects,
	useSession,
	useUsage,
} from './queries.ts';

/** Mounts the queries the project page mounts, so the events have something to update. */
function Probe({ id }: { id: string }) {
	useProjects();
	useSession(id);
	useFlows(id);
	useCaptures(id);
	useOutdated(id, false);

	return null;
}

function FramesProbe({ id }: { id: string }) {
	useFigmaFrames(id);

	return null;
}

describe('pushed events', () => {
	test('a late session check does not overwrite a login in progress', async () => {
		let resolveCheck: (status: SessionStatus) => void = () => {};
		const bridge = fakeBridge({
			checkSession: vi.fn(() => new Promise<SessionStatus>((resolve) => (resolveCheck = resolve))),
		});
		const { client } = renderWithApp(<Probe id="alpha" />, { bridge });

		await waitFor(() => expect(bridge.checkSession).toHaveBeenCalledTimes(1));
		await act(async () => bridge.emitLogin({ projectId: 'alpha', state: 'waiting' }));
		await waitFor(() => expect(client.getQueryData(keys.session('alpha'))).toEqual({ state: 'waiting' }));

		await act(async () => resolveCheck({ state: 'none' }));

		expect(client.getQueryData(keys.session('alpha'))).toEqual({ state: 'waiting' });
	});

	test('a finished login reloads projects and checks the session again', async () => {
		const bridge = fakeBridge();

		renderWithApp(<Probe id="alpha" />, { bridge });
		await waitFor(() => expect(bridge.checkSession).toHaveBeenCalledTimes(1));
		expect(bridge.listProjects).toHaveBeenCalledTimes(1);

		await act(async () => bridge.emitLogin({ projectId: 'alpha', state: 'logged-in' }));

		await waitFor(() => expect(bridge.listProjects).toHaveBeenCalledTimes(2));
		await waitFor(() => expect(bridge.checkSession).toHaveBeenCalledTimes(2));
	});

	test('a login finishing for a project that is not open still checks its session', async () => {
		const bridge = fakeBridge({ checkSession: vi.fn(async () => ({ state: 'logged-in' as const })) });
		// Only the sidebar is mounted for the project: its observer is disabled, so it never checks on its own.
		const { client } = renderWithApp(
			<ul>
				<ProjectNavItem project={projectFixture()} current={false} onOpen={() => {}} />
			</ul>,
			{ bridge }
		);

		act(() => void client.setQueryData(keys.session('alpha'), { state: 'waiting' }));
		await act(async () => bridge.emitLogin({ projectId: 'alpha', state: 'logged-in' }));

		await waitFor(() => expect(bridge.checkSession).toHaveBeenCalledWith('alpha'));
		await waitFor(() => expect(client.getQueryData(keys.session('alpha'))).toEqual({ state: 'logged-in' }));
	});

	test('a login error is kept as the session status with its message', async () => {
		const { client, bridge } = renderWithApp(<Probe id="alpha" />);

		await act(async () => bridge.emitLogin({ projectId: 'alpha', state: 'error', message: 'No window' }));

		await waitFor(() =>
			expect(client.getQueryData(keys.session('alpha'))).toEqual({ state: 'error', message: 'No window' })
		);
	});

	test("a done scan stores the event and reloads that project's flows only", async () => {
		const bridge = fakeBridge({
			listProjects: vi.fn(async () => ({
				projects: [projectFixture(), projectFixture({ id: 'beta', name: 'Beta' })],
				notice: null,
			})),
		});
		const { client } = renderWithApp(
			<>
				<Probe id="alpha" />
				<Probe id="beta" />
			</>,
			{ bridge }
		);
		const event = { projectId: 'beta', state: 'done' as const };

		await waitFor(() => expect(bridge.getFlows).toHaveBeenCalledTimes(2));
		await act(async () => bridge.emitScan(event));

		await waitFor(() => expect(bridge.getFlows).toHaveBeenCalledTimes(3));
		expect(vi.mocked(bridge.getFlows).mock.calls.filter(([id]) => id === 'beta')).toHaveLength(2);
		expect(vi.mocked(bridge.getFlows).mock.calls.filter(([id]) => id === 'alpha')).toHaveLength(1);
		expect(client.getQueryData(keys.scan('beta'))).toEqual(event);
	});

	test.each(['scanning', 'done'] as const)(
		'a %s scan event reloads the projects, so the new stack shows',
		async (state) => {
			const bridge = fakeBridge();

			renderWithApp(<Probe id="alpha" />, { bridge });
			await waitFor(() => expect(bridge.listProjects).toHaveBeenCalledTimes(1));

			await act(async () => bridge.emitScan({ projectId: 'alpha', state }));

			await waitFor(() => expect(bridge.listProjects).toHaveBeenCalledTimes(2));
		}
	);

	test('a done capture event is stored and makes getCaptures and the recipes run again', async () => {
		const { bridge, client } = renderWithApp(<Probe id="alpha" />);
		const event = { projectId: 'alpha', state: 'done' as const, message: '2 screens taken.' };

		client.setQueryData(keys.recipes('alpha'), { version: 1, screens: {} });
		await waitFor(() => expect(bridge.getCaptures).toHaveBeenCalledTimes(1));
		await act(async () => bridge.emitCapture(event));

		expect(client.getQueryData(keys.capture('alpha'))).toEqual(event);
		await waitFor(() => expect(bridge.getCaptures).toHaveBeenCalledTimes(2));
		expect(client.getQueryState(keys.recipes('alpha'))?.isInvalidated).toBe(true);
	});

	test.each(['running', 'failed', 'cancelled'] as const)(
		'a %s capture event reads the captures again',
		async (state) => {
			const { bridge } = renderWithApp(<Probe id="alpha" />);

			await waitFor(() => expect(bridge.getCaptures).toHaveBeenCalledTimes(1));
			await act(async () => bridge.emitCapture({ projectId: 'alpha', state }));

			await waitFor(() => expect(bridge.getCaptures).toHaveBeenCalledTimes(2));
		}
	);

	test('a starting capture event is stored without reading anything again', async () => {
		const { bridge, client } = renderWithApp(<Probe id="alpha" />);
		const event = { projectId: 'alpha', state: 'starting' as const };

		await waitFor(() => expect(bridge.getCaptures).toHaveBeenCalledTimes(1));
		await act(async () => bridge.emitCapture(event));

		expect(client.getQueryData(keys.capture('alpha'))).toEqual(event);
		expect(bridge.getCaptures).toHaveBeenCalledTimes(1);
	});

	test.each(['done', 'cancelled'] as const)('a %s capture event checks what is outdated again', async (state) => {
		const { bridge } = renderWithApp(<Probe id="alpha" />);

		await waitFor(() => expect(bridge.getOutdated).toHaveBeenCalledTimes(1));
		await act(async () => bridge.emitCapture({ projectId: 'alpha', state }));

		await waitFor(() => expect(bridge.getOutdated).toHaveBeenCalledTimes(2));
	});

	test('a done scan checks what is outdated again, for that project only', async () => {
		const { bridge } = renderWithApp(
			<>
				<Probe id="alpha" />
				<Probe id="beta" />
			</>
		);

		await waitFor(() => expect(bridge.getOutdated).toHaveBeenCalledTimes(2));
		await act(async () => bridge.emitScan({ projectId: 'beta', state: 'done' }));

		await waitFor(() => expect(bridge.getOutdated).toHaveBeenCalledTimes(3));
		expect(vi.mocked(bridge.getOutdated).mock.calls.filter(([id]) => id === 'beta')).toHaveLength(2);
	});

	test('a starting capture event does not check what is outdated', async () => {
		const { bridge } = renderWithApp(<Probe id="alpha" />);

		await waitFor(() => expect(bridge.getOutdated).toHaveBeenCalledTimes(1));
		await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'starting' }));

		expect(bridge.getOutdated).toHaveBeenCalledTimes(1);
	});

	describe('design reviews', () => {
		/** Mounts what the review modal reads for one screen. */
		function Review({ screenId = 'summary' }: { screenId?: string }) {
			useDesignReview(projectFixture(), { flowId: 'offers', screenId });

			return null;
		}

		const event = { projectId: 'alpha', flowId: 'offers', screenId: 'summary' };

		test('a running event is kept for its own screen, without reading the review again', async () => {
			const { client, bridge } = renderWithApp(
				<>
					<Review />
					<Review screenId="list" />
				</>
			);

			await waitFor(() => expect(bridge.getDesignReview).toHaveBeenCalledTimes(2));
			await act(async () => bridge.emitDesignReview({ ...event, state: 'running' }));

			expect(client.getQueryData(keys.designReviewRun('alpha', 'offers', 'summary'))).toEqual({
				...event,
				state: 'running',
			});
			expect(client.getQueryData(keys.designReviewRun('alpha', 'offers', 'list'))).toBeNull();
			expect(bridge.getDesignReview).toHaveBeenCalledTimes(2);
		});

		test.each(['done', 'failed', 'cancelled'] as const)(
			"a %s event reads that screen's review again, and no other",
			async (state) => {
				const { bridge } = renderWithApp(
					<>
						<Review />
						<Review screenId="list" />
					</>
				);

				await waitFor(() => expect(bridge.getDesignReview).toHaveBeenCalledTimes(2));
				await act(async () => bridge.emitDesignReview({ ...event, state }));

				await waitFor(() => expect(bridge.getDesignReview).toHaveBeenCalledTimes(3));
				expect(
					vi.mocked(bridge.getDesignReview).mock.calls.filter(([, , screen]) => screen === 'summary')
				).toHaveLength(2);
			}
		);

		test("a capture event that is not a start reads the project's reviews again, so a new screenshot makes one stale", async () => {
			const { bridge } = renderWithApp(<Review />);

			await waitFor(() => expect(bridge.getDesignReview).toHaveBeenCalledTimes(1));
			await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'starting' }));

			expect(bridge.getDesignReview).toHaveBeenCalledTimes(1);

			await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'done' }));

			await waitFor(() => expect(bridge.getDesignReview).toHaveBeenCalledTimes(2));
		});

		test('a capture event of another project leaves the review alone', async () => {
			const { bridge } = renderWithApp(<Review />);

			await waitFor(() => expect(bridge.getDesignReview).toHaveBeenCalledTimes(1));
			await act(async () => bridge.emitCapture({ projectId: 'beta', state: 'done' }));

			expect(bridge.getDesignReview).toHaveBeenCalledTimes(1);
		});
	});
});

function UsageProbe() {
	useUsage(7);

	return null;
}

test('usage events land in the query cache', async () => {
	const { bridge, client } = renderWithApp(<UsageProbe />);
	const live: UsageLive = {
		runId: 'run-1',
		job: 'scan',
		projectId: 'alpha',
		tokens: 12_400,
		share: 2,
		plan: null,
		done: false,
	};
	const warning: UsageWarning = {
		id: 'run-1:run',
		kind: 'run',
		job: 'scan',
		projectId: 'alpha',
		text: 'Scan for Alpha has used 10% of your 5-hour limit.',
	};

	await waitFor(() => expect(bridge.getUsage).toHaveBeenCalledTimes(1));
	await act(async () => bridge.emitUsage(live));
	await act(async () => bridge.emitUsageWarning(warning));

	expect(client.getQueryData(keys.usageLive('scan', 'alpha'))).toEqual(live);
	expect(client.getQueryData(keys.usageLive('capture', 'alpha'))).toBeUndefined();
	expect(client.getQueryData(keys.usageWarnings)).toEqual([warning]);
	// A run that is still going adds nothing to the usage page.
	expect(bridge.getUsage).toHaveBeenCalledTimes(1);

	await act(async () => bridge.emitUsage({ ...live, done: true }));

	expect(client.getQueryData(keys.usageLive('scan', 'alpha'))).toEqual({ ...live, done: true });
	expect(client.getQueryData(keys.usageWarnings)).toEqual([]);
	// The finished run is in the log now, so an open usage page reads it again.
	await waitFor(() => expect(bridge.getUsage).toHaveBeenCalledTimes(2));
});

test("a done capture event reads the project's Figma frames again, and a running one does not", async () => {
	const { bridge } = renderWithApp(<FramesProbe id="alpha" />);

	await waitFor(() => expect(bridge.getFigmaFrames).toHaveBeenCalledTimes(1));
	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'placing', placing: { placed: 1, total: 2 } }));
	await act(async () => bridge.emitCapture({ projectId: 'beta', state: 'done' }));

	expect(bridge.getFigmaFrames).toHaveBeenCalledTimes(1);

	await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'done' }));

	await waitFor(() => expect(bridge.getFigmaFrames).toHaveBeenCalledTimes(2));
});
