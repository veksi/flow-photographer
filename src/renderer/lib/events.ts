import type { QueryClient } from '@tanstack/react-query';
import type { FlowBridge } from '../../shared/bridge.ts';
import type {
	CaptureEvent,
	DesignReviewEvent,
	LoginEvent,
	ScanEvent,
	UsageLive,
	UsageWarning,
} from '../../shared/types.ts';
import type { LoginStatus } from './loginStatus.ts';
import { checkSession, keys } from './queries.ts';

async function onLoginEvent(client: QueryClient, bridge: FlowBridge, event: LoginEvent) {
	const { projectId, state, message } = event;

	if (state === 'waiting' || state === 'timed-out' || state === 'error') {
		// A login window opened meanwhile wins over a check still running.
		await client.cancelQueries({ queryKey: keys.session(projectId) });
		client.setQueryData<LoginStatus>(keys.session(projectId), message === undefined ? { state } : { state, message });

		return;
	}
	// Logged in, or the window closed without a login: check what the saved session says now, whichever page is open.
	// (`refetchQueries` would skip a project only the sidebar watches.)
	void client.invalidateQueries({ queryKey: keys.projects });
	void client.fetchQuery({
		queryKey: keys.session(projectId),
		queryFn: () => checkSession(bridge, projectId),
		staleTime: 0,
	});
}

function onScanEvent(client: QueryClient, event: ScanEvent) {
	client.setQueryData(keys.scan(event.projectId), event);
	// The scan saves the stack it found before it says `scanning`, so the projects are read again.
	if (event.state === 'scanning' || event.state === 'done') void client.invalidateQueries({ queryKey: keys.projects });
	if (event.state === 'checking' || event.state === 'done') {
		void client.invalidateQueries({ queryKey: keys.flows(event.projectId) });
	}
	// A scan lists new files behind the flows.
	if (event.state === 'done') void client.invalidateQueries({ queryKey: keys.outdated(event.projectId) });
}

function onCaptureEvent(client: QueryClient, event: CaptureEvent) {
	client.setQueryData(keys.capture(event.projectId), event);
	// A run saves screenshots and recipes as it goes, so anything but its start has something new to read.
	if (event.state !== 'starting') {
		void client.invalidateQueries({ queryKey: keys.captures(event.projectId) });
		void client.invalidateQueries({ queryKey: keys.recipes(event.projectId) });
	}
	// A new screenshot makes a stored comparison stale, and the first one lets a screen be compared.
	if (event.state !== 'starting') void client.invalidateQueries({ queryKey: keys.designReviews(event.projectId) });
	// New screenshots are as new as the code they were taken from, and a cancelled run may have taken some.
	if (event.state === 'done' || event.state === 'cancelled') {
		void client.invalidateQueries({ queryKey: keys.outdated(event.projectId) });
	}
	// Placing in Figma ends the run, so the screens that now have a frame are known once it is done.
	if (event.state === 'done') void client.invalidateQueries({ queryKey: keys.figmaFrames(event.projectId) });
}

function onDesignReviewEvent(client: QueryClient, event: DesignReviewEvent) {
	const { projectId, flowId, screenId, state } = event;

	client.setQueryData(keys.designReviewRun(projectId, flowId, screenId), event);
	// A finished run has saved a comparison; one that failed or was cancelled may have changed what the screen shows.
	if (state !== 'running') void client.invalidateQueries({ queryKey: keys.designReview(projectId, flowId, screenId) });
}

function onUsageEvent(client: QueryClient, event: UsageLive) {
	client.setQueryData(keys.usageLive(event.job, event.projectId), event);
	if (!event.done) return;

	// The run is over: its "has used a lot" notice has nothing left to cancel, and its Cancel would reach whatever runs
	// next. What the app did to the run (stopped it, hit the limit) stays until it is dismissed.
	client.setQueryData<UsageWarning[]>(keys.usageWarnings, (shown = []) =>
		shown.filter(
			(warning) => !(warning.kind === 'run' && warning.job === event.job && warning.projectId === event.projectId)
		)
	);
	// The finished run is in the usage log now.
	void client.invalidateQueries({ queryKey: keys.usageReports });
}

function onUsageWarning(client: QueryClient, warning: UsageWarning) {
	client.setQueryData<UsageWarning[]>(keys.usageWarnings, (shown = []) =>
		shown.some((other) => other.id === warning.id) ? shown : [...shown, warning]
	);
}

/**
 * Pushed events (`login:state`, `scan:state`, `capture:state`, `design:state`, `usage:state`, `usage:warning`) go into
 * the query cache here and nowhere else. Returns how to stop.
 */
export function subscribeToEvents(client: QueryClient, bridge: FlowBridge): () => void {
	const stopLogin = bridge.onLoginState((event) => void onLoginEvent(client, bridge, event));
	const stopScan = bridge.onScanState((event) => onScanEvent(client, event));
	const stopCapture = bridge.onCaptureState((event) => onCaptureEvent(client, event));
	const stopDesignReview = bridge.onDesignReviewState((event) => onDesignReviewEvent(client, event));
	const stopUsage = bridge.onUsageState((event) => onUsageEvent(client, event));
	const stopUsageWarning = bridge.onUsageWarning((warning) => onUsageWarning(client, warning));

	return () => {
		stopLogin();
		stopScan();
		stopCapture();
		stopDesignReview();
		stopUsage();
		stopUsageWarning();
	};
}
