import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { snapshotHash } from './snapshot-hash.ts';

describe('snapshotHash', () => {
	it('is empty unless FLOW_SNAPSHOT is set', () => {
		assert.equal(snapshotHash({ FLOW_THEME: 'dark', FLOW_VIEW: 'project' }), '');
	});

	it('passes a valid theme and view', () => {
		assert.equal(
			snapshotHash({ FLOW_SNAPSHOT: '/tmp/a.png', FLOW_THEME: 'light', FLOW_VIEW: 'flow' }),
			'theme=light&view=flow'
		);
		assert.equal(snapshotHash({ FLOW_SNAPSHOT: '/tmp/a.png', FLOW_VIEW: 'settings' }), 'view=settings');
		assert.equal(snapshotHash({ FLOW_SNAPSHOT: '/tmp/a.png', FLOW_VIEW: 'usage' }), 'view=usage');
	});

	it('drops values it does not know', () => {
		assert.equal(snapshotHash({ FLOW_SNAPSHOT: '/tmp/a.png', FLOW_THEME: 'system', FLOW_VIEW: '../x' }), '');
		assert.equal(snapshotHash({ FLOW_SNAPSHOT: '/tmp/a.png', FLOW_THEME: 'dark' }), 'theme=dark');
	});
});
