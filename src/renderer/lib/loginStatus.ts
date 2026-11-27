import type { SessionStatus } from '../../shared/types.ts';

/** A session status, plus the states only the window knows: a check running, a login window open, a login that timed out or failed. */
export type LoginStatus =
	| SessionStatus
	| { state: 'checking' }
	| { state: 'waiting' }
	| { state: 'timed-out' }
	| { state: 'error'; message?: string };
