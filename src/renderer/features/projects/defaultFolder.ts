/** Where a new project's screenshots go when the designer picks no folder: `~/Pictures/Flow Photographer/<name>`. */
export function defaultFolder(name: string): string {
	const safe =
		name
			.replace(/[/\\:]/g, '-')
			.trim()
			.replace(/^\.+/, '') || 'Project';

	return `~/Pictures/Flow Photographer/${safe}`;
}
