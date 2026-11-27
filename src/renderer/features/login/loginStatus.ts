import type { LoginStatus } from '../../lib/loginStatus.ts';
import { useSession } from '../../lib/queries.ts';

/**
 * The project's login status; `checking` while a check runs. Pass `enabled: false` to read what is cached without starting
 * a check (then a project that was never checked has no status).
 */
export function useLoginStatus(id: string, enabled = true): LoginStatus | undefined {
	const session = useSession(id, enabled);

	return session.isFetching ? { state: 'checking' } : session.data;
}

/** The sidebar dot's colour for a status. */
export function dotTone(status?: LoginStatus): 'ok' | 'bad' | 'none' {
	if (status?.state === 'logged-in') return 'ok';
	if (status?.state === 'expired') return 'bad';

	return 'none';
}
