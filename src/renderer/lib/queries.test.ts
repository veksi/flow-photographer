import { describe, expect, it, test } from 'vitest';
import { keys, projectQueryKeys } from './queries.ts';

describe('keys.designReviews', () => {
	it('is the prefix of every design-review key of the project, and one of the keys a project owns', () => {
		const all = keys.designReviews('p1');
		const one = keys.designReview('p1', 'f1', 's1');

		expect(all).toEqual(['designReview', 'p1']);
		expect(one.slice(0, all.length)).toEqual(all);
		expect(projectQueryKeys('p1')).toContainEqual(all);
	});
});

test('the Figma frames are one of the keys a project owns', () => {
	expect(keys.figmaFrames('p1')).toEqual(['figmaFrames', 'p1']);
	expect(projectQueryKeys('p1')).toContainEqual(keys.figmaFrames('p1'));
});
