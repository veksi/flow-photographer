/** What `FLOW_SNAPSHOT` runs can ask for through the page address: a theme and a page. Nothing else is read. */
export interface SnapshotHint {
	theme?: 'dark' | 'light';
	view?: 'project' | 'flow' | 'form';
}

const themes: readonly string[] = ['dark', 'light'];
const views: readonly string[] = ['project', 'flow', 'form'];

/** Reads `theme` and `view` from a hash like `#theme=dark&view=project`. Unknown keys and values are ignored. */
export function parseSnapshotHint(hash: string): SnapshotHint {
	const params = new URLSearchParams(hash.replace(/^#/, ''));
	const theme = params.get('theme');
	const view = params.get('view');
	const hint: SnapshotHint = {};

	if (theme !== null && themes.includes(theme)) hint.theme = theme as SnapshotHint['theme'];
	if (view !== null && views.includes(view)) hint.view = view as SnapshotHint['view'];

	return hint;
}

/** The hint in this window's address. The app never sets a hash itself, so a normal run has none. */
export function readSnapshotHint(): SnapshotHint {
	return parseSnapshotHint(window.location.hash);
}
