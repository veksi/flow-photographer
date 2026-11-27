/**
 * Telling a login page from the app behind it. Used by the login window (has the designer logged
 * in yet?), the session check (is the saved session still good?) and, later, flow detection (is
 * this screen behind the login?). Everything here is pure except `probeLoginFields`, which runs
 * inside the page.
 */

/** URL path segments that mark a login, sign-in or one-time-code page. */
const loginSegments = new Set(['login', 'signin', 'sign-in', 'auth', 'otp', 'sso', '2fa', 'mfa', 'two-factor']);

/** How long the app page must stay put before a login counts as done. */
const stableMs = 2000;

/** What the login window saw on one look at the page. */
export interface PageSample {
	url: string;
	hasPasswordField: boolean;
	hasOneTimeCodeField: boolean;
}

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

/**
 * True when a segment of the path, or of a single-page app's hash route (`#/login`), is a login
 * segment. The query string is ignored: `?next=/login` is not a login page.
 */
export function isLoginPath(url: string): boolean {
	let parsed: URL;

	try {
		parsed = new URL(url);
	} catch {
		return false;
	}

	const hashPath = parsed.hash.replace(/^#/, '').split('?')[0] ?? '';

	return [...parsed.pathname.split('/'), ...hashPath.split('/')].some((segment) =>
		loginSegments.has(segment.toLowerCase())
	);
}

export function isLoginPage(sample: PageSample, testAddress: string): boolean {
	return (
		sample.hasPasswordField ||
		sample.hasOneTimeCodeField ||
		isLoginPath(sample.url) ||
		!isSameHost(sample.url, testAddress)
	);
}

/**
 * Decides when a designer has finished logging in by hand. Login is done once a login page has
 * been seen, and then the app's own pages have shown for 2 s without a login page in between. The
 * first rule keeps a public landing page from counting as logged in.
 */
export function createLoginWatcher(testAddress: string) {
	let seenLogin = false;
	/** When the app page started showing without a break. */
	let onAppSince: number | null = null;

	return {
		/** True once login is done. */
		observe(sample: PageSample, nowMs: number): boolean {
			// The empty first tab and the browser's own error pages say nothing either way.
			if (!/^https?:/.test(sample.url)) return false;
			if (isLoginPage(sample, testAddress)) {
				seenLogin = true;
				onAppSince = null;

				return false;
			}
			if (!seenLogin) return false;
			onAppSince ??= nowMs;

			return nowMs - onAppSince >= stableMs;
		},

		/** For a window the designer closed: the last page counts without the 2 s wait. */
		acceptsOnClose(sample: PageSample): boolean {
			return seenLogin && !isLoginPage(sample, testAddress);
		},

		seenLoginPage(): boolean {
			return seenLogin;
		},
	};
}

/**
 * Runs inside the page (Playwright serializes it), so it must not use anything outside its own
 * body. Looks for a visible password field or a visible one-time-code field.
 */
export function probeLoginFields(): { hasPasswordField: boolean; hasOneTimeCodeField: boolean } {
	const visible = (element: Element) => element.checkVisibility();
	const inputs = [...document.querySelectorAll('input')].filter(visible);
	const textLike = inputs.filter((input) => ['text', 'email', 'tel', 'number', 'password', ''].includes(input.type));
	const looksLikeCode = (input: HTMLInputElement) => {
		if (input.autocomplete === 'one-time-code') return true;

		const numeric = input.inputMode === 'numeric' || input.type === 'number';
		const length = input.maxLength;

		return numeric && length >= 4 && length <= 8 && textLike.length <= 3;
	};

	// Codes typed into one box per digit.
	const digitBoxes = textLike.filter((input) => input.maxLength === 1).length;

	return {
		hasPasswordField: inputs.some((input) => input.type === 'password'),
		hasOneTimeCodeField: inputs.some(looksLikeCode) || (digitBoxes >= 4 && digitBoxes <= 8),
	};
}
