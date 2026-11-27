import '@fontsource-variable/inter';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import type { FlowBridge } from '../shared/bridge.ts';
import { App } from './app/App.tsx';
import { BridgeProvider } from './lib/bridge.tsx';
import { subscribeToEvents } from './lib/events.ts';
import { createQueryClient } from './lib/queries.ts';
import { applyTheme, darkQuery, readChoice } from './lib/theme.ts';
import './styles.css';

declare global {
	interface Window {
		/** The bridge to the Mac, exposed by `dist/preload.cjs`. */
		flow: FlowBridge;
	}
}

// Before the first render, so the window doesn't flash the wrong theme.
applyTheme(readChoice(), window.matchMedia(darkQuery));

const client = createQueryClient();
const root = document.getElementById('root');

subscribeToEvents(client, window.flow);
if (root) {
	createRoot(root).render(
		<QueryClientProvider client={client}>
			<BridgeProvider bridge={window.flow}>
				<App />
			</BridgeProvider>
		</QueryClientProvider>
	);
}
