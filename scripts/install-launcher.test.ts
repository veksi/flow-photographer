import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appleScriptString } from './install-launcher.ts';

test('appleScriptString escapes backslashes and double quotes, as the shell script did', () => {
	// Expected values are what `sed 's/\\/\\\\/g; s/"/\\"/g'` printed for the same paths.
	assert.equal(appleScriptString('/Users/me/flow-photographer'), '/Users/me/flow-photographer');
	assert.equal(appleScriptString('/Users/a"b\\c/x\\"y'), '/Users/a\\"b\\\\c/x\\\\\\"y');
	assert.equal(appleScriptString('"'), '\\"');
	assert.equal(appleScriptString('\\'), '\\\\');
});

test('appleScriptString leaves spaces and other characters alone', () => {
	assert.equal(appleScriptString("/Users/me/My Work/it's here"), "/Users/me/My Work/it's here");
});
