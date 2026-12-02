import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { BridgeProvider } from '../../lib/bridge.tsx';
import { subscribeToEvents } from '../../lib/events.ts';
import { createQueryClient } from '../../lib/queries.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { useDesignReview } from './useDesignReview.ts';

const project = projectFixture();
const ref = { flowId: 'offers', screenId: 'summary' };

function setup(running: { flowId: string; screenId: string } | null) {
	const bridge = fakeBridge({ getRunningDesignReview: vi.fn(async () => running) });
	const client = createQueryClient();
	const unsubscribe = subscribeToEvents(client, bridge);
	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>
			<BridgeProvider bridge={bridge}>{children}</BridgeProvider>
		</QueryClientProvider>
	);
	const hook = renderHook(() => useDesignReview(project, ref), { wrapper });

	return { bridge, client, unsubscribe, ...hook };
}

describe('useDesignReview', () => {
	test('mounted while main reports this screen running, it is running with no event', async () => {
		const { result, bridge, unsubscribe } = setup(ref);

		await waitFor(() => expect(result.current.running).toBe(true));
		expect(bridge.getRunningDesignReview).toHaveBeenCalledWith(project.id);

		act(() => result.current.cancel());

		expect(bridge.cancelDesignReview).toHaveBeenCalledTimes(1);
		unsubscribe();
	});

	test('main reporting another screen, or none, leaves it idle', async () => {
		for (const running of [{ flowId: 'offers', screenId: 'list' }, null]) {
			const { result, bridge, unsubscribe } = setup(running);

			await waitFor(() => expect(bridge.getRunningDesignReview).toHaveBeenCalled());
			await act(async () => {});

			expect(result.current.running).toBe(false);
			expect(result.current.event).toBeNull();
			unsubscribe();
		}
	});

	test('an event that arrived first is not overwritten by the seed', async () => {
		const { result, bridge, unsubscribe } = setup(ref);

		act(() => bridge.emitDesignReview({ projectId: project.id, ...ref, state: 'done' }));
		await act(async () => {});

		expect(result.current.event?.state).toBe('done');
		unsubscribe();
	});
});
