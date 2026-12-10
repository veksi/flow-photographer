import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCovered } from './covered.ts';

test('a new segment is covered in paths whatever it looks like', () => {
	const covered = createCovered();

	covered.see('http://t.test/entry/example');
	covered.learn('http://t.test/entry/abcdefgh/documents?k=zzzzzz');
	assert.equal(covered.coverPath('/entry/abcdefgh/documents'), '/entry/{by-hand}/{by-hand-2}');
	assert.equal(covered.coverPath('/entry/abcdefgh/sign?k=zzzzzz'), '/entry/{by-hand}/sign?k={by-hand-3}');
	assert.equal(covered.coverPath('/entry/example'), '/entry/example');
});

test('in other text only id-like or long parts are covered', () => {
	const covered = createCovered();

	covered.see('http://t.test/s/list');
	covered.learn('http://t.test/s/tok42x9/documents/' + 'q'.repeat(16));
	assert.equal(covered.coverText('Your documents for tok42x9'), 'Your documents for {by-hand}');
	assert.equal(covered.coverText('id ' + 'q'.repeat(16)), 'id {by-hand-3}');
});

test('fill puts the parts back, and refuses a marker never learned', () => {
	const covered = createCovered();

	assert.equal(covered.fill('/entry/{by-hand}'), null);
	covered.see('http://t.test/entry/example');
	covered.learn('http://t.test/entry/abcdefgh');
	assert.equal(covered.fill('/entry/{by-hand}/sign'), '/entry/abcdefgh/sign');
	assert.equal(covered.fill('/offers'), '/offers');
	assert.equal(covered.fill('/x/{by-hand-9}'), null);
});

test('a hash route is covered like a path', () => {
	const covered = createCovered();

	covered.see('http://t.test/app#/s/list');
	covered.learn('http://t.test/app#/s/tok42x9');
	assert.equal(covered.coverPath('/app#/s/tok42x9'), '/app#/s/{by-hand}');
	assert.equal(covered.coverPath('/app#/s/list'), '/app#/s/list');
	assert.equal(covered.fill('/app#/s/{by-hand}'), '/app#/s/tok42x9');
});

test('a second step by hand adds markers and keeps the first', () => {
	const covered = createCovered();

	covered.see('http://t.test/entry/example/sign');
	covered.learn('http://t.test/entry/abcdefgh');
	// The page the designer left is seen again before the next step: it never un-covers a part.
	covered.see('http://t.test/entry/abcdefgh');
	covered.learn('http://t.test/entry/abcdefgh/sign/ijklmnop?k=qrstuvwx');
	assert.equal(
		covered.coverPath('/entry/abcdefgh/sign/ijklmnop?k=qrstuvwx'),
		'/entry/{by-hand}/sign/{by-hand-2}?k={by-hand-3}'
	);
	assert.equal(
		covered.fill('/entry/{by-hand}/sign/{by-hand-2}?k={by-hand-3}'),
		'/entry/abcdefgh/sign/ijklmnop?k=qrstuvwx'
	);
	assert.equal(covered.has(), true);
});

test('seeing a covered part again does not uncover it', () => {
	const covered = createCovered();

	covered.see('http://t.test/entry/example');
	covered.learn('http://t.test/entry/abcd1234');
	covered.see('http://t.test/entry/abcd1234');
	assert.equal(covered.coverPath('/entry/abcd1234'), '/entry/{by-hand}');
	assert.equal(covered.coverText('code abcd1234'), 'code {by-hand}');
});

test('a longer part is replaced before a shorter one it contains', () => {
	const covered = createCovered();

	covered.see('http://t.test/');
	covered.learn('http://t.test/ab12cd/ab12cd34ef');
	assert.equal(covered.coverText('ab12cd34ef then ab12cd'), '{by-hand-2} then {by-hand}');
});

test('a part with an encoded character is covered in both forms', () => {
	const covered = createCovered();
	const written = 'ab%20cd' + 'x'.repeat(14);

	covered.see('http://t.test/s/list');
	covered.learn(`http://t.test/s/${written}`);
	assert.equal(covered.coverPath(`/s/${written}`), '/s/{by-hand}');
	assert.equal(covered.coverText('for ab cd' + 'x'.repeat(14)), 'for {by-hand}');
	assert.equal(covered.fill('/s/{by-hand}'), `/s/${written}`);
});

test('a bad address changes nothing', () => {
	const covered = createCovered();

	covered.see('not an address');
	covered.learn('not an address');
	assert.equal(covered.has(), false);
});

test('nothing learned: every text and path comes back as given', () => {
	const covered = createCovered();

	covered.see('http://t.test/entry/example');
	assert.equal(covered.has(), false);
	assert.equal(covered.coverPath('/entry/abcdefgh?k=zzzzzz#/s/tok42x9'), '/entry/abcdefgh?k=zzzzzz#/s/tok42x9');
	assert.equal(covered.coverText('Your documents for tok42x9'), 'Your documents for tok42x9');
	assert.equal(covered.fill('/entry/abcdefgh'), '/entry/abcdefgh');
});

test('a marker already in a text is kept whole, even when a covered part is a digit', () => {
	const covered = createCovered();

	covered.see('http://t.test/s/list');
	covered.learn('http://t.test/s/1/2');
	assert.equal(covered.coverText('/x/{by-hand-2} and 2'), '/x/{by-hand-2} and {by-hand-2}');
	assert.equal(covered.coverText('/x/{by-hand} and 1'), '/x/{by-hand} and {by-hand}');
});

test('in a text a short part is covered only as a whole word', () => {
	const covered = createCovered();

	covered.see('http://t.test/s/list');
	covered.learn('http://t.test/s/1');
	assert.equal(covered.coverText('Step 1 of 10'), 'Step {by-hand} of 10');
	assert.equal(covered.coverText('a1b and 1.'), 'a1b and {by-hand}.');

	const token = createCovered();

	token.see('http://t.test/s/list');
	token.learn('http://t.test/s/tok42x9');
	assert.equal(token.coverText('ref:tok42x9, xtok42x9y'), 'ref:{by-hand}, xtok42x9y');
});

test('in a text a part of 16 characters or more is covered inside a longer word too', () => {
	const covered = createCovered();
	const part = 'q'.repeat(16);

	covered.see('http://t.test/s/list');
	covered.learn(`http://t.test/s/${part}`);
	assert.equal(covered.coverText(`x${part}y`), 'x{by-hand}y');
});

test('a hash that is not a route is covered by its values', () => {
	const covered = createCovered();
	const fragment = '/a#access_token=abc123def456ghi7&state=xyz';

	covered.see('http://t.test/a');
	covered.learn(`http://t.test${fragment}`);
	assert.equal(covered.coverPath(fragment), '/a#access_token={by-hand}&state={by-hand-2}');
	assert.equal(covered.coverText('token abc123def456ghi7'), 'token {by-hand}');
	assert.equal(covered.fill('/a#access_token={by-hand}&state={by-hand-2}'), fragment);
});

test('a hash with no value is one part, and a seen one is not covered', () => {
	const covered = createCovered();

	covered.see('http://t.test/a#top');
	covered.learn('http://t.test/a#top');
	assert.equal(covered.has(), false);
	assert.equal(covered.coverPath('/a#top'), '/a#top');

	covered.learn('http://t.test/a#secret42');
	assert.equal(covered.coverPath('/a#secret42'), '/a#{by-hand}');
	assert.equal(covered.fill('/a#{by-hand}'), '/a#secret42');
});

test('in a text a short part is covered unless it is a plain route word', () => {
	const covered = createCovered();

	covered.see('http://t.test/s/list');
	covered.learn('http://t.test/s/2024-00123/AbCdEfGh/documents/sign-offer/sign_offer');
	assert.equal(
		covered.coverText('Sign offer 2024-00123 for AbCdEfGh: documents, sign-offer, sign_offer'),
		'Sign offer {by-hand} for {by-hand-2}: documents, sign-offer, sign_offer'
	);
	// In a path every learned part is covered, a route word too.
	assert.equal(covered.coverPath('/s/documents'), '/s/{by-hand-3}');
});

test('the pattern a page hides parts with finds what coverText covers', () => {
	const none = createCovered();

	none.see('http://t.test/s/list');
	assert.equal(none.textPatternSource(), null);

	const covered = createCovered();

	covered.see('http://t.test/s/list');
	covered.learn('http://t.test/s/2024-00123/documents');

	const pattern = new RegExp(covered.textPatternSource() ?? '', 'g');

	assert.equal('ref 2024-00123 in documents x2024-00123'.replace(pattern, '•'), 'ref • in documents x2024-00123');
});
