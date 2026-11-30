import { isSameHost } from './address.ts';

/**
 * Telling a login page from the app behind it. Used by the login window (has the designer logged
 * in yet?), the session check (is the saved session still good?) and the scan (is this flow behind
 * the login?). Everything here is pure except `probeLoginFields`, which runs inside the page.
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
	};
}

/**
 * Runs inside the page (Playwright serializes it), so it must not use anything outside its own
 * body. Looks for a visible password field or a visible one-time-code field. The masking and the
 * outline (`makeIsSecret` in `capture-tools/mask.ts`) decide which fields are secret with a fuller copy
 * of these code rules; keep them in step.
 */
export function probeLoginFields(): { hasPasswordField: boolean; hasOneTimeCodeField: boolean } {
	const visible = (element: Element) => element.checkVisibility();
	const inputs = [...document.querySelectorAll('input')].filter(visible);
	const textLike = inputs.filter((input) => ['text', 'email', 'tel', 'number', 'password', ''].includes(input.type));
	const looksLikeCode = (input: HTMLInputElement) => {
		// From the attribute: the element's `autocomplete` is empty when the tokens aren't a valid list.
		if ((input.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/).includes('one-time-code')) return true;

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
