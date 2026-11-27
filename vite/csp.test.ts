import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBuiltHtml, strictCsp } from './csp.ts';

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
