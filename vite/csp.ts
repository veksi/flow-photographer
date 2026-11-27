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

/** Problems found in the built `index.html`. Empty when it is fine to load over `file://`. */
export function checkBuiltHtml(html: string): string[] {
	const problems: string[] = [];

	const policies = [...html.matchAll(cspMeta)].map((match) => match[1]);
	if (policies.length !== 1 || policies[0] !== strictCsp) {
		problems.push(`The page must carry exactly one Content-Security-Policy meta tag with: ${strictCsp}`);
	}

	for (const tag of html.matchAll(/<(script|link)\b[^>]*>/gi)) {
		const attribute = tag[1].toLowerCase() === 'script' ? 'src' : 'href';
		const value = new RegExp(`\\s${attribute}="([^"]*)"`, 'i').exec(tag[0])?.[1];
		if (value === undefined) continue;
		if (value.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(value)) {
			problems.push(`Asset path "${value}" must be relative (./...) or the window is blank under file://`);
		}
	}

	if (/<script\b(?![^>]*\ssrc=)[^>]*>/i.test(html)) {
		problems.push('Inline scripts are not allowed: script-src is self only');
	}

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
