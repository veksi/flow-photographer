import type { Flow } from '../../../shared/types.ts';
import type { PillTone } from '../../ui/Pill.tsx';

/** The status pill of a flow: hidden first, then "not found", then "new" (added by the last scan), else ready. */
export function flowStatus(flow: Flow, scannedAt: string | null): { label: string; tone: PillTone } {
	if (flow.state === 'deleted') return { label: 'Deleted', tone: 'bad' };
	if (flow.state === 'ignored') return { label: 'Ignored', tone: 'neutral' };
	if (flow.missing) return { label: 'Not found in last scan', tone: 'warn' };
	if (scannedAt !== null && flow.addedAt === scannedAt) return { label: 'New', tone: 'info' };

	return { label: 'Ready', tone: 'ok' };
}
