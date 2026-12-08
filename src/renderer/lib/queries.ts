import { keepPreviousData, QueryClient, skipToken, useQuery, type QueryKey } from '@tanstack/react-query';
import type { FlowBridge } from '../../shared/bridge.ts';
import type { LoginStatus } from './loginStatus.ts';
import type { CaptureEvent, ImageKind, RunJob, ScanEvent, UsageLive, UsageWarning } from '../../shared/types.ts';
import { useBridge } from './bridge.tsx';
import { errorText } from './text.ts';

/** How often to look for a newer version while the app is open. */
const updateCheckMs = 30 * 60 * 1000;

export const keys = {
	appInfo: ['appInfo'],
	setup: ['setup'],
	setupFigma: ['setupFigma'],
	update: ['update'],
	projects: ['projects'],
	settings: ['settings'],
	// Every usage report, whatever its days: the prefix of `usage`.
	usageReports: ['usage'],
	usage: (days: 7 | 30) => ['usage', days],
	// What a project's running scan, capture or comparison has used of Claude so far: its latest usage event.
	usageLive: (job: RunJob, projectId: string) => ['usageLive', projectId, job],
	// The notices about Claude use that the designer hasn't dismissed.
	usageWarnings: ['usageWarnings'],
	session: (id: string) => ['session', id],
	flows: (id: string) => ['flows', id],
	scan: (id: string) => ['scan', id],
	// The filter on the project's Flows panel. Kept here so it outlasts leaving the project.
	flowsFilter: (id: string) => ['flowsFilter', id],
	capture: (id: string) => ['capture', id],
	captures: (id: string) => ['captures', id],
	outdated: (id: string) => ['outdated', id],
	recipes: (id: string) => ['recipes', id],
	designLinks: (id: string) => ['designLinks', id],
	// The variants of each screen that have a frame in the project's Figma file.
	figmaFrames: (id: string) => ['figmaFrames', id],
	// Every design-review query of a project: the prefix of `designReview`, so they can be read again together.
	designReviews: (projectId: string) => ['designReview', projectId],
	// A screen's design link, last comparison and picture. Starts with `keys.designReviews(projectId)`.
	designReview: (projectId: string, flowId: string, screenId: string) => ['designReview', projectId, flowId, screenId],
	// Which screen of the project main is comparing right now, asked when a screen's modal mounts.
	designReviewRunning: (projectId: string) => ['designReviewRunning', projectId],
	// The latest event of the screen's comparison. Per screen, so one screen's refused start can't wipe another's running state.
	designReviewRun: (projectId: string, flowId: string, screenId: string) => [
		'designReviewRun',
		projectId,
		flowId,
		screenId,
	],
};

/**
 * Every query a project owns, as keys: the ones above that take its id, and the prefixes of its design reviews. One
 * list, so a change to a project (an update from a share, a delete) reaches all of them.
 */
export function projectQueryKeys(projectId: string): QueryKey[] {
	return [
		keys.session(projectId),
		keys.flows(projectId),
		keys.scan(projectId),
		keys.flowsFilter(projectId),
		keys.capture(projectId),
		keys.captures(projectId),
		keys.outdated(projectId),
		keys.recipes(projectId),
		keys.designLinks(projectId),
		keys.figmaFrames(projectId),
		keys.designReviewRunning(projectId),
		keys.designReviews(projectId),
		['designReviewRun', projectId],
		['usageLive', projectId],
	];
}

/**
 * Everything comes from the main process and changes only when told to, so nothing refetches on its own, and nothing
 * is dropped from the cache: the data is tiny, and a running scan's state (which has no fetcher to bring it back) must
 * outlast leaving the project, as it did when the window kept it in maps for the whole session.
 */
export function createQueryClient(): QueryClient {
	return new QueryClient({
		defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: Infinity, gcTime: Infinity } },
	});
}

export function useAppInfo() {
	const bridge = useBridge();

	return useQuery({ queryKey: keys.appInfo, queryFn: () => bridge.appInfo() });
}

export function useSetupCheck() {
	const bridge = useBridge();

	// Every time the setup page is opened the Mac is checked again, as it always was.
	return useQuery({ queryKey: keys.setup, queryFn: () => bridge.checkSetup(), refetchOnMount: 'always' });
}

export function useFigmaCheck() {
	const bridge = useBridge();

	// Apart from the setup check: it can take many seconds and only ever hints.
	return useQuery({ queryKey: keys.setupFigma, queryFn: () => bridge.checkFigma(), refetchOnMount: 'always' });
}

export function useUpdateStatus() {
	const bridge = useBridge();

	return useQuery({
		queryKey: keys.update,
		queryFn: () => bridge.checkForUpdate(),
		refetchInterval: updateCheckMs,
		refetchIntervalInBackground: true,
	});
}

export function useProjects() {
	const bridge = useBridge();

	return useQuery({ queryKey: keys.projects, queryFn: () => bridge.listProjects() });
}

/** The app's settings. Only the settings page changes them, and it writes what a save returns. */
export function useSettings() {
	const bridge = useBridge();

	return useQuery({ queryKey: keys.settings, queryFn: () => bridge.getSettings() });
}

/** The Claude usage of the last 7 or 30 days. Read again each time the page opens: every run adds to it. */
export function useUsage(days: 7 | 30) {
	const bridge = useBridge();

	return useQuery({
		queryKey: keys.usage(days),
		queryFn: () => bridge.getUsage(days),
		refetchOnMount: 'always',
		// The other period's numbers stay up while the new ones load, so the page doesn't blink.
		placeholderData: keepPreviousData,
	});
}

/** The latest usage event of a project's running job. Only `lib/events.ts` writes it, so there is nothing to fetch. */
export function useUsageLive(job: RunJob, projectId: string) {
	return useQuery<UsageLive | null>({
		queryKey: keys.usageLive(job, projectId),
		queryFn: skipToken,
		initialData: null,
	});
}

/** The notices about Claude use that are showing. `lib/events.ts` adds them; dismissing one takes it out. */
export function useUsageWarnings() {
	return useQuery<UsageWarning[]>({ queryKey: keys.usageWarnings, queryFn: skipToken, initialData: [] });
}

/** Checks a project's saved login. It never fails: an error becomes a status the page can show. */
export async function checkSession(bridge: FlowBridge, id: string): Promise<LoginStatus> {
	try {
		return await bridge.checkSession(id);
	} catch (error) {
		return { state: 'error', message: `The check failed: ${errorText(error)}` };
	}
}

/** A project's saved-login status. `enabled: false` reads what is cached without checking (the sidebar's dots). */
export function useSession(id: string, enabled = true) {
	const bridge = useBridge();

	return useQuery({ queryKey: keys.session(id), enabled, queryFn: () => checkSession(bridge, id) });
}

export function useFlows(id: string) {
	const bridge = useBridge();

	return useQuery({ queryKey: keys.flows(id), queryFn: () => bridge.getFlows(id) });
}

/** A project's latest scan event. Only `lib/events.ts` and the page's own actions write it, so there is nothing to fetch. */
export function useScan(id: string) {
	return useQuery<ScanEvent | null>({ queryKey: keys.scan(id), queryFn: skipToken, initialData: null });
}

/** A project's latest screenshot-run event. Like `useScan`, only `lib/events.ts` and the page's own actions write it. */
export function useCaptureEvent(id: string) {
	return useQuery<CaptureEvent | null>({ queryKey: keys.capture(id), queryFn: skipToken, initialData: null });
}

/** What the project's runs have taken so far. Events say when to read it again. */
export function useCaptures(id: string) {
	const bridge = useBridge();

	return useQuery({ queryKey: keys.captures(id), queryFn: () => bridge.getCaptures(id) });
}

/**
 * Which screenshots no longer match the code. The check fetches the app repo, so it is not made again while a report is
 * cached, unless `check` says the page wants a fresh one. Events say when the report is stale.
 */
export function useOutdated(projectId: string, check: boolean) {
	const bridge = useBridge();

	return useQuery({
		queryKey: keys.outdated(projectId),
		queryFn: () => bridge.getOutdated(projectId),
		refetchOnMount: check ? 'always' : true,
	});
}

/** The recipes of a project, to show a screen's steps in plain words. */
export function useRecipes(id: string) {
	const bridge = useBridge();

	return useQuery({ queryKey: keys.recipes(id), queryFn: () => bridge.getRecipes(id) });
}

/** The project's Figma frame links, by screen key. */
export function useDesignLinks(id: string) {
	const bridge = useBridge();

	return useQuery({ queryKey: keys.designLinks(id), queryFn: () => bridge.getDesignLinks(id) });
}

/** Which variants of which screens the app has placed in the project's Figma file, by screen key. */
export function useFigmaFrames(id: string) {
	const bridge = useBridge();

	return useQuery({ queryKey: keys.figmaFrames(id), queryFn: () => bridge.getFigmaFrames(id) });
}

/**
 * One screenshot's PNG bytes, or null when there is none. `version` (the screenshot's hash) is part of the key, so a new
 * screenshot is read again. Pictures are large, so none is kept once nothing shows it.
 */
export function useCaptureImage(
	projectId: string,
	flowId: string,
	screenId: string,
	variant: string,
	which: ImageKind,
	version: string | undefined
) {
	const bridge = useBridge();

	return useQuery({
		queryKey: ['captureImage', projectId, flowId, screenId, variant, which, version],
		queryFn: () => bridge.getCaptureImage(projectId, flowId, screenId, variant, which),
		enabled: version !== undefined,
		gcTime: 0,
	});
}
