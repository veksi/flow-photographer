import { QueryClient, skipToken, useQuery } from '@tanstack/react-query';
import type { LoginStatus } from '../features/login/loginStatus.ts';
import type { ScanEvent } from '../../shared/types.ts';
import { useBridge } from './bridge.tsx';
import { errorText } from './text.ts';

/** How often to look for a newer version while the app is open. */
const updateCheckMs = 30 * 60 * 1000;

export const keys = {
	appInfo: ['appInfo'],
	setup: ['setup'],
	update: ['update'],
	projects: ['projects'],
	session: (id: string) => ['session', id],
	flows: (id: string) => ['flows', id],
	scan: (id: string) => ['scan', id],
};

/** Everything comes from the main process and changes only when told to, so nothing refetches on its own. */
export function createQueryClient(): QueryClient {
	return new QueryClient({
		defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: Infinity } },
	});
}

export function useAppInfo() {
	const bridge = useBridge();

	return useQuery({ queryKey: keys.appInfo, queryFn: () => bridge.appInfo() });
}

export function useSetupCheck() {
	const bridge = useBridge();

	return useQuery({ queryKey: keys.setup, queryFn: () => bridge.checkSetup() });
}

export function useUpdateStatus() {
	const bridge = useBridge();

	return useQuery({
		queryKey: keys.update,
		queryFn: () => bridge.checkForUpdate(),
		refetchInterval: updateCheckMs,
	});
}

export function useProjects() {
	const bridge = useBridge();

	return useQuery({ queryKey: keys.projects, queryFn: () => bridge.listProjects() });
}

/**
 * A project's saved-login status. The check never fails the query: an error becomes a status the page can show.
 * `enabled: false` reads what is cached without checking (the sidebar's dots).
 */
export function useSession(id: string, enabled = true) {
	const bridge = useBridge();

	return useQuery({
		queryKey: keys.session(id),
		enabled,
		queryFn: async (): Promise<LoginStatus> => {
			try {
				return await bridge.checkSession(id);
			} catch (error) {
				return { state: 'error', message: `The check failed: ${errorText(error)}` };
			}
		},
	});
}

export function useFlows(id: string) {
	const bridge = useBridge();

	return useQuery({ queryKey: keys.flows(id), queryFn: () => bridge.getFlows(id) });
}

/** A project's latest scan event. Only `lib/events.ts` and the page's own actions write it, so there is nothing to fetch. */
export function useScan(id: string) {
	return useQuery<ScanEvent | null>({ queryKey: keys.scan(id), queryFn: skipToken, initialData: null });
}
