import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hostKey, isSameHost } from './address.ts';

test('hostKey ignores scheme and www, keeps the port', () => {
	assert.equal(hostKey('http://www.Example.com/a'), 'example.com');
	assert.equal(hostKey('https://example.com:8443/'), 'example.com:8443');
	assert.equal(hostKey('ftp://example.com'), null);
	assert.equal(hostKey('not a url'), null);
});

test('isSameHost', () => {
	assert.ok(isSameHost('https://www.example.com/dashboard', 'http://example.com'));
	assert.ok(!isSameHost('http://localhost:4000/', 'http://localhost:3000/app/'));
	assert.ok(!isSameHost('https://login.microsoftonline.com/x', 'https://example.com'));
});
