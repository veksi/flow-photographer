import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SharedFlowList } from '../shared/types.ts';
import { checkFlowList } from './flow-check.ts';
import { flow, sampleList, screen } from './testing/share.ts';

/** The sample list as it travels: without conflicts and the scan time. */
function shared(): SharedFlowList {
	const { flows, sharedFiles, dismissed, resolved } = sampleList();

	return { flows, sharedFiles, dismissed, resolved };
}

test('a valid list comes back the same, without unknown fields', () => {
	const list = shared();
	const raw = JSON.parse(
		JSON.stringify({
			...list,
			conflicts: sampleList().conflicts,
			scannedAt: '2026-11-29T08:00:00.000Z',
			flows: list.flows.map((item, i) =>
				i === 0
					? { ...item, secret: 'x', screens: item.screens.map((s, j) => (j === 0 ? { ...s, secret: 'x' } : s)) }
					: item
			),
		})
	);

	assert.deepEqual(checkFlowList(raw), { ok: true, list });
});

test('a list with no flows is fine', () => {
	assert.deepEqual(checkFlowList({ flows: [], sharedFiles: [], dismissed: [], resolved: [] }), {
		ok: true,
		list: { flows: [], sharedFiles: [], dismissed: [], resolved: [] },
	});
});

const brokenFlow = 'This share has a broken flow "Create an offer".';
const brokenSummary = 'This share has a broken screen "Summary" in "Create an offer".';
const brokenList = 'This share has a broken flow list.';

/** The shared list with its first flow (Create an offer) changed. */
function withOffers(change: (offers: any) => object): unknown {
	const list = shared();

	return { ...list, flows: [change(list.flows[0]), ...list.flows.slice(1)] };
}

/** The shared list with the Summary screen of Create an offer changed. */
function withSummary(change: object): unknown {
	return withOffers((offers) => ({
		...offers,
		screens: offers.screens.map((s: any) => (s.id === 'summary' ? { ...s, ...change } : s)),
	}));
}

test('each broken item is named', () => {
	const cases: [string, unknown, string][] = [
		['a start without /', withOffers((f) => ({ ...f, start: 'offers' })), brokenFlow],
		['a start on another host', withOffers((f) => ({ ...f, start: '//other.example/x' })), brokenFlow],
		['an active flow with hiddenAt', withOffers((f) => ({ ...f, hiddenAt: '2026-11-29T09:00:00.000Z' })), brokenFlow],
		['an ignored flow without hiddenAt', withOffers((f) => ({ ...f, state: 'ignored' })), brokenFlow],
		['a hiddenAt that is no time', withOffers((f) => ({ ...f, state: 'ignored', hiddenAt: 'soon' })), brokenFlow],
		['an unknown access', withOffers((f) => ({ ...f, access: 'admin' })), brokenFlow],
		['an empty name', withOffers((f) => ({ ...f, name: '  ' })), 'This share has a broken flow "offers".'],
		['a file outside the repo', withOffers((f) => ({ ...f, files: ['/etc/passwd'] })), brokenFlow],
		['a file repoPaths would clean', withOffers((f) => ({ ...f, files: ['./src/a.tsx'] })), brokenFlow],
		[
			'101 screens',
			withOffers((f) => ({ ...f, screens: Array.from({ length: 101 }, (_, i) => screen(`s${i}`, `S ${i}`)) })),
			brokenFlow,
		],
		['a screen kind', withSummary({ kind: 'modal' }), brokenSummary],
		['a screen deleted flag', withSummary({ deleted: 'yes' }), brokenSummary],
		['a screen id used twice', withSummary({ id: 'list' }), brokenSummary],
		[
			'a screen with no name',
			withSummary({ name: '' }),
			'This share has a broken screen "summary" in "Create an offer".',
		],
		[
			'a flow id used twice',
			{ ...shared(), flows: [...shared().flows, flow('offers', 'Copy', '/copy')] },
			'This share has a broken flow "Copy".',
		],
		[
			'501 flows',
			{ ...shared(), flows: Array.from({ length: 501 }, (_, i) => flow(`f${i}`, `F ${i}`, `/f${i}`)) },
			brokenList,
		],
		['a dismissed id of 121 characters', { ...shared(), dismissed: ['x'.repeat(121)] }, brokenList],
		['a shared file outside the repo', { ...shared(), sharedFiles: ['../secret'] }, brokenList],
		['no flows at all', { sharedFiles: [], dismissed: [], resolved: [] }, brokenList],
		['not an object', 'flows', brokenList],
	];

	for (const [what, value, error] of cases) {
		assert.deepEqual(checkFlowList(value), { ok: false, error }, what);
	}
});

test('a shared flow with no notes is rebuilt with empty notes', () => {
	const raw = JSON.parse(JSON.stringify(shared()));

	for (const item of raw.flows) delete item.notes;

	const checked = checkFlowList(raw);

	assert.ok(checked.ok);
	assert.deepEqual(
		checked.list.flows.map((item) => item.notes),
		['', '', '']
	);
});

test('a shared flow with notes keeps them, and one with an address is refused', () => {
	const kept = checkFlowList(withOffers((f) => ({ ...f, notes: ' Use Test d.o.o.\r\n' })));

	assert.ok(kept.ok);
	assert.equal(kept.list.flows[0].notes, 'Use Test d.o.o.');
	assert.deepEqual(checkFlowList(withOffers((f) => ({ ...f, notes: 'see https://x.test' }))), {
		ok: false,
		error: brokenFlow,
	});
	assert.deepEqual(checkFlowList(withOffers((f) => ({ ...f, notes: 5 }))), { ok: false, error: brokenFlow });
});
