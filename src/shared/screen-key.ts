import type { ScreenRef } from './types.ts';

/**
 * The key a screen is stored under. Flow and screen ids are raw text from the scan and may hold any
 * character, so the key is JSON, not the ids joined by a separator.
 */
export function screenStoreKey(flowId: string, screenId: string): string {
	return JSON.stringify([flowId, screenId]);
}

/** The screen a key names; null when the key is not one `screenStoreKey` made. */
export function parseScreenStoreKey(key: string): ScreenRef | null {
	let parsed: unknown;

	try {
		parsed = JSON.parse(key);
	} catch {
		return null;
	}

	if (!Array.isArray(parsed) || parsed.length !== 2) return null;

	const [flowId, screenId] = parsed;

	return typeof flowId === 'string' && typeof screenId === 'string' ? { flowId, screenId } : null;
}
