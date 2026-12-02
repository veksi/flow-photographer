import type { ScreenKind } from '../../../shared/types.ts';

/** A screen being edited. `key` identifies the row while it moves; `id` is missing for a screen the designer added. */
export interface ScreenRow {
	key: string;
	id?: string;
	name: string;
	kind: ScreenKind;
	/** Taken out of the flow: shown only under Deleted, with a Restore button. */
	deleted: boolean;
	/** The last scan did not find this screen. */
	missing?: boolean;
}
