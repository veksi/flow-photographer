import type { QueryClient } from '@tanstack/react-query';
import type { FlowBridge } from '../../shared/bridge.ts';
import type { LoginEvent, ScanEvent } from '../../shared/types.ts';
import type { LoginStatus } from '../features/login/loginStatus.ts';
import { keys } from './queries.ts';

async function onLoginEvent(client: QueryClient, event: LoginEvent) {
	const { projectId, state, message } = event;

	if (state === 'waiting' || state === 'timed-out' || state === 'error') {
		// A login window opened meanwhile wins over a check still running.
		await client.cancelQueries({ queryKey: keys.session(projectId) });
		client.setQueryData<LoginStatus>(keys.session(projectId), message === undefined ? { state } : { state, message });

		return;
	}
	// Logged in, or the window closed without a login: check what the saved session says now.
	void client.invalidateQueries({ queryKey: keys.projects });
	void client.refetchQueries({ queryKey: keys.session(projectId) });
}

function onScanEvent(client: QueryClient, event: ScanEvent) {
	client.setQueryData(keys.scan(event.projectId), event);
	if (event.state === 'checking' || event.state === 'done') {
		void client.invalidateQueries({ queryKey: keys.flows(event.projectId) });
	}
}

/** Pushed events (`login:state`, `scan:state`) go into the query cache here and nowhere else. Returns how to stop. */
export function subscribeToEvents(client: QueryClient, bridge: FlowBridge): () => void {
	const stopLogin = bridge.onLoginState((event) => void onLoginEvent(client, event));
	const stopScan = bridge.onScanState((event) => onScanEvent(client, event));

	return () => {
		stopLogin();
		stopScan();
	};
}
