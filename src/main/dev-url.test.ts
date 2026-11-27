import assert from 'node:assert/strict';
import { test } from 'node:test';
import { devUrl } from './dev-url.ts';

test('no address means the built window', () => {
	assert.equal(devUrl(undefined), null);
	assert.equal(devUrl(''), null);
});

test('a localhost address is accepted', () => {
	assert.equal(devUrl('http://localhost:5173/'), 'http://localhost:5173/');
	assert.equal(devUrl('http://localhost:5173'), 'http://localhost:5173/');
});

test('anything but an http localhost address is refused', () => {
	for (const value of [
		'https://localhost:5173/',
		'http://example.com/',
		'http://localhost.example.com:5173/',
		'http://user@localhost:5173/',
		'http://127.0.0.1:5173/',
		'file:///tmp/index.html',
		'javascript:alert(1)',
		'localhost:5173',
		'not an address',
	]) {
		assert.throws(() => devUrl(value), /FLOW_DEV_URL/, value);
	}
});
