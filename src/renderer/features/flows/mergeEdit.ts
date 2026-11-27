import type { FlowEdit } from '../../../shared/types.ts';

/**
 * Puts the edited flow into the live list of flows (as edits): in place of the flow with `existingId`, or at the end when
 * it is new or has vanished from the list meanwhile. `index` is where it ended up, which is how a failed save names its errors.
 */
export function mergeEdit(
	list: FlowEdit[],
	existingId: string | undefined,
	edited: FlowEdit
): { edits: FlowEdit[]; index: number } {
	const found = existingId ? list.findIndex((other) => other.id === existingId) : -1;

	if (found === -1) return { edits: [...list, edited], index: list.length };

	return { edits: list.map((other, i) => (i === found ? edited : other)), index: found };
}
