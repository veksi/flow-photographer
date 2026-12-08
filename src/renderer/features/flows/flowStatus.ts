import type { Flow } from '../../../shared/types.ts';
import type { PillTone } from '../../ui/Pill.tsx';

export const statusChoices = ['ready', 'new', 'missing', 'ignored', 'deleted'] as const;
export type StatusChoice = (typeof statusChoices)[number];

export const statusLabels: Record<StatusChoice, string> = {
	ready: 'Ready',
	new: 'New',
	missing: 'Not found in last scan',
	ignored: 'Ignored',
	deleted: 'Deleted',
};

const statusTones: Record<StatusChoice, PillTone> = {
	ready: 'ok',
	new: 'info',
	missing: 'warn',
	ignored: 'neutral',
	deleted: 'bad',
};

/** The status of a flow: hidden first, then "not found", then "new" (added by the last scan), else ready. */
export function statusChoice(flow: Flow, scannedAt: string | null): StatusChoice {
	if (flow.state === 'deleted') return 'deleted';
	if (flow.state === 'ignored') return 'ignored';
	if (flow.missing) return 'missing';
	if (scannedAt !== null && flow.addedAt === scannedAt) return 'new';

	return 'ready';
}

/** The status pill of a flow. */
export function flowStatus(flow: Flow, scannedAt: string | null): { label: string; tone: PillTone } {
	const choice = statusChoice(flow, scannedAt);

	return { label: statusLabels[choice], tone: statusTones[choice] };
}
