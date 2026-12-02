import type { Plugin } from 'vite';

/** The directives of the policy the built window ships with, in order. */
const strictDirectives = {
	'default-src': "'none'",
	'script-src': "'self'",
	'style-src': "'self'",
	'font-src': "'self'",
	'img-src': "'self' data:",
	'connect-src': "'none'",
	'base-uri': "'none'",
	'form-action': "'none'",
};

type Directives = Record<string, string>;

const serialize = (directives: Directives) =>
	Object.entries(directives)
		.map(([name, value]) => `${name} ${value}`)
		.join('; ');

/** The policy the built window ships with. Only the app's own files: no remote scripts, styles or frames. */
export const strictCsp = serialize(strictDirectives);

/**
 * What the dev server needs on top of the strict policy: its own inline scripts and styles (CSS
 * is injected through `<style>` elements) and a websocket to the page.
 */
export const devCsp = serialize({
	...strictDirectives,
	'script-src': "'self' 'unsafe-inline'",
	'style-src': "'self' 'unsafe-inline'",
	'connect-src': 'ws://localhost:*',
});

const cspMeta = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*\/?>/gi;

const attributePattern = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** The attributes of one start tag as a browser reads them: lower-case names, quoted or unquoted values, the first of a repeated name. */
export function tagAttributes(tag: string): Map<string, string> {
	const attributes = new Map<string, string>();
	const inner = tag.replace(/^<\/?[^\s>/]*/, '').replace(/\/?>$/, '');

	for (const match of inner.matchAll(attributePattern)) {
		const name = match[1].toLowerCase();
		if (!attributes.has(name)) attributes.set(name, match[2] ?? match[3] ?? match[4] ?? '');
	}

	return attributes;
}

/** A start or end tag; quoted values may hold a `>`. */
const tagPattern = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;

/** The tags that can sit in a document's head. Any other tag opens the body. */
const headTags = new Set(['html', 'head', 'meta', 'link', 'script', 'style', 'title', 'base', 'noscript', 'template']);

/** Problems found in the built `index.html`. Empty when it is fine to load over `file://`. */
export function checkBuiltHtml(html: string): string[] {
	const problems: string[] = [];
	const page = html.replace(/<!--[\s\S]*?-->/g, '');

	let policies = 0;
	let wellPlaced = true;
	let inHead = true;
	let hiddenDepth = 0;
	let assetSeen = false;
	let inlineScript = false;

	const tags = new RegExp(tagPattern);

	for (let match = tags.exec(page); match !== null; match = tags.exec(page)) {
		const closing = match[1] === '/';
		const name = match[2].toLowerCase();
		const attributes = tagAttributes(match[0]);

		if (!closing && !headTags.has(name)) inHead = false;
		if (closing && name === 'head') inHead = false;

		if (name === 'template' || name === 'noscript') {
			hiddenDepth = Math.max(0, hiddenDepth + (closing ? -1 : 1));
			continue;
		}
		if (closing) continue;

		if (name === 'script' || name === 'style') {
			// What sits between the tags is text, not markup: a tag-like string inside is not a tag.
			const end = page.slice(tags.lastIndex).search(new RegExp(`</${name}[\\s/>]`, 'i'));
			if (end !== -1) tags.lastIndex += end;
		}

		if (name === 'meta' && attributes.get('http-equiv')?.toLowerCase() === 'content-security-policy') {
			policies++;
			if (attributes.get('content') !== strictCsp || !inHead || hiddenDepth > 0 || assetSeen) wellPlaced = false;
			continue;
		}

		if (name !== 'script' && name !== 'link') continue;
		assetSeen = true;

		const value = attributes.get(name === 'script' ? 'src' : 'href');
		if (value === undefined) {
			if (name === 'script') inlineScript = true;
		} else if (value.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(value)) {
			problems.push(`Asset path "${value}" must be relative (./...) or the window is blank under file://`);
		}
	}

	if (policies !== 1 || !wellPlaced) {
		problems.unshift(
			`The page must carry exactly one Content-Security-Policy meta tag with: ${strictCsp}, in the head before any script or link`
		);
	}
	if (inlineScript) problems.push('Inline scripts are not allowed: script-src is self only');

	return problems;
}

/** Looser CSP on the dev server, a hard check of the strict one on build. */
export function cspPlugin(): Plugin {
	let command: 'build' | 'serve' = 'build';
	return {
		name: 'flow-photographer-csp',
		configResolved(config) {
			command = config.command;
		},
		transformIndexHtml: {
			order: 'post',
			handler(html) {
				if (command === 'serve') {
					return html.replace(cspMeta, (meta, content: string) => meta.replace(content, devCsp));
				}
				const problems = checkBuiltHtml(html);
				if (problems.length > 0) {
					throw new Error(`index.html breaks the window's security rules:\n- ${problems.join('\n- ')}`);
				}
				return html;
			},
		},
	};
}
