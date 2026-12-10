import type { BrowserContext, Dialog, Page, Request } from 'playwright-core';
import type { BlockedWrite } from '../../shared/types.ts';
import { guardSentences } from '../../shared/guard-sentences.ts';
import { isSameHost } from '../address.ts';

/**
 * What keeps a browser that Claude drives on the test host and read-only: a write request is
 * stopped before it leaves the browser, a page on another host is never kept, pop-ups are closed and
 * refused, and dialogs and downloads do nothing. Playwright only; the tool server imports nothing
 * from `electron`.
 */

export interface WriteRules {
	allowFormSubmit: boolean;
	/** Paths where writes may pass, compared as plain prefixes of a request's path. */
	allowedWritePaths: string[];
}

export interface GuardOptions extends WriteRules {
	/** The project's test address: the one host a page may be on. */
	base: string;
}

export interface Guard {
	/** Watches a page: dialogs, a landing on another host, the document status. */
	attach(page: Page): void;
	/** Sorted by count (most first), then path. */
	blockedWrites(): BlockedWrite[];
	/** Texts of the dialogs dismissed since the last call. */
	takeDialogs(): string[];
	/**
	 * A navigation or pop-up the guard stopped since the last call. Taking it lets the guard bring a
	 * page back from another host once more, and lets a page it left on about:blank move again.
	 */
	takeRefusal(): string | null;
	/** The status of the last main-frame document that came from the test host; 0 before any. */
	status(): number;
	/**
	 * Lifts the guards for the designer's turn, and puts them back. While open, every request passes, a
	 * page on another host is left alone, a new tab stays open, a dialog is not dismissed, and nothing
	 * is counted as blocked. Closing clears any refusal and the count of recoveries.
	 */
	setOpen(open: boolean): void;
}

const readMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Whether a GraphQL document only reads: every definition is a query, a subscription or a
 * fragment, or the `{ … }` shorthand. Comments and strings are skipped, so a `mutation` inside
 * either does not count. A document that can't be read to the end does not pass.
 */
function isReadingDocument(source: string): boolean {
	let braces = 0;
	let nesting = 0;
	let atStart = true;
	let definitions = 0;

	for (let i = 0; i < source.length; ) {
		const char = source.charAt(i);

		if (char === '#') {
			while (i < source.length && source.charAt(i) !== '\n' && source.charAt(i) !== '\r') i++;
		} else if (char === '"') {
			const block = source.startsWith('"""', i);

			i += block ? 3 : 1;

			let closed = false;

			while (i < source.length && !closed) {
				if (block && source.startsWith('"""', i)) {
					i += 3;
					closed = true;
				} else if (block && source.startsWith('\\"""', i)) i += 4;
				else if (!block && source.charAt(i) === '"') {
					i++;
					closed = true;
				} else if (!block && source.charAt(i) === '\\') i += 2;
				else if (!block && source.charAt(i) === '\n') return false;
				else i++;
			}

			if (!closed) return false;
		} else if (/[\s,﻿]/.test(char)) i++;
		else {
			const topLevel = braces === 0 && nesting === 0;

			if (/[A-Za-z_]/.test(char)) {
				const end = i + (/^[A-Za-z0-9_]+/.exec(source.slice(i))?.[0].length ?? 1);

				if (topLevel && atStart) {
					if (!['query', 'subscription', 'fragment'].includes(source.slice(i, end))) return false;

					atStart = false;
					definitions++;
				}

				i = end;
				continue;
			}

			if (topLevel && atStart && char !== '{') return false;

			if (char === '{') {
				if (topLevel && atStart) {
					atStart = false;
					definitions++;
				}

				braces++;
			} else if (char === '}') {
				braces--;

				if (braces < 0) return false;
				if (braces === 0 && nesting === 0) atStart = true;
			} else if (char === '(' || char === '[') nesting++;
			else if (char === ')' || char === ']') {
				nesting--;

				if (nesting < 0) return false;
			}

			i++;
		}
	}

	return braces === 0 && nesting === 0 && definitions > 0;
}

/** Whether a body is GraphQL (one request or a batch) that only reads. A body that is anything else, or has no query text, is not. */
function isGraphqlRead(postData: string | null): boolean {
	let body: unknown;

	try {
		body = JSON.parse(postData ?? '');
	} catch {
		return false;
	}

	const operations = Array.isArray(body) ? body : [body];

	return (
		operations.length > 0 &&
		operations.every(
			(operation) =>
				typeof operation === 'object' &&
				operation !== null &&
				typeof (operation as { query?: unknown }).query === 'string' &&
				isReadingDocument((operation as { query: string }).query)
		)
	);
}

/**
 * Whether a request may leave the browser. Reads pass. A write passes when forms are allowed,
 * when its path starts with an allowed path (the request's path only, never its host or query,
 * and the allowed path is matched as plain text), or when it is a GraphQL query.
 */
export function writeDecision(
	request: { method: string; url: string; postData: string | null },
	rules: WriteRules
): 'allow' | 'block' {
	if (readMethods.has(request.method.toUpperCase()) || rules.allowFormSubmit) return 'allow';

	let pathname: string;

	try {
		pathname = new URL(request.url).pathname;
	} catch {
		return 'block';
	}

	if (rules.allowedWritePaths.some((allowed) => allowed !== '' && pathname.startsWith(allowed))) return 'allow';

	return isGraphqlRead(request.postData) ? 'allow' : 'block';
}

/** A pop-up's first request: a navigation made before its frame exists, so `frame()` throws. */
function opensPopup(request: Request): boolean {
	if (!request.isNavigationRequest()) return false;

	try {
		request.frame();

		return false;
	} catch {
		return true;
	}
}

/** A navigation of a whole page: a pop-up's first, or one whose frame has no parent. */
function isTopLevelNavigation(request: Request): boolean {
	return opensPopup(request) || (request.isNavigationRequest() && request.frame().parentFrame() === null);
}

export async function installGuards(context: BrowserContext, options: GuardOptions): Promise<Guard> {
	const blocked = new Map<string, BlockedWrite>();
	let dialogs: string[] = [];
	let refusal: string | null = null;
	let status = 0;
	let lastHostUrl: string | null = null;
	/** Landings on another host since the refusal was last taken. */
	let recoveries = 0;
	/** Whether the guard is bringing a page back. */
	let recovering = false;
	/** The guard gave up on the page: it stays on about:blank until the refusal is taken. */
	let held = false;
	/** The designer has the page: nothing is stopped. */
	let open = false;
	/** Dialogs that came up while the designer had the page; one they left open is dismissed when the guard is back. */
	const leftOpen = new Set<Dialog>();

	/** A pop-up says the most about what a step did, so another refusal never hides it. */
	const refuse = (sentence: string) => {
		if (refusal !== guardSentences.popup) refusal = sentence;
	};

	await context.route('**/*', async (route) => {
		if (open) {
			await route.continue();

			return;
		}

		const request = route.request();
		const topLevelNavigation = isTopLevelNavigation(request);
		const popup = opensPopup(request);
		// A page's own navigation is aborted, so the page stays as it is rather than show an error page.
		// Anything else is blocked: for a pop-up's first request only that lets the pop-up show up, so
		// it can be closed (an aborted one stays open and unseen).
		const stopCode = topLevelNavigation && !popup ? 'aborted' : 'blockedbyclient';

		if (topLevelNavigation && (held || !isSameHost(request.url(), options.base))) {
			refuse(popup ? guardSentences.popup : guardSentences.offHost);
			await route.abort(stopCode);

			return;
		}

		if (
			writeDecision({ method: request.method(), url: request.url(), postData: request.postData() }, options) === 'block'
		) {
			const method = request.method().toUpperCase();
			const path = new URL(request.url()).pathname;
			const entry = blocked.get(`${method} ${path}`) ?? { method, path, count: 0 };

			entry.count++;
			blocked.set(`${method} ${path}`, entry);
			await route.abort(stopCode);

			return;
		}

		await route.continue();
	});

	let firstPage: Page | undefined;

	context.on('page', (page) => {
		if (firstPage === undefined) firstPage = page;
		else if (!open) {
			refusal = guardSentences.popup;
			void page.close().catch(() => undefined);
		}
	});

	return {
		attach(page) {
			page.on('dialog', (dialog) => {
				// The designer deals with a dialog on their own.
				if (open) {
					leftOpen.add(dialog);

					return;
				}

				dialogs.push(dialog.message());
				void dialog.dismiss().catch(() => undefined);
			});
			page.on('response', (response) => {
				if (
					response.request().isNavigationRequest() &&
					response.frame() === page.mainFrame() &&
					isSameHost(response.url(), options.base)
				) {
					status = response.status();
				}
			});
			page.on('framenavigated', (frame) => {
				if (frame !== page.mainFrame()) return;

				const url = frame.url();

				if (isSameHost(url, options.base)) {
					lastHostUrl = url;

					return;
				}

				if (open) return;

				// Only a page that is really on another host (a redirect lands here); an error page or about:blank is left alone.
				if (!/^https?:/i.test(url)) return;

				refuse(guardSentences.offHost);
				recoveries++;

				// The page is brought back once per refusal. A page that leaves again (the way back may itself
				// redirect off host, or the other host's page send it back) is left on about:blank and held
				// there, so the guard never calls the other host in a loop.
				if (recoveries > 1 || recovering) {
					held = true;
					void page.goto('about:blank').catch(() => undefined);

					return;
				}

				recovering = true;
				void (async () => {
					const response = await page.goBack({ timeout: 5000 }).catch(() => null);

					if (!response && !held) await page.goto(lastHostUrl ?? options.base).catch(() => undefined);
				})().finally(() => {
					recovering = false;
				});
			});
		},
		blockedWrites() {
			return [...blocked.values()].toSorted(
				(a, b) => b.count - a.count || a.path.localeCompare(b.path) || a.method.localeCompare(b.method)
			);
		},
		takeDialogs() {
			const taken = dialogs;

			dialogs = [];

			return taken;
		},
		takeRefusal() {
			const taken = refusal;

			refusal = null;
			recoveries = 0;
			held = false;

			return taken;
		},
		status: () => status,
		setOpen(next) {
			open = next;

			if (!next) {
				// A dialog the designer left open would hold the page, and the next call with it.
				for (const dialog of leftOpen) void dialog.dismiss().catch(() => undefined);

				leftOpen.clear();
				refusal = null;
				recoveries = 0;
				held = false;
			}
		},
	};
}
