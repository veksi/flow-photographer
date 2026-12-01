import { parseScreenStoreKey } from '../../../shared/screen-key.ts';
import type { OutdatedReport, ScreenRef } from '../../../shared/types.ts';

/** The screens to re-take: those marked outdated or maybe outdated, in the report's order. */
export function outdatedRefs(report: OutdatedReport | undefined): ScreenRef[] {
	return Object.entries(report?.screens ?? {}).flatMap(([key, { state }]) => {
		const ref = state === 'outdated' || state === 'maybe-outdated' ? parseScreenStoreKey(key) : null;

		return ref ? [ref] : [];
	});
}
