import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactElement, type ReactNode } from 'react';
import { BridgeProvider } from '../lib/bridge.tsx';
import { subscribeToEvents } from '../lib/events.ts';
import { createQueryClient } from '../lib/queries.ts';
import { fakeBridge, type FakeBridge } from './fakeBridge.ts';

/** Renders `ui` the way `main.tsx` does: a fresh query client (or the one given), the bridge, and the pushed events wired in. */
export function renderWithApp(ui: ReactElement, options: { bridge?: FakeBridge; client?: QueryClient } = {}) {
	const bridge = options.bridge ?? fakeBridge();
	const client = options.client ?? createQueryClient();

	function Wrapper({ children }: { children: ReactNode }) {
		useEffect(() => subscribeToEvents(client, bridge), []);

		return (
			<QueryClientProvider client={client}>
				<BridgeProvider bridge={bridge}>{children}</BridgeProvider>
			</QueryClientProvider>
		);
	}

	return { bridge, client, user: userEvent.setup(), ...render(ui, { wrapper: Wrapper }) };
}
