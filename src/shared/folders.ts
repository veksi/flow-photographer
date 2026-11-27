/** Folder names made from project names. The window uses the same rule to show the default folder. */

export const maxNameLength = 80;

/**
 * A project name made safe as one folder name: no slashes, colons or control characters, no
 * leading dots, at most 80 characters.
 */
export function safeFolderName(name: string): string {
	const safe = name
		// oxlint-disable-next-line no-control-regex -- control characters are exactly what a folder name must not keep
		.replace(/[/\\:\u0000-\u001f]/g, '-')
		.trim()
		.replace(/^\.+/, '')
		.slice(0, maxNameLength)
		.trim();

	return safe || 'Project';
}
