/** An error's message without the prefix Electron adds to errors from the main process ("Error invoking remote method '…': Error: "). */
export function errorText(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);

	return message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '');
}

/** How long ago an ISO time was: "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago". */
export function timeAgo(iso: string, now = Date.now()): string {
	const minutes = Math.round((now - new Date(iso).getTime()) / 60_000);

	if (minutes < 1) return 'just now';
	if (minutes < 60) return `${minutes} min ago`;

	const hours = Math.round(minutes / 60);

	if (hours < 24) return `${hours} h ago`;

	const days = Math.round(hours / 24);

	return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** How far ahead an ISO time is: "in a moment", "in 12 min", "in 3 h", "tomorrow", "in 4 days". */
export function timeUntil(iso: string, now = Date.now()): string {
	const minutes = Math.round((new Date(iso).getTime() - now) / 60_000);

	if (minutes < 1) return 'in a moment';
	if (minutes < 60) return `in ${minutes} min`;

	const hours = Math.round(minutes / 60);

	if (hours < 24) return `in ${hours} h`;

	const days = Math.round(hours / 24);

	return days === 1 ? 'tomorrow' : `in ${days} days`;
}

/** The last folder of a path: "/Users/me/work/app/" is "app". */
export function folderName(path: string): string {
	return path.split('/').filter(Boolean).at(-1) ?? path;
}
