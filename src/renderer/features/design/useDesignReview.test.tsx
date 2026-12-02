import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { BridgeProvider } from '../../lib/bridge.tsx';
import { subscribeToEvents } from '../../lib/events.ts';
import { createQueryClient, keys } from '../../lib/queries.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { useDesignReview } from './useDesignReview.ts';

const project = projectFixture();
const ref = { flowId: 'offers', screenId: 'summary' };
const stops: Array<() => void> = [];

function setup(running: { flowId: string; screenId: string } | null) {
	const bridge = fakeBridge({ getRunningDesignReview: vi.fn(async () => running) });
	const client = createQueryClient();

	stops.push(subscribeToEvents(client, bridge));

	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>
			<BridgeProvider bridge={bridge}>{children}</BridgeProvider>
		</QueryClientProvider>
	);
	const hook = renderHook(() => useDesignReview(project, ref), { wrapper });
	// Main's answer has reached the cache (a null answer is data too), so nothing is still on its way.
	const answered = () =>
		waitFor(() => expect(client.getQueryData(keys.designReviewRunning(project.id))).not.toBeUndefined());

	return { bridge, client, answered, ...hook };
}

afterEach(() => {
	stops.splice(0).forEach((stop) => stop());
});

describe('useDesignReview', () => {
	test('mounted while main reports this screen running, it is running with no event', async () => {
		const { result, bridge } = setup(ref);

		await waitFor(() => expect(result.current.running).toBe(true));
		expect(bridge.getRunningDesignReview).toHaveBeenCalledWith(project.id);

		act(() => result.current.cancel());

		expect(bridge.cancelDesignReview).toHaveBeenCalledTimes(1);
	});

	test("main reporting another screen's run leaves this one idle", async () => {
		const { result, answered } = setup({ flowId: 'offers', screenId: 'list' });

		await answered();

		expect(result.current.running).toBe(false);
		expect(result.current.event).toBeNull();
	});

	test('main reporting no run leaves it idle', async () => {
		const { result, answered } = setup(null);

		await answered();

		expect(result.current.running).toBe(false);
		expect(result.current.event).toBeNull();
	});

	test('an event that arrived first is not overwritten by the seed', async () => {
		const { result, bridge, answered } = setup(ref);

		act(() => bridge.emitDesignReview({ projectId: project.id, ...ref, state: 'done' }));
		await answered();
		await waitFor(() => expect(result.current.event?.state).toBe('done'));

		expect(result.current.running).toBe(false);
	});

	test('a seeded running state is cleared by a later done event', async () => {
		const { result, bridge } = setup(ref);

		await waitFor(() => expect(result.current.running).toBe(true));

		act(() => bridge.emitDesignReview({ projectId: project.id, ...ref, state: 'done' }));

		await waitFor(() => expect(result.current.running).toBe(false));
		expect(result.current.event?.state).toBe('done');
	});
});
