/**
 * The address of the Vite dev server, from `FLOW_DEV_URL` (set by `pnpm dev`), or null for the
 * built window. Only a local server is accepted: the window must never load a remote page.
 */
export function devUrl(value: string | undefined = process.env.FLOW_DEV_URL): string | null {
	if (value === undefined || value === '') return null;

	let url: URL;

	try {
		url = new URL(value);
	} catch {
		throw new Error('FLOW_DEV_URL is not an address.');
	}
	if (url.protocol !== 'http:' || url.hostname !== 'localhost' || url.username !== '' || url.password !== '') {
		throw new Error('FLOW_DEV_URL must be an http://localhost: address.');
	}

	return url.href;
}
