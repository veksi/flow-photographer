import { describe, expect, it } from 'vitest';
import { parseSnapshotHint } from './snapshotHint.ts';

describe('parseSnapshotHint', () => {
	it('reads the theme and the view', () => {
		expect(parseSnapshotHint('#theme=light&view=flow')).toEqual({ theme: 'light', view: 'flow' });
	});

	it('reads one of them alone', () => {
		expect(parseSnapshotHint('#view=form')).toEqual({ view: 'form' });
		expect(parseSnapshotHint('#theme=dark')).toEqual({ theme: 'dark' });
		expect(parseSnapshotHint('#view=settings')).toEqual({ view: 'settings' });
		expect(parseSnapshotHint('#view=usage')).toEqual({ view: 'usage' });
		expect(parseSnapshotHint('#view=waiting')).toEqual({ view: 'waiting' });
	});

	it('ignores values and keys it does not know', () => {
		expect(parseSnapshotHint('#theme=system&view=setup&other=1')).toEqual({});
		expect(parseSnapshotHint('#theme=purple')).toEqual({});
	});

	it('returns nothing for an empty hash', () => {
		expect(parseSnapshotHint('')).toEqual({});
		expect(parseSnapshotHint('#')).toEqual({});
	});
});
