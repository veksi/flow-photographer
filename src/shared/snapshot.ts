/**
 * What a `FLOW_SNAPSHOT` run may ask for: a theme (`FLOW_THEME`) and a page (`FLOW_VIEW`). The main process passes them
 * to the window in the page address; both sides accept only these values.
 */
export const snapshotThemes = ['dark', 'light'] as const;
export const snapshotViews = ['project', 'flow', 'form', 'settings', 'usage', 'waiting'] as const;

export interface SnapshotHint {
	theme?: (typeof snapshotThemes)[number];
	view?: (typeof snapshotViews)[number];
}
