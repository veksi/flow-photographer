/** Comparing the addresses of test environments. */

/**
 * The host of an http(s) URL in lowercase without a leading `www.`, port kept: the typed address
 * often redirects from http to https or adds `www.`, and both should still count as the same app.
 *
 * @returns null when the URL isn't http or https.
 */
export function hostKey(url: string): string | null {
	let parsed: URL;

	try {
		parsed = new URL(url);
	} catch {
		return null;
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

	return parsed.host.toLowerCase().replace(/^www\./, '');
}

export function isSameHost(url: string, testAddress: string): boolean {
	const host = hostKey(url);

	return host !== null && host === hostKey(testAddress);
}
