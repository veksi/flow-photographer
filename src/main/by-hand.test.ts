import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanDesignerText, designerTextProblem, markerOf } from '../shared/by-hand.ts';

test('a designer text of spaces only is empty and passes', () => {
	assert.equal(cleanDesignerText('  \n  '), '');
	assert.equal(designerTextProblem('  \n  ', 'notes'), null);
});

test('the limit itself passes and one more is refused', () => {
	assert.equal(designerTextProblem('a'.repeat(2000), 'notes'), null);
	assert.equal(designerTextProblem('a'.repeat(2001), 'notes'), 'Use at most 2000 characters.');
	assert.equal(designerTextProblem('a'.repeat(501), 'note'), 'Use at most 500 characters.');
});

test('an address is refused in any spelling, a path is not', () => {
	for (const text of ['see https://x.test/a', 'HTTPS://X.TEST', 'http://x', 'www.example.com/a']) {
		assert.equal(designerTextProblem(text, 'notes'), 'Leave addresses out of the notes: describe the page instead.');
		assert.equal(designerTextProblem(text, 'note'), 'Leave addresses out: describe what you did instead.');
	}
	assert.equal(designerTextProblem('Start at /offers/new, then Next', 'notes'), null);
});

test('a control character other than a line break is refused', () => {
	assert.equal(designerTextProblem('a\tb', 'notes'), "Remove the characters that can't be shown.");
	assert.equal(designerTextProblem('a\nb', 'notes'), null);
});

test('markers count from the second on', () => {
	assert.deepEqual([markerOf(1), markerOf(2)], ['{by-hand}', '{by-hand-2}']);
});
