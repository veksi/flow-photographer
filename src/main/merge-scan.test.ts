import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Flow, FlowEdit, FlowList, FlowState, ScannedFlow } from '../shared/types.ts';
import { createFlowStore } from './flows.ts';
import { flowKey, mergeScan, newFlow, parseKey, screenKey } from './merge-scan.ts';

const projectId = '6f1c2a4e-9b3d-4c8e-a1f2-3d4e5f6a7b8c';
const t0 = '2026-11-27T10:00:00.000Z';
const tEdit = '2026-11-27T12:00:00.000Z';
const t1 = '2026-11-28T10:00:00.000Z';

const empty: FlowList = { scannedAt: null, dismissed: [], flows: [], conflicts: [], resolved: [], sharedFiles: [] };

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

const sign: ScannedFlow = {
	id: 'sign',
	name: 'Sign',
	start: '/contracts/1/sign',
	access: 'logged-in',
	screens: [{ id: 'pad', name: 'Signature pad', kind: 'page' }],
};

/** `sign` deleted by the designer, and `checkout` active with its screen `empty` deleted. */
const withHidden = () =>
	base([sign, checkout], ([signFlow, checkoutFlow]) => [
		edit(signFlow!, { state: 'deleted' }),
		edit(checkoutFlow!, { screens: edit(checkoutFlow!).screens.map((s) => ({ ...s, deleted: s.id === 'empty' })) }),
	]);

const signature: ScannedFlow = {
	id: 'signature',
	name: 'Signature',
	start: '/contracts/1/signature',
	access: 'logged-in',
	screens: [],
	similarTo: { id: 'sign', reason: 'The route moved.' },
};

const signatureKey = flowKey('signature', '/contracts/1/signature');

const ids = (list: FlowList) => list.flows.map((f) => f.id);

test("Claude's similarTo keeps a new flow out as a pending conflict", async () => {
	const { list, summary } = mergeScan(await withHidden(), [sign, checkout, signature], t1);

	assert.deepEqual(ids(list), ['sign', 'checkout']);
	assert.equal(list.conflicts.length, 1);
	assert.deepEqual(list.conflicts[0], {
		id: signatureKey,
		kind: 'flow',
		item: { id: 'signature', name: 'Signature', start: '/contracts/1/signature', access: 'logged-in', screens: [] },
		hiddenId: 'sign',
		reason: 'The route moved.',
		from: 'claude',
	});
	assert.deepEqual(summary, { ...none, conflicts: 1 });
});

test('the app flags a new flow with a hidden flow’s start path', async () => {
	const twin: ScannedFlow = {
		id: 'sign-2',
		name: 'Sign again',
		start: '/contracts/1/sign/',
		access: 'logged-in',
		screens: [],
	};
	const { list, summary } = mergeScan(await withHidden(), [twin], t1);
	const [conflict] = list.conflicts;

	assert.deepEqual(ids(list), ['sign', 'checkout']);
	assert.deepEqual(
		[conflict?.kind, conflict?.from, conflict?.reason, conflict?.hiddenId, conflict?.id],
		['flow', 'app', 'Same start path', 'sign', flowKey('sign-2', '/contracts/1/sign/')]
	);
	assert.equal(summary.flows, 0);
});

test('the app flags a new screen with a deleted screen’s name in the same flow', async () => {
	const { list, summary } = mergeScan(
		await withHidden(),
		[{ ...checkout, screens: [...checkout.screens, { id: 'no-items', name: ' empty CART ', kind: 'state' }] }],
		t1
	);
	const [conflict] = list.conflicts;

	assert.equal(conflict?.kind, 'screen');
	assert.deepEqual(conflict, {
		id: screenKey('checkout', 'no-items', ' empty CART '),
		kind: 'screen',
		flowId: 'checkout',
		item: { id: 'no-items', name: ' empty CART ', kind: 'state' },
		hiddenId: 'empty',
		reason: 'Same name',
		from: 'app',
	});
	assert.deepEqual(
		list.flows.find((f) => f.id === 'checkout')?.screens.map((s) => s.id),
		['cart', 'empty']
	);
	assert.equal(summary.screens, 0);
});

test('a screen’s similarTo names a deleted screen of its flow, and Claude’s reason wins', async () => {
	const { list, summary } = mergeScan(
		await withHidden(),
		[
			{
				...checkout,
				screens: [
					...checkout.screens,
					{
						id: 'no-items',
						name: 'Empty cart',
						kind: 'state',
						similarTo: { id: 'empty', reason: 'The same empty state.' },
					},
					{
						id: 'basket-empty',
						name: 'Nothing here',
						kind: 'state',
						similarTo: { id: 'empty', reason: 'Looks alike.' },
					},
				],
			},
		],
		t1
	);

	assert.deepEqual(
		list.conflicts.map((c) => [c.kind, c.from, c.reason, c.hiddenId]),
		[
			['screen', 'claude', 'The same empty state.', 'empty'],
			['screen', 'claude', 'Looks alike.', 'empty'],
		]
	);
	assert.deepEqual(summary, { ...none, conflicts: 2 });
});

test("Claude's reason wins when both checks match", async () => {
	const both = { ...signature, start: '/contracts/1/sign' };
	const { list } = mergeScan(await withHidden(), [both], t1);

	assert.deepEqual(
		list.conflicts.map((c) => [c.from, c.reason]),
		[['claude', 'The route moved.']]
	);
});

test('a similarTo that names an active flow or an unknown id is not a conflict', async () => {
	const { list, summary } = mergeScan(
		await withHidden(),
		[
			{ ...logIn, similarTo: { id: 'checkout', reason: 'Alike.' } },
			{
				id: 'help',
				name: 'Help',
				start: '/help',
				access: 'unknown',
				screens: [],
				similarTo: { id: 'nope', reason: 'Alike.' },
			},
		],
		t1
	);

	assert.deepEqual(
		list.flows.map((f) => [f.id, f.state]),
		[
			['sign', 'deleted'],
			['checkout', 'active'],
			['log-in', 'active'],
			['help', 'active'],
		]
	);
	assert.deepEqual(list.conflicts, []);
	assert.deepEqual(summary, { ...none, flows: 2 });
});

test('the same suspect on the next scan is pending once', async () => {
	const first = mergeScan(await withHidden(), [signature], t1).list;
	const second = mergeScan(first, [signature], t1);

	assert.equal(second.list.conflicts.length, 1);
	assert.equal(second.summary.conflicts, 1);
	assert.deepEqual(ids(second.list), ['sign', 'checkout']);
});

test('two new flows pointing at one hidden flow are two conflicts', async () => {
	const eSign: ScannedFlow = { ...signature, id: 'e-sign', name: 'E-sign', start: '/e-sign' };
	const { list } = mergeScan(await withHidden(), [signature, eSign], t1);

	assert.deepEqual(
		list.conflicts.map((c) => [c.id, c.hiddenId]),
		[
			[signatureKey, 'sign'],
			[flowKey('e-sign', '/e-sign'), 'sign'],
		]
	);
	assert.deepEqual(ids(list), ['sign', 'checkout']);
});

test('a dropped item is dropped again without asking', async () => {
	const stored = { ...(await withHidden()), resolved: [signatureKey] };
	const { list, summary } = mergeScan(stored, [signature], t1);

	assert.deepEqual(list.conflicts, []);
	assert.deepEqual(ids(list), ['sign', 'checkout']);
	assert.deepEqual(list.resolved, [signatureKey]);
	assert.deepEqual(summary, none);
});

test('the same item coming back changed is asked about again', async () => {
	const stored = { ...(await withHidden()), resolved: [signatureKey] };
	const { list } = mergeScan(stored, [{ ...signature, start: '/contracts/1/e-signature' }], t1);

	assert.deepEqual(
		list.conflicts.map((c) => c.id),
		[flowKey('signature', '/contracts/1/e-signature')]
	);
});

test('a dropped screen is dropped again without asking', async () => {
	const dup = { id: 'no-items', name: 'Empty cart', kind: 'state' as const };
	const stored = { ...(await withHidden()), resolved: [screenKey('checkout', 'no-items', 'Empty cart')] };
	const { list, summary } = mergeScan(stored, [{ ...checkout, screens: [...checkout.screens, dup] }], t1);

	assert.deepEqual(list.conflicts, []);
	assert.equal(list.flows[1]?.screens.length, 2);
	assert.deepEqual(summary, none);
});

test('a dropped flow stays dropped after the hidden flow it resembled is restored', async () => {
	const store = createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-merge-')) });

	await store.applyScan(projectId, [sign, checkout], t0);

	const hidden = await store.saveEdits(
		projectId,
		[edit((await store.get(projectId)).flows[0]!, { state: 'deleted' })],
		tEdit
	);

	assert.ok(hidden.ok);

	const restored = await store.saveEdits(projectId, [edit(hidden.list.flows[0]!, { state: 'active' })], tEdit);

	assert.ok(restored.ok);

	const { list, summary } = mergeScan({ ...restored.list, resolved: [signatureKey] }, [signature], t1);

	assert.deepEqual(ids(list), ['sign', 'checkout']);
	assert.deepEqual(list.conflicts, []);
	assert.deepEqual(summary, none);
});

test('a dropped screen stays dropped after the deleted screen it resembled is restored', async () => {
	const dup = { id: 'no-items', name: 'Empty cart', kind: 'state' as const };
	const stored = await withHidden();
	const flow = stored.flows[1]!;
	const store = createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-merge-')) });

	await store.applyScan(projectId, [sign, checkout], t0);

	const restored = await store.saveEdits(
		projectId,
		[edit(flow, { screens: edit(flow).screens.map((s) => ({ ...s, deleted: false })) })],
		tEdit
	);

	assert.ok(restored.ok);

	const { list, summary } = mergeScan(
		{ ...restored.list, resolved: [screenKey('checkout', 'no-items', 'Empty cart')] },
		[{ ...checkout, screens: [...checkout.screens, dup] }],
		t1
	);

	assert.deepEqual(list.conflicts, []);
	assert.deepEqual(
		list.flows.find((f) => f.id === 'checkout')?.screens.map((s) => s.id),
		['cart', 'empty']
	);
	assert.deepEqual(summary, none);
});

test('a dropped item is not counted as left out when the list is full', async () => {
	const full: FlowList = {
		...empty,
		resolved: [signatureKey],
		flows: Array.from({ length: 500 }, (_, i) =>
			newFlow({ name: 'Flow', start: '/x', access: 'unknown', screens: [] }, `f${i}`, null)
		),
	};
	const plain: ScannedFlow = {
		id: 'signature',
		name: 'Signature',
		start: '/contracts/1/signature',
		access: 'logged-in',
		screens: [],
	};
	const { list, summary } = mergeScan(full, [plain], t1);

	assert.equal(list.flows.length, 500);
	assert.deepEqual(summary, none);
});

test('a flow key ignores a trailing slash and spaces in the start path', () => {
	assert.equal(flowKey('a', '/offers/'), flowKey('a', ' /offers'));
	assert.equal(flowKey('a', '/'), JSON.stringify(['flow', 'a', '/']));
});

test('the same item coming back with a trailing slash is still dropped', async () => {
	const stored = { ...(await withHidden()), resolved: [signatureKey] };
	const { list, summary } = mergeScan(stored, [{ ...signature, start: '/contracts/1/signature/' }], t1);

	assert.deepEqual(list.conflicts, []);
	assert.deepEqual(ids(list), ['sign', 'checkout']);
	assert.deepEqual(summary, none);
});

test('a pending conflict the scan no longer returns is gone', async () => {
	const pending = mergeScan(await withHidden(), [signature], t1).list;

	assert.equal(pending.conflicts.length, 1);
	assert.deepEqual(mergeScan(pending, [checkout], t1).list.conflicts, []);
});

test('restoring the hidden flow ends its conflict', async () => {
	const store = createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-merge-')) });

	await store.applyScan(projectId, [sign, checkout], t0);

	const hidden = await store.saveEdits(
		projectId,
		[edit((await store.get(projectId)).flows[0]!, { state: 'deleted' })],
		tEdit
	);

	assert.ok(hidden.ok);
	await store.applyScan(projectId, [signature], t1);
	assert.equal((await store.get(projectId)).conflicts.length, 1);

	const restored = await store.saveEdits(projectId, [edit(hidden.list.flows[0]!, { state: 'active' })], tEdit);

	assert.ok(restored.ok);
	assert.deepEqual(restored.list.conflicts, []);
	assert.deepEqual((await store.get(projectId)).conflicts, []);

	const next = await store.applyScan(projectId, [signature], t1);

	assert.deepEqual(next.list.conflicts, []);
	assert.deepEqual(
		next.list.flows.map((f) => [f.id, f.state]),
		[
			['sign', 'active'],
			['checkout', 'active'],
			['signature', 'active'],
		]
	);
});

/** A store whose `checkout` has its screen `empty` deleted and a pending conflict for a screen with its name. */
async function pendingScreenConflict() {
	const store = createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-merge-')) });
	const dup = {
		...checkout,
		screens: [...checkout.screens, { id: 'no-items', name: 'Empty cart', kind: 'state' as const }],
	};

	await store.applyScan(projectId, [checkout], t0);

	const first = (await store.get(projectId)).flows[0]!;
	const deleted = await store.saveEdits(
		projectId,
		[edit(first, { screens: edit(first).screens.map((s) => ({ ...s, deleted: s.id === 'empty' })) })],
		tEdit
	);

	assert.ok(deleted.ok);

	const pending = await store.applyScan(projectId, [dup], t1);

	assert.equal(pending.list.conflicts.length, 1);

	return { store, dup, flow: pending.list.flows[0]! };
}

test('restoring the deleted screen ends its conflict', async () => {
	const { store, dup, flow } = await pendingScreenConflict();
	const restored = await store.saveEdits(
		projectId,
		[edit(flow, { screens: edit(flow).screens.map((s) => ({ ...s, deleted: false })) })],
		tEdit
	);

	assert.ok(restored.ok);
	assert.deepEqual(restored.list.conflicts, []);

	const next = await store.applyScan(projectId, [dup], t1);

	assert.deepEqual(next.list.conflicts, []);
	assert.deepEqual(
		next.list.flows[0]?.screens.map((s) => s.id),
		['cart', 'empty', 'no-items']
	);
});

for (const state of ['ignored', 'deleted'] as FlowState[]) {
	test(`hiding the flow of a screen conflict (${state}) ends it`, async () => {
		const { store, flow } = await pendingScreenConflict();
		const hidden = await store.saveEdits(projectId, [edit(flow, { state })], tEdit);

		assert.ok(hidden.ok);
		assert.deepEqual(hidden.list.conflicts, []);
		assert.deepEqual((await store.get(projectId)).conflicts, []);
	});
}

test('legacy dismissed ids raise no conflict', async () => {
	const old: ScannedFlow = { ...logIn, id: 'old', similarTo: { id: 'sign', reason: 'Alike.' } };
	const { list, summary } = mergeScan(
		await base([sign, checkout], ([a, b]) => [edit(a!, { state: 'deleted' }), edit(b!)], ['old']),
		[old],
		t1
	);

	assert.deepEqual(list.conflicts, []);
	assert.deepEqual(ids(list), ['sign', 'checkout']);
	assert.deepEqual(summary, none);
});

test('a brand-new flow keeps its screens whatever their similarTo says', async () => {
	const { list, summary } = mergeScan(
		await withHidden(),
		[{ ...logIn, screens: [{ id: 'form', name: 'Form', kind: 'page', similarTo: { id: 'empty', reason: 'Alike.' } }] }],
		t1
	);

	assert.deepEqual(list.conflicts, []);
	assert.deepEqual(
		list.flows.at(-1)?.screens.map((s) => s.id),
		['form']
	);
	assert.deepEqual(summary, { ...none, flows: 1 });
});

test('a scanned item with a hidden item’s id is that item: no conflict, nothing changes', async () => {
	const stored = await withHidden();
	const { list, summary } = mergeScan(
		stored,
		[
			{ ...sign, name: 'Renamed', similarTo: { id: 'sign', reason: 'Itself.' } },
			{ ...checkout, screens: [...checkout.screens.slice(0, 1), { id: 'empty', name: 'Empty cart', kind: 'state' }] },
		],
		t1
	);

	assert.deepEqual(list.conflicts, []);
	assert.deepEqual(list.flows[0], stored.flows[0]);
	assert.deepEqual(list.flows[1]?.screens[1], stored.flows[1]?.screens[1]);
	assert.deepEqual(summary, none);
});

test('a conflict item and its screens carry no similarTo', async () => {
	const { list } = mergeScan(
		await withHidden(),
		[{ ...signature, screens: [{ id: 'pad', name: 'Pad', kind: 'page', similarTo: { id: 'pad', reason: 'Alike.' } }] }],
		t1
	);

	assert.deepEqual(JSON.parse(JSON.stringify(list.conflicts[0])).item.screens, [
		{ id: 'pad', name: 'Pad', kind: 'page' },
	]);
});

test('a screen key ignores spaces and case in the name', () => {
	assert.equal(screenKey('f', 's', ' Sign Page '), screenKey('f', 's', 'sign page'));
	assert.notEqual(screenKey('f', 's', 'sign page'), screenKey('f', 's', 'sign pages'));
});

test('the same dropped screen coming back with another case is still dropped', async () => {
	const stored = { ...(await withHidden()), resolved: [screenKey('checkout', 'no-items', 'Empty cart')] };
	const back = { id: 'no-items', name: ' EMPTY Cart ', kind: 'state' as const };
	const { list, summary } = mergeScan(stored, [{ ...checkout, screens: [...checkout.screens, back] }], t1);

	assert.deepEqual(list.conflicts, []);
	assert.equal(list.flows[1]?.screens.length, 2);
	assert.deepEqual(summary, none);
});

test('parseKey reads the parts of a flow key and a screen key back, and nothing else', () => {
	assert.deepEqual(parseKey(flowKey('sign', ' /contracts/1/sign/ ')), {
		kind: 'flow',
		id: 'sign',
		start: '/contracts/1/sign',
	});
	assert.deepEqual(parseKey(screenKey('checkout', 'no-items', ' Say "hi" \\ there ')), {
		kind: 'screen',
		flowId: 'checkout',
		id: 'no-items',
		name: 'say "hi" \\ there',
	});
	assert.equal(parseKey('nonsense'), null);
	assert.equal(parseKey('{"a":1}'), null);
	assert.equal(parseKey(JSON.stringify(['flow', 'a'])), null);
	assert.equal(parseKey(JSON.stringify(['screen', 'f', 's', 4])), null);
	assert.equal(parseKey(JSON.stringify(['other', 'a', '/a'])), null);
});

/** `checkout` scanned with the files it lists, so a later scan has something to replace. */
const withFiles = (files: string[]): ScannedFlow => ({ ...checkout, files });

test('Refresh updates files on an existing flow and changes nothing else', async () => {
	const stored = await base([withFiles(['src/old.tsx'])], ([flow]) => [edit(flow!, { name: 'My checkout' })]);
	const { list } = mergeScan(stored, [{ ...withFiles(['src/new.tsx']), name: 'Another name' }], t1);

	assert.deepEqual(only(list), { ...only(stored), files: ['src/new.tsx'] });
});

test('an empty or missing list keeps the old files', async () => {
	const stored = await base([withFiles(['src/old.tsx'])]);

	assert.deepEqual(only(mergeScan(stored, [withFiles([])], t1).list).files, ['src/old.tsx']);
	assert.deepEqual(only(mergeScan(stored, [checkout], t1).list).files, ['src/old.tsx']);
});

for (const state of ['ignored', 'deleted'] as FlowState[]) {
	test(`a ${state} flow keeps its files`, async () => {
		const stored = await base([withFiles(['src/old.tsx'])], ([flow]) => [edit(flow!, { state })]);
		const { list } = mergeScan(stored, [withFiles(['src/new.tsx'])], t1);

		assert.deepEqual(only(list), only(stored));
	});
}

test('a new flow takes its files, and one without any has none', () => {
	const { list } = mergeScan(empty, [withFiles(['src/cart.tsx']), logIn], t1);

	assert.deepEqual(
		list.flows.map((flow) => flow.files),
		[['src/cart.tsx'], []]
	);
	assert.deepEqual(newFlow(withFiles(['src/a.tsx']), 'x', null).files, ['src/a.tsx']);
});

test('sharedFiles are replaced when returned and kept when empty', () => {
	const first = mergeScan(empty, [checkout], t0, ['src/theme.ts']).list;

	assert.deepEqual(first.sharedFiles, ['src/theme.ts']);
	assert.deepEqual(mergeScan(first, [checkout], t1, ['package.json']).list.sharedFiles, ['package.json']);
	assert.deepEqual(mergeScan(first, [checkout], t1, []).list.sharedFiles, ['src/theme.ts']);
	assert.deepEqual(mergeScan(first, [checkout], t1).list.sharedFiles, ['src/theme.ts']);
});
