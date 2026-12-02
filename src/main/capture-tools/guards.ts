import type { BrowserContext, Page, Request } from 'playwright-core';
import type { BlockedWrite } from '../../shared/types.ts';
import { guardSentences } from '../../shared/guard-sentences.ts';
import { isSameHost } from '../address.ts';

/**
 * What keeps a browser that Claude drives on the test host and read-only: a write request is
 * stopped before it leaves the browser, a page on another host is never kept, and pop-ups, dialogs
 * and downloads do nothing. Playwright only; the tool server imports nothing from `electron`.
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
	/** A navigation the guard stopped since the last call. */
	takeRefusal(): string | null;
	/** The status of the last main-frame document that came from the test host; 0 before any. */
	status(): number;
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

/** `frame()` throws for a request made before its frame exists (a worker's, a pop-up's first); that is not a main-frame navigation. */
function isMainFrameNavigation(request: Request): boolean {
	try {
		return request.isNavigationRequest() && request.frame().parentFrame() === null;
	} catch {
		return false;
	}
}

export async function installGuards(context: BrowserContext, options: GuardOptions): Promise<Guard> {
	const blocked = new Map<string, BlockedWrite>();
	let dialogs: string[] = [];
	let refusal: string | null = null;
	let status = 0;
	let lastHostUrl: string | null = null;

	await context.route('**/*', async (route) => {
		const request = route.request();
		const mainFrameNavigation = isMainFrameNavigation(request);

		if (mainFrameNavigation && !isSameHost(request.url(), options.base)) {
			refusal = guardSentences.offHost;
			await route.abort('aborted');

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
			// A form post is a navigation: leave the page as it is rather than show an error page.
			await route.abort(mainFrameNavigation ? 'aborted' : 'blockedbyclient');

			return;
		}

		await route.continue();
	});

	let firstPage: Page | undefined;

	context.on('page', (page) => {
		if (firstPage === undefined) firstPage = page;
		else void page.close().catch(() => undefined);
	});

	return {
		attach(page) {
			page.on('dialog', (dialog) => {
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

				// Only a page that is really on another host (a redirect lands here); an error page or about:blank is left alone.
				if (!/^https?:/i.test(url)) return;

				refusal = guardSentences.offHost;
				void page
					.goBack({ timeout: 5000 })
					.then((response) => (response ? undefined : page.goto(lastHostUrl ?? options.base)))
					.catch(() => page.goto(lastHostUrl ?? options.base).catch(() => undefined));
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

			return taken;
		},
		status: () => status,
	};
}
