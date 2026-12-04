import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScreenRef } from '../shared/types.ts';
import { createLinkedCompare } from './linked-compare.ts';

const refs: ScreenRef[] = [
	{ flowId: 'a', screenId: 'x' },
	{ flowId: 'a', screenId: 'y' },
	{ flowId: 'b', screenId: 'z' },
];

/** A review manager whose comparisons end when `finish` is called, or when `cancel` is. */
function fakeReviews() {
	const started: [string, ScreenRef][] = [];
	let cancels = 0;
	let finish = () => {};
	const reviews = {
		start: (projectId: string, ref: ScreenRef) => {
			started.push([projectId, ref]);

			return new Promise<void>((resolve) => (finish = resolve));
		},
		cancel: () => {
			cancels += 1;
			finish();
		},
	};
	const reached = async (count: number) => {
		while (started.length < count) await new Promise((resolve) => setTimeout(resolve, 2));
	};

	return { reviews, started, reached, finish: () => finish(), cancels: () => cancels };
}

test('linked compare: one review after another, and cancel stops the rest', async () => {
	const fake = fakeReviews();
	const linked = createLinkedCompare({ reviews: fake.reviews });
	const run = linked.start('p', refs);

	await fake.reached(1);
	assert.deepEqual(fake.started, [['p', refs[0]]], 'the second waits for the first');
	fake.finish();
	await fake.reached(2);
	assert.deepEqual(
		fake.started.map(([, ref]) => ref.screenId),
		['x', 'y']
	);

	linked.cancel();
	await run;

	assert.equal(fake.started.length, 2, 'the third never starts');
	assert.equal(fake.cancels(), 1, 'the running comparison is cancelled too');
});

test('linked compare: all screens are compared when nobody cancels, and it can run again after', async () => {
	const fake = fakeReviews();
	const linked = createLinkedCompare({ reviews: fake.reviews });
	const run = linked.start('p', refs);

	for (let count = 1; count <= refs.length; count += 1) {
		await fake.reached(count);
		fake.finish();
	}
	await run;
	assert.equal(fake.started.length, 3);

	const again = linked.start('p', refs.slice(0, 1));

	await fake.reached(4);
	fake.finish();
	await again;
	assert.equal(fake.started.length, 4);
});

test('linked compare: a second batch while one runs is ignored', async () => {
	const fake = fakeReviews();
	const linked = createLinkedCompare({ reviews: fake.reviews });
	const run = linked.start('p', refs.slice(0, 1));

	await fake.reached(1);
	await linked.start('p', refs);
	assert.equal(fake.started.length, 1);
	fake.finish();
	await run;
});

test('linked compare: a cancel with nothing running does nothing to the next batch', async () => {
	const fake = fakeReviews();
	const linked = createLinkedCompare({ reviews: fake.reviews });

	linked.cancel();

	const run = linked.start('p', refs.slice(0, 2));

	for (let count = 1; count <= 2; count += 1) {
		await fake.reached(count);
		fake.finish();
	}
	await run;
	assert.equal(fake.started.length, 2);
});

test('linked compare: cancelProject during the second review keeps the third from starting', async () => {
	const fake = fakeReviews();
	const linked = createLinkedCompare({ reviews: fake.reviews });
	const run = linked.start('p', refs);

	await fake.reached(1);
	fake.finish();
	await fake.reached(2);
	linked.cancelProject('p');
	// The caller stops the running comparison itself, as a delete does through the review manager.
	fake.finish();
	await run;

	assert.equal(fake.started.length, 2, 'the third never starts');
});

test('linked compare: cancelProject for another project changes nothing, and does nothing when idle', async () => {
	const fake = fakeReviews();
	const linked = createLinkedCompare({ reviews: fake.reviews });

	linked.cancelProject('p');

	const run = linked.start('p', refs);

	await fake.reached(1);
	linked.cancelProject('other');
	fake.finish();
	await fake.reached(2);
	linked.cancelProject('other');
	fake.finish();
	await fake.reached(3);
	fake.finish();
	await run;

	assert.equal(fake.started.length, 3);
	assert.equal(fake.cancels(), 0);
});
