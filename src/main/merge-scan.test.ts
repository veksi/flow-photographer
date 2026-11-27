import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Flow, FlowEdit, FlowList, FlowState, ScannedFlow } from '../shared/types.ts';
import { createFlowStore } from './flows.ts';
import { mergeScan } from './merge-scan.ts';

const projectId = '6f1c2a4e-9b3d-4c8e-a1f2-3d4e5f6a7b8c';
const t0 = '2026-11-27T10:00:00.000Z';
const tEdit = '2026-11-27T12:00:00.000Z';
const t1 = '2026-11-28T10:00:00.000Z';

const empty: FlowList = { scannedAt: null, dismissed: [], flows: [] };

const checkout: ScannedFlow = {
	id: 'checkout',
	name: 'Checkout',
	start: '/checkout',
	access: 'unknown',
	screens: [
		{ id: 'cart', name: 'Cart', kind: 'page' },
		{ id: 'empty', name: 'Empty cart', kind: 'state' },
	],
};

const logIn: ScannedFlow = { id: 'log-in', name: 'Log in', start: '/login', access: 'logged-out', screens: [] };

/** A flow as the editor sends it, with `change` applied. */
const edit = (flow: Flow, change: Partial<FlowEdit> = {}): FlowEdit => ({
	id: flow.id,
	name: flow.name,
	start: flow.start,
	access: flow.access,
	state: flow.state,
	screens: flow.screens.map(({ id, name, kind, deleted }) => ({ id, name, kind, deleted })),
	...change,
});

/**
 * One scan at `t0`, then the designer's changes through the store's edit path. `change` gets the
 * scanned flows and returns what the editor sends.
 */
async function base(
	scan: ScannedFlow[] = [checkout],
	change?: (flows: Flow[]) => FlowEdit[],
	dismissed: string[] = [],
	/** More scans before the designer's changes, as the lists the scan returns. */
	laterScans: ScannedFlow[][] = []
): Promise<FlowList> {
	const store = createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-merge-')) });
	let { list } = await store.applyScan(projectId, scan, t0);

	for (const later of laterScans) list = (await store.applyScan(projectId, later, t0)).list;
	if (!change) return { ...list, dismissed };

	const saved = await store.saveEdits(projectId, change(list.flows), tEdit);

	assert.ok(saved.ok);

	return { ...saved.list, dismissed };
}

/** The checkout flow of a list, which every test starts from. */
const only = (list: FlowList): Flow => {
	const flow = list.flows[0];

	assert.ok(flow);

	return flow;
};

const none = { flows: 0, screens: 0, leftOut: 0, conflicts: 0 };

test('a first scan adds every flow and screen', () => {
	const { list, summary } = mergeScan(empty, [logIn, checkout], t1);

	assert.equal(list.scannedAt, t1);
	assert.deepEqual(
		list.flows.map((f) => [f.id, f.origin, f.accessFrom, f.missing, f.state, f.hiddenAt]),
		[
			['log-in', 'scan', 'scan', false, 'active', null],
			['checkout', 'scan', 'scan', false, 'active', null],
		]
	);
	assert.deepEqual(
		list.flows[1]?.screens.map((s) => [s.id, s.kind, s.origin, s.missing, s.deleted]),
		[
			['cart', 'page', 'scan', false, false],
			['empty', 'state', 'scan', false, false],
		]
	);
	assert.deepEqual(summary, { ...none, flows: 2 });
});

test('the first scan marks nothing as new', () => {
	const { list, summary } = mergeScan(empty, [logIn, checkout], t1);

	assert.deepEqual(
		list.flows.map((f) => f.addedAt),
		[null, null]
	);
	assert.equal(summary.flows, list.flows.length);
});

test('an existing flow and its screens keep name, start, kind and order', async () => {
	const { list, summary } = mergeScan(
		await base(),
		[
			{
				...checkout,
				name: 'Pay',
				start: '/pay',
				screens: [
					{ id: 'empty', name: 'Nothing in the cart', kind: 'page' },
					{ id: 'cart', name: 'Basket', kind: 'page' },
				],
			},
		],
		t1
	);
	const flow = only(list);

	assert.deepEqual([flow.name, flow.start, flow.edited], ['Checkout', '/checkout', false]);
	assert.deepEqual(
		flow.screens.map((s) => [s.id, s.name, s.kind, s.edited]),
		[
			['cart', 'Cart', 'page', false],
			['empty', 'Empty cart', 'state', false],
		]
	);
	assert.deepEqual(summary, none);
});

test('a new screen goes at the end of its flow', async () => {
	const { list, summary } = mergeScan(
		await base(),
		[
			{
				...checkout,
				screens: [
					{ id: 'cart', name: 'Cart', kind: 'page' },
					{ id: 'address', name: 'Address', kind: 'page' },
					{ id: 'empty', name: 'Empty cart', kind: 'state' },
				],
			},
		],
		t1
	);

	assert.deepEqual(
		only(list).screens.map((s) => s.id),
		['cart', 'empty', 'address']
	);
	assert.deepEqual(summary, { flows: 0, screens: 1, leftOut: 0, conflicts: 0 });
});

test('a deleted screen stays deleted and is not added back', async () => {
	const { list, summary } = mergeScan(
		await base([checkout], ([flow]) => [
			edit(flow!, { screens: edit(flow!).screens.map((s) => ({ ...s, deleted: s.id === 'empty' })) }),
		]),
		[checkout],
		t1
	);
	const screens = only(list).screens;

	assert.equal(screens.length, 2);
	assert.equal(screens.find((s) => s.id === 'empty')?.deleted, true);
	assert.equal(summary.screens, 0);
});

for (const state of ['ignored', 'deleted'] as FlowState[]) {
	test(`a flow that is ${state} keeps its state and gets no new screens`, async () => {
		const stored = await base([checkout], ([flow]) => [edit(flow!, { state })]);
		const { list, summary } = mergeScan(
			stored,
			[
				{
					...checkout,
					name: 'Pay',
					start: '/pay',
					screens: [...checkout.screens, { id: 'address', name: 'Address', kind: 'page' }],
				},
			],
			t1
		);
		const flow = only(list);

		assert.equal(flow.state, state);
		assert.equal(flow.hiddenAt, tEdit);
		assert.deepEqual([flow.name, flow.start], ['Checkout', '/checkout']);
		assert.equal(flow.screens.length, 2);
		assert.deepEqual(summary, none);
	});
}

for (const state of ['ignored', 'deleted'] as FlowState[]) {
	test(`a scan leaves the access of a flow that is ${state} alone`, async () => {
		const stored = await base([checkout], ([flow]) => [edit(flow!, { state })]);
		const { list } = mergeScan(stored, [{ ...checkout, access: 'logged-in' }], t1);

		assert.deepEqual([only(list).access, only(list).accessFrom], ['unknown', 'scan']);
	});
}

test('a deleted flow is not added back', async () => {
	const { list, summary } = mergeScan(
		await base([checkout], ([flow]) => [edit(flow!, { state: 'deleted' })]),
		[checkout],
		t1
	);

	assert.deepEqual(
		list.flows.map((f) => [f.id, f.state]),
		[['checkout', 'deleted']]
	);
	assert.equal(summary.flows, 0);
});

test('"Not sure" access is filled in; a set access is not', async () => {
	const pairs = (list: FlowList) => [only(list).access, only(list).accessFrom];

	assert.deepEqual(pairs(mergeScan(await base(), [{ ...checkout, access: 'logged-in' }], t1).list), [
		'logged-in',
		'scan',
	]);

	const byDesigner = await base([checkout], ([flow]) => [edit(flow!, { access: 'logged-out' })]);

	assert.deepEqual(pairs(mergeScan(byDesigner, [{ ...checkout, access: 'logged-in' }], t1).list), [
		'logged-out',
		'designer',
	]);

	const earlier = await base([{ ...checkout, access: 'logged-in' }]);

	assert.deepEqual(pairs(mergeScan(earlier, [{ ...checkout, access: 'logged-out' }], t1).list), ['logged-in', 'scan']);
});

test('what a scan no longer finds is marked, and the mark clears when it is back', async () => {
	const marks = (list: FlowList) => [only(list).missing, ...only(list).screens.map((s) => s.missing)];
	const gone = mergeScan(await base(), [], t1).list;

	assert.deepEqual(marks(gone), [true, true, true]);
	assert.equal(gone.scannedAt, t1);

	const back = mergeScan(gone, [checkout], t1);

	assert.deepEqual(marks(back.list), [false, false, false]);
	assert.deepEqual(back.summary, none);
});

test('a scan leaves the not-found mark of a deleted screen alone', async () => {
	const deleteEmpty = ([flow]: Flow[]) => [
		edit(flow!, { screens: edit(flow!).screens.map((s) => ({ ...s, deleted: s.id === 'empty' })) }),
	];
	const marks = (list: FlowList) => [only(list).missing, ...only(list).screens.map((s) => s.missing)];
	const cartOnly = [{ ...checkout, screens: [{ id: 'cart', name: 'Cart', kind: 'page' as const }] }];

	// Not marked when it was deleted: stays unmarked while the scan returns nothing.
	const unmarked = await base([checkout], deleteEmpty);

	assert.deepEqual(marks(mergeScan(unmarked, [], t1).list), [true, true, false]);
	assert.deepEqual(marks(mergeScan(unmarked, cartOnly, t1).list), [false, false, false]);

	// Marked when it was deleted: stays marked while the scan returns it.
	const marked = await base([checkout], deleteEmpty, [], [[]]);

	assert.deepEqual(marks(marked), [true, true, true]);
	assert.deepEqual(marks(mergeScan(marked, [checkout], t1).list), [false, false, true]);
});

for (const state of ['ignored', 'deleted'] as FlowState[]) {
	for (const missing of [false, true]) {
		test(`a scan leaves the not-found mark of a flow that is ${state}, and its screens, alone (marked: ${missing})`, async () => {
			const marks = (list: FlowList) => [only(list).missing, ...only(list).screens.map((s) => s.missing)];
			const hidden = await base([checkout], ([flow]) => [edit(flow!, { state })], [], missing ? [[]] : []);
			const expected = [missing, missing, missing];

			assert.deepEqual(marks(hidden), expected);
			assert.deepEqual(marks(mergeScan(hidden, [], t1).list), expected);
			assert.deepEqual(marks(mergeScan(hidden, [checkout], t1).list), expected);
		});
	}
}

test('a scan keeps what the designer renamed or changed, and the order of screens', async () => {
	const stored = await base([checkout], ([flow]) => [
		edit(flow!, {
			name: 'Pay for the order',
			start: '/pay',
			screens: [
				{ id: 'cart', name: 'Basket', kind: 'state', deleted: false },
				{ id: 'empty', name: 'Empty cart', kind: 'state', deleted: false },
			],
		}),
	]);

	assert.deepEqual([only(stored).edited, only(stored).screens[0]?.edited], [true, true]);

	const { list } = mergeScan(
		stored,
		[
			{
				...checkout,
				name: 'Checkout again',
				start: '/checkout-v2',
				screens: [
					{ id: 'empty', name: 'Nothing here', kind: 'state' },
					{ id: 'cart', name: 'Cart page', kind: 'page' },
				],
			},
		],
		t1
	);
	const flow = only(list);

	assert.deepEqual([flow.name, flow.start], ['Pay for the order', '/pay']);
	assert.deepEqual(
		flow.screens.map((s) => [s.id, s.name, s.kind]),
		[
			['cart', 'Basket', 'state'],
			['empty', 'Empty cart', 'state'],
		]
	);
});

test('a flow the designer added is never marked missing', async () => {
	const own: FlowEdit = { name: 'My flow', start: '/mine', access: 'unknown', state: 'active', screens: [] };
	const stored = await base([checkout], ([flow]) => [edit(flow!), own]);
	const { list } = mergeScan(stored, [], t1);

	assert.deepEqual(
		list.flows.map((f) => [f.id, f.missing]),
		[
			['checkout', true],
			['my-flow', false],
		]
	);
});

test('a new flow goes at the end, active, with the scan’s time', async () => {
	const { list, summary } = mergeScan(await base(), [checkout, logIn], t1);
	const last = list.flows.at(-1);

	assert.equal(last?.id, 'log-in');
	assert.deepEqual([last?.state, last?.addedAt, last?.hiddenAt], ['active', t1, null]);
	assert.equal(list.flows.length, 2);
	assert.deepEqual(summary, { ...none, flows: 1 });
});

test('legacy dismissed ids are never added back', async () => {
	const { list, summary } = mergeScan(
		await base([checkout], undefined, ['old']),
		[checkout, { ...logIn, id: 'old' }],
		t1
	);

	assert.deepEqual(
		list.flows.map((f) => f.id),
		['checkout']
	);
	assert.equal(summary.flows, 0);
});

test('a scan stops adding at 500 flows and counts what it left out', () => {
	const flows = (round: number, count: number): ScannedFlow[] =>
		Array.from({ length: count }, (_, i) => ({
			id: `r${round}-${i}`,
			name: `Flow ${i}`,
			start: '/x',
			access: 'unknown',
			screens: [],
		}));
	let list = empty;

	for (let round = 0; round < 12; round++) list = mergeScan(list, flows(round, 40), t0).list;
	list = mergeScan(list, flows(12, 19), t0).list;
	assert.equal(list.flows.length, 499);

	const result = mergeScan(list, flows(13, 3), t1);

	assert.equal(result.list.flows.length, 500);
	assert.deepEqual(result.summary, { flows: 1, screens: 0, leftOut: 2, conflicts: 0 });
});

test('a rescan without ids matches flows and screens by name', () => {
	const noIds: ScannedFlow[] = [
		{ name: 'Offers', start: '/offers', access: 'unknown', screens: [{ name: 'Offer list', kind: 'page' }] },
		{ name: 'Log in', start: '/login', access: 'logged-out', screens: [] },
	];
	const first = mergeScan({ ...empty, dismissed: ['log-in'] }, noIds, t0).list;
	const second = mergeScan(first, noIds, t1);

	assert.deepEqual(
		second.list.flows.map((f) => [f.id, f.missing]),
		[['offers', false]]
	);
	assert.deepEqual(
		second.list.flows[0]?.screens.map((s) => [s.id, s.missing]),
		[['offer-list', false]]
	);
	assert.deepEqual(second.summary, none);
});

test('a scanned id that clashes or is missing gets a unique slug', () => {
	const { list } = mergeScan(
		empty,
		[
			{ name: 'Offers', start: '/offers', access: 'unknown', screens: [] },
			{ id: 'offers', name: 'Offers list', start: '/offers', access: 'unknown', screens: [] },
		],
		t0
	);

	assert.deepEqual(
		list.flows.map((f) => f.id),
		['offers', 'offers-2']
	);
});

test('two flows with the same name in one scan keep their ids across rescans', () => {
	const twins: ScannedFlow[] = [
		{ name: 'Offers', start: '/offers', access: 'unknown', screens: [] },
		{ name: 'Offers', start: '/offers/archive', access: 'unknown', screens: [] },
	];
	const second = mergeScan(mergeScan(empty, twins, t0).list, twins, t1).list;

	assert.deepEqual(
		second.flows.map((f) => [f.id, f.start, f.missing]),
		[
			['offers', '/offers', false],
			['offers-2', '/offers/archive', false],
		]
	);
});
