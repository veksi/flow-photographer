import { snapshotThemes, snapshotViews } from '../shared/snapshot.ts';

/**
 * The page address hash for `FLOW_SNAPSHOT` runs: `FLOW_THEME` (dark or light) and `FLOW_VIEW` (project, flow, form, settings, usage or waiting)
 * tell the window which theme and page to show, so a picture can be taken of each. Anything else is dropped, and a
 * normal run (no `FLOW_SNAPSHOT`) gets no hash at all.
 */
const themes: readonly string[] = snapshotThemes;
const views: readonly string[] = snapshotViews;

export function snapshotHash(env: Record<string, string | undefined>): string {
	if (!env.FLOW_SNAPSHOT) return '';

	const params = new URLSearchParams();

	if (env.FLOW_THEME && themes.includes(env.FLOW_THEME)) params.set('theme', env.FLOW_THEME);
	if (env.FLOW_VIEW && views.includes(env.FLOW_VIEW)) params.set('view', env.FLOW_VIEW);

	return params.toString();
}
