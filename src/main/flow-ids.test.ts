import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reservedIds, slug, uniqueId } from './flow-ids.ts';

test('uniqueId adds a number when the id is taken', () => {
	const taken = new Set(['offers']);

	assert.equal(uniqueId('offers', taken), 'offers-2');
	assert.equal(uniqueId('offers', taken), 'offers-3');
	assert.deepEqual([...taken], ['offers', 'offers-2', 'offers-3']);
});

test('uniqueId never hands out a name from Object.prototype', () => {
	assert.equal(uniqueId(slug('Constructor'), new Set()), 'constructor-2');
	assert.equal(uniqueId('constructor', new Set()), 'constructor-2');
	assert.equal(uniqueId('__proto__', new Set()), '__proto__-2');
	assert.equal(uniqueId('prototype', new Set()), 'prototype-2');
	assert.equal(uniqueId('to-string', new Set()), 'to-string'); // only exact names are reserved
});

test('every own property name of Object.prototype is reserved, and prototype too', () => {
	for (const name of [...Object.getOwnPropertyNames(Object.prototype), 'prototype']) {
		assert.ok(reservedIds.has(name), name);
	}
});
