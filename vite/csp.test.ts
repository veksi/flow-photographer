import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBuiltHtml, cspPlugin, devCsp, strictCsp, tagAttributes } from './csp.ts';

test('checkBuiltHtml accepts the strict CSP with relative assets', () => {
	const html = `<meta http-equiv="Content-Security-Policy" content="${strictCsp}"><script type="module" src="./assets/index-a1.js"></script><link rel="stylesheet" href="./assets/index-b2.css">`;
	assert.deepEqual(checkBuiltHtml(html), []);
});

test('checkBuiltHtml rejects a missing or loosened CSP', () => {
	assert.equal(checkBuiltHtml('<html></html>').length, 1);
	assert.equal(
		checkBuiltHtml(`<meta http-equiv="Content-Security-Policy" content="${strictCsp}; script-src 'unsafe-inline'">`)
			.length,
		1
	);
});

test('checkBuiltHtml rejects absolute asset paths, which break under file://', () => {
	const html = `<meta http-equiv="Content-Security-Policy" content="${strictCsp}"><script type="module" src="/assets/index.js"></script>`;
	assert.match(checkBuiltHtml(html).join(), /relative/);
});

test('checkBuiltHtml rejects inline scripts', () => {
	const html = `<meta http-equiv="Content-Security-Policy" content="${strictCsp}"><script>alert(1)</script>`;
	assert.equal(checkBuiltHtml(html).length, 1);
});

const strictMeta = `<meta http-equiv="Content-Security-Policy" content="${strictCsp}" />`;

/** A page shaped like the one Vite builds today. */
const viteBuilt = `<!doctype html><html lang="en"><head><meta charset="UTF-8" />${strictMeta}<title>Flow Photographer</title><script type="module" crossorigin src="./assets/index-a1.js"></script><link rel="stylesheet" crossorigin href="./assets/index-b2.css"></head><body><div id="root"></div></body></html>`;

test('checkBuiltHtml finds no problem in the page Vite builds today', () => {
	assert.deepEqual(checkBuiltHtml(viteBuilt), []);
});

test('checkBuiltHtml does not count a strict meta inside a comment', () => {
	const html = `<html><head><!-- ${strictMeta} --><meta content="default-src *" http-equiv="Content-Security-Policy"></head><body></body></html>`;

	assert.ok(checkBuiltHtml(html).length >= 1);
	assert.equal(checkBuiltHtml(`<html><head><!-- ${strictMeta} --></head><body></body></html>`).length, 1);
});

test('checkBuiltHtml rejects a loose meta with its attributes reordered, in any case or quoting', () => {
	const loose = (meta: string) => `<html><head>${strictMeta}${meta}</head><body></body></html>`;

	assert.ok(checkBuiltHtml(loose(`<meta content="default-src *" http-equiv="Content-Security-Policy">`)).length >= 1);
	assert.ok(checkBuiltHtml(loose(`<META CONTENT='default-src *' HTTP-EQUIV='content-security-policy'>`)).length >= 1);
	assert.ok(checkBuiltHtml(loose(`<meta http-equiv=Content-Security-Policy content=default-src>`)).length >= 1);
});

test('checkBuiltHtml accepts the strict meta in single quotes or with the attributes reordered', () => {
	const reordered = `<meta content="${strictCsp}" http-equiv="content-security-policy">`;

	assert.deepEqual(checkBuiltHtml(`<html><head>${reordered}</head><body></body></html>`), []);
});

test('checkBuiltHtml rejects the strict meta in the body, in a template or in a noscript', () => {
	assert.ok(checkBuiltHtml(`<html><head></head><body>${strictMeta}</body></html>`).length >= 1);
	assert.ok(checkBuiltHtml(`<html><head><template>${strictMeta}</template></head><body></body></html>`).length >= 1);
	assert.ok(checkBuiltHtml(`<html><head><noscript>${strictMeta}</noscript></head><body></body></html>`).length >= 1);
});

test('checkBuiltHtml rejects the strict meta after the first script or link', () => {
	const afterScript = `<html><head><script src="./a.js"></script>${strictMeta}</head><body></body></html>`;
	const afterLink = `<html><head><link rel="stylesheet" href="./a.css">${strictMeta}</head><body></body></html>`;

	assert.ok(checkBuiltHtml(afterScript).length >= 1);
	assert.ok(checkBuiltHtml(afterLink).length >= 1);
});

test('checkBuiltHtml rejects a remote script whatever its quoting', () => {
	const remote = (script: string) => `<html><head>${strictMeta}${script}</head><body></body></html>`;

	assert.match(checkBuiltHtml(remote('<script src=https://cdn.example.com/x.js></script>')).join(), /relative/);
	assert.match(checkBuiltHtml(remote("<script src='https://cdn.example.com/x.js'></script>")).join(), /relative/);
	assert.match(checkBuiltHtml(remote('<link rel=stylesheet href=//cdn.example.com/x.css>')).join(), /relative/);
});

test('tagAttributes reads double-quoted, single-quoted and unquoted values with lower-case names', () => {
	const attributes = tagAttributes(`<META HTTP-EQUIV="Content-Security-Policy" Content='a b' data-x=y/z async>`);

	assert.deepEqual(
		[...attributes],
		[
			['http-equiv', 'Content-Security-Policy'],
			['content', 'a b'],
			['data-x', 'y/z'],
			['async', ''],
		]
	);
});

const page = (csp: string) =>
	`<html><head><meta http-equiv="Content-Security-Policy" content="${csp}" /></head><body></body></html>`;

/** Runs the plugin's HTML hook the way Vite does: `configResolved` first, then the transform. */
function transform(command: 'build' | 'serve', html: string): string {
	const plugin = cspPlugin();
	const hook = plugin.transformIndexHtml as { handler: (html: string) => string };

	(plugin.configResolved as (config: { command: string }) => void)({ command });

	return hook.handler(html);
}

const directives = (csp: string) => new Map(csp.split('; ').map((part) => [part.split(' ')[0], part]));

test('the built CSP is the exact policy of the spec', () => {
	assert.equal(
		strictCsp,
		"default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'"
	);
});

test('the dev CSP loosens exactly script-src, style-src and connect-src', () => {
	const strict = directives(strictCsp);
	const dev = directives(devCsp);

	assert.deepEqual([...dev.keys()], [...strict.keys()]);

	const changed = [...strict.keys()].filter((name) => strict.get(name) !== dev.get(name));

	assert.deepEqual(changed, ['script-src', 'style-src', 'connect-src']);
	assert.equal(dev.get('script-src'), "script-src 'self' 'unsafe-inline'");
	assert.equal(dev.get('style-src'), "style-src 'self' 'unsafe-inline'");
	assert.equal(dev.get('connect-src'), 'connect-src ws://localhost:*');
});

test('the dev server page gets the dev CSP, and the build keeps the strict one untouched', () => {
	assert.equal(transform('serve', page(strictCsp)), page(devCsp));

	const built = page(strictCsp).replace('</body>', '<script type="module" src="./assets/index.js"></script></body>');

	assert.equal(transform('build', built), built);
});

test('the build hook throws when the page breaks the rules', () => {
	assert.throws(() => transform('build', page(devCsp)), /security rules/);
	assert.throws(() => transform('build', '<html></html>'), /Content-Security-Policy/);
	assert.throws(
		() => transform('build', `${page(strictCsp)}<script type="module" src="/assets/index.js"></script>`),
		/relative/
	);
});
