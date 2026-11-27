import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Flow, FlowEdit, FlowList, ScannedFlow } from '../shared/types.ts';
import { slug } from './flow-ids.ts';
import type { FlowStore } from './flows.ts';
import { createFlowStore, mergeScan, parseScanResult } from './flows.ts';

const projectId = '6f1c2a4e-9b3d-4c8e-a1f2-3d4e5f6a7b8c';
const now = '2026-11-27T10:00:00.000Z';

const empty: FlowList = { scannedAt: null, dismissed: [], flows: [] };

const firstScan: ScannedFlow[] = [
	{
		id: 'log-in',
		name: 'Log in',
		start: '/login',
		access: 'logged-out',
		screens: [
			{ id: 'form', name: 'Login form', kind: 'page' },
			{ id: 'error', name: 'Wrong password', kind: 'state' },
		],
	},
	{
		id: 'create-offer',
		name: 'Create offer',
		start: '/offers/new',
		access: 'unknown',
		screens: [{ id: 'empty', name: 'Empty form', kind: 'page' }],
	},
];

const freshStore = async () => createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-flows-')) });

/** Applies one scan of flows named `Flow <id>` and returns the stored list. */
const scanned = async (store: FlowStore, ids: string[]): Promise<FlowList> =>
	store.applyScan(
		projectId,
		ids.map((id) => ({ id, name: `Flow ${id}`, start: `/${id}`, access: 'unknown' as const, screens: [] })),
		now
	);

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

test('slug makes short kebab-case ids', () => {
	assert.equal(slug('Create an Offer!'), 'create-an-offer');
	assert.equal(slug('  Čestitka  2 '), 'cestitka-2');
	assert.equal(slug('***'), 'item');
	assert.equal(slug('x'.repeat(100)).length, 48);
});

test('a first scan adds every flow and screen', () => {
	const list = mergeScan(empty, firstScan, now);

	assert.equal(list.scannedAt, now);
	assert.deepEqual(
		list.flows.map((f) => f.id),
		['log-in', 'create-offer']
	);

	const login = list.flows[0];

	assert.ok(login);
	assert.equal(login.origin, 'scan');
	assert.equal(login.accessFrom, 'scan');
	assert.equal(login.missing, false);
	assert.deepEqual([login.state, login.hiddenAt, login.addedAt], ['active', null, null]);
	assert.equal(login.screens[0]?.deleted, false);
	assert.deepEqual(
		login.screens.map((s) => [s.id, s.kind, s.origin]),
		[
			['form', 'page', 'scan'],
			['error', 'state', 'scan'],
		]
	);
});

test('a rescan keeps designer edits, order and ids, and marks what disappeared', () => {
	const first = mergeScan(empty, firstScan, now);
	const [login, offer] = first.flows;

	assert.ok(login && offer);

	const edited: FlowList = {
		...first,
		flows: [
			{ ...offer, name: 'New offer (renamed)', edited: true },
			{ ...login, access: 'logged-in', accessFrom: 'designer' },
		],
	};
	const rescan = mergeScan(
		edited,
		[
			{ ...firstScan[1], id: 'create-offer', name: 'Create offer v2', access: 'logged-in', screens: [] },
			{
				...firstScan[0],
				name: 'Sign in',
				access: 'logged-out',
				screens: [{ id: 'form', name: 'Sign-in form', kind: 'page' }],
			},
			{ id: 'settings', name: 'Settings', start: '/settings', access: 'logged-in', screens: [] },
		],
		now
	);
	const [offer2, login2, settings] = rescan.flows;

	assert.deepEqual(
		rescan.flows.map((f) => f.id),
		['create-offer', 'log-in', 'settings'],
		'existing order kept, new flows at the end'
	);
	assert.equal(offer2?.name, 'New offer (renamed)', 'edited name kept');
	assert.equal(offer2?.access, 'logged-in', 'scan access taken when the designer never set it');
	assert.equal(offer2?.screens[0]?.missing, true, 'screen no longer found');
	assert.equal(login2?.name, 'Sign in', 'unedited name updated');
	assert.equal(login2?.access, 'logged-in', 'designer access kept');
	assert.equal(login2?.screens[0]?.name, 'Sign-in form');
	assert.equal(login2?.screens[1]?.missing, true);
	assert.equal(settings?.missing, false);
});

test('flows missing from a rescan are kept and marked; designer flows are never marked', () => {
	const first = mergeScan(empty, firstScan, now);
	const withOwn: FlowList = {
		...first,
		flows: [
			...first.flows,
			{
				id: 'own',
				name: 'My flow',
				start: '/x',
				access: 'unknown',
				accessFrom: 'designer',
				origin: 'designer',
				edited: true,
				missing: false,
				state: 'active',
				hiddenAt: null,
				addedAt: null,
				screens: [],
			},
		],
	};
	const rescan = mergeScan(withOwn, [], now);

	assert.deepEqual(
		rescan.flows.map((f) => [f.id, f.missing]),
		[
			['log-in', true],
			['create-offer', true],
			['own', false],
		]
	);
});

test('a scanned id that clashes or is missing gets a unique slug', () => {
	const list = mergeScan(
		empty,
		[
			{ name: 'Offers', start: '/offers', access: 'unknown', screens: [] },
			{ id: 'offers', name: 'Offers list', start: '/offers', access: 'unknown', screens: [] },
		],
		now
	);

	assert.deepEqual(
		list.flows.map((f) => f.id),
		['offers', 'offers-2']
	);
});

test('dismissed flows are not added back by a rescan', () => {
	const list = mergeScan({ ...empty, dismissed: ['log-in'] }, firstScan, now);

	assert.deepEqual(
		list.flows.map((f) => f.id),
		['create-offer']
	);
});

test('parseScanResult reads structured output and rejects anything else', () => {
	const good = JSON.stringify({ is_error: false, structured_output: { flows: firstScan } });

	assert.deepEqual(parseScanResult(good), { ok: true, flows: firstScan });
	assert.equal(parseScanResult('not json').ok, false);
	assert.equal(parseScanResult(JSON.stringify({ is_error: true, result: 'Not logged in' })).ok, false);

	const bad = parseScanResult(
		JSON.stringify({ structured_output: { flows: [{ name: 'X', start: 'offers', access: 'maybe', screens: [] }] } })
	);

	assert.equal(bad.ok, false);
});

test('parseScanResult caps sizes and trims text', () => {
	const many = Array.from({ length: 60 }, (_, i) => ({
		name: ` Flow ${i} `,
		start: '/x',
		access: 'unknown',
		screens: Array.from({ length: 30 }, (_, j) => ({ name: `S${j}`, kind: 'page' })),
	}));
	const result = parseScanResult(JSON.stringify({ structured_output: { flows: many } }));

	assert.ok(result.ok);
	assert.equal(result.flows.length, 40);
	assert.equal(result.flows[0]?.screens.length, 15);
	assert.equal(result.flows[0]?.name, 'Flow 0');
});

test('the store saves, edits and removes a project list', async () => {
	const dataDir = await mkdtemp(path.join(tmpdir(), 'flow-flows-'));
	const store = createFlowStore({ dataDir });

	assert.deepEqual(await store.get(projectId), empty);

	const stored = await store.applyScan(projectId, firstScan, now);

	assert.equal(stored.flows.length, 2);

	const [login, offer] = stored.flows;

	assert.ok(login && offer);

	// The designer renames a screen, adds one and sets the access. The offer flow is left out of the save.
	const result = await store.saveEdits(projectId, [
		edit(login, {
			access: 'logged-in',
			screens: [
				{ id: 'form', name: 'Login form, empty', kind: 'page', deleted: false },
				{ name: 'Locked account', kind: 'state', deleted: false },
			],
		}),
		{ name: 'Own flow', start: '/own', access: 'logged-in', state: 'active', screens: [] },
	]);

	assert.ok(result.ok, JSON.stringify(!result.ok && result.errors));

	const [login2, offer2, own] = result.list.flows;

	assert.equal(login2?.accessFrom, 'designer', 'access changed in the editor counts as the designer’s');
	assert.equal(login2?.edited, false, 'name and start unchanged');
	assert.equal(login2?.screens[0]?.edited, true);
	assert.deepEqual(
		login2?.screens.map((s) => [s.id, s.origin]),
		[
			['form', 'scan'],
			['error', 'scan'],
			['locked-account', 'designer'],
		]
	);
	assert.deepEqual(offer2, offer, 'left out, so unchanged');
	assert.equal(own?.id, 'own-flow');
	assert.equal(own?.origin, 'designer');
	assert.deepEqual([own?.state, own?.hiddenAt, own?.addedAt], ['active', null, null]);
	assert.deepEqual(result.list.dismissed, []);

	const file = path.join(dataDir, 'flows', `${projectId}.json`);

	assert.ok(JSON.parse(await readFile(file, 'utf8')).flows.length === 3);
	await store.remove(projectId);
	await assert.rejects(stat(file));
});

test('a save that leaves flows out keeps them, in their place', async () => {
	const store = await freshStore();
	const { flows } = await scanned(store, ['a', 'b', 'c', 'd']);
	const [a, , c] = flows;

	assert.ok(a && c);

	const result = await store.saveEdits(projectId, [edit(c, { name: 'C!' }), edit(a)]);

	assert.ok(result.ok);
	assert.deepEqual(
		result.list.flows.map((f) => [f.id, f.name]),
		[
			['c', 'C!'],
			['d', 'Flow d'],
			['a', 'Flow a'],
			['b', 'Flow b'],
		]
	);
	assert.deepEqual(result.list.dismissed, []);
});

test('flows left out at the start stay at the start, together', async () => {
	const store = await freshStore();
	const { flows } = await scanned(store, ['a', 'b', 'c', 'd']);
	const [, , c, d] = flows;

	assert.ok(c && d);

	const result = await store.saveEdits(projectId, [edit(d), edit(c)]);

	assert.ok(result.ok);
	assert.deepEqual(
		result.list.flows.map((f) => f.id),
		['a', 'b', 'd', 'c']
	);
});

test('deleting or ignoring a flow keeps it, with its state and the time', async () => {
	const store = await freshStore();
	const { flows } = await scanned(store, ['a', 'b']);
	const [a] = flows;

	assert.ok(a);

	const ids = (list: FlowList) => list.flows.map((f) => f.id);
	const shape = (list: FlowList) => [list.flows[0]?.state, list.flows[0]?.hiddenAt];
	const t1 = '2026-11-28T10:00:00.000Z';
	const t2 = '2026-11-29T10:00:00.000Z';
	const deleted = await store.saveEdits(projectId, [edit(a, { state: 'deleted' })], t1);

	assert.ok(deleted.ok);
	assert.deepEqual(shape(deleted.list), ['deleted', t1]);
	assert.deepEqual(ids(deleted.list), ['a', 'b']);
	assert.deepEqual(deleted.list.dismissed, []);

	const ignored = await store.saveEdits(projectId, [edit(a, { state: 'ignored' })], t2);

	assert.ok(ignored.ok);
	assert.deepEqual(shape(ignored.list), ['ignored', t2]);

	const again = await store.saveEdits(projectId, [edit(a, { state: 'ignored' })], '2026-12-01T10:00:00.000Z');

	assert.ok(again.ok);
	assert.deepEqual(shape(again.list), ['ignored', t2], 'saving an ignored flow again keeps the time');

	const active = await store.saveEdits(projectId, [edit(a, { state: 'active' })], t2);

	assert.ok(active.ok);
	assert.deepEqual(shape(active.list), ['active', null]);
	assert.deepEqual(ids(active.list), ['a', 'b']);
});

test('a screen left out of its flow is kept; a screen sent as deleted is marked', async () => {
	const store = await freshStore();

	await store.applyScan(
		projectId,
		[
			{
				id: 'f',
				name: 'F',
				start: '/f',
				access: 'unknown',
				screens: ['x', 'y', 'z'].map((id) => ({ id, name: id.toUpperCase(), kind: 'page' as const })),
			},
		],
		now
	);

	const [flow] = (await store.get(projectId)).flows;

	assert.ok(flow);

	const [x, , z] = edit(flow).screens;

	assert.ok(x && z);

	const result = await store.saveEdits(projectId, [edit(flow, { screens: [z, { ...x, deleted: true }] })]);

	assert.ok(result.ok);
	assert.deepEqual(
		result.list.flows[0]?.screens.map((s) => [s.id, s.deleted]),
		[
			['z', false],
			['x', true],
			['y', false],
		]
	);
});

test('a new screen never takes the id of a deleted one', async () => {
	const store = await freshStore();

	await store.applyScan(
		projectId,
		[{ id: 'f', name: 'F', start: '/f', access: 'unknown', screens: [{ id: 'form', name: 'Form', kind: 'page' }] }],
		now
	);

	const [flow] = (await store.get(projectId)).flows;

	assert.ok(flow);

	const [form] = edit(flow).screens;

	assert.ok(form);

	const result = await store.saveEdits(projectId, [
		edit(flow, {
			screens: [
				{ ...form, deleted: true },
				{ name: 'Form', kind: 'page', deleted: false },
			],
		}),
	]);

	assert.ok(result.ok);
	assert.deepEqual(
		result.list.flows[0]?.screens.map((s) => [s.id, s.deleted]),
		[
			['form', true],
			['form-2', false],
		]
	);
});

test('files from before states existed read as active', async () => {
	const dataDir = await mkdtemp(path.join(tmpdir(), 'flow-flows-'));
	const store = createFlowStore({ dataDir });
	const old = {
		id: 'a',
		name: 'Flow a',
		start: '/a',
		access: 'unknown',
		accessFrom: 'scan',
		origin: 'scan',
		edited: false,
		missing: false,
		screens: [{ id: 's', name: 'S', kind: 'page', origin: 'scan', edited: false, missing: false }],
	};

	await mkdir(path.join(dataDir, 'flows'));
	await writeFile(
		path.join(dataDir, 'flows', `${projectId}.json`),
		JSON.stringify({ scannedAt: null, dismissed: ['gone'], flows: [old] })
	);

	const list = await store.get(projectId);
	const flow = list.flows[0];

	assert.deepEqual(
		[flow?.state, flow?.hiddenAt, flow?.addedAt, flow?.screens[0]?.deleted],
		['active', null, null, false]
	);
	assert.deepEqual(list.dismissed, ['gone']);
});

test('saveEdits refuses bad input', async () => {
	const store = await freshStore();
	const result = await store.saveEdits(projectId, [
		{
			name: ' ',
			start: 'no-slash',
			access: 'logged-in',
			state: 'active',
			screens: [{ name: '', kind: 'page', deleted: false }],
		},
	]);

	assert.equal(result.ok, false);
	assert.deepEqual(Object.keys(!result.ok ? result.errors : {}).sort(), ['0.name', '0.screens.0.name', '0.start']);
});

test('saveEdits refuses a state or deleted flag it does not know', async () => {
	const store = await freshStore();
	const flow = { name: 'A', start: '/a', access: 'unknown' as const, state: 'active' as const };
	const result = await store.saveEdits(projectId, [
		{ ...flow, state: 'archived', screens: [{ name: 'S', kind: 'page', deleted: 'yes' }] },
	] as unknown as FlowEdit[]);

	assert.equal(result.ok, false);
	assert.deepEqual(Object.keys(!result.ok ? result.errors : {}).sort(), ['0.screens.0.deleted', '0.state']);
});

test('a save that would grow the list past 500 flows is refused', async () => {
	const dataDir = await mkdtemp(path.join(tmpdir(), 'flow-flows-'));
	const store = createFlowStore({ dataDir });
	let list = empty;

	for (let round = 0; round < 13; round++) {
		list = mergeScan(
			list,
			Array.from({ length: 40 }, (_, i) => ({
				id: `r${round}-${i}`,
				name: `Flow ${round}.${i}`,
				start: '/x',
				access: 'unknown' as const,
				screens: [],
			})),
			now
		);
	}
	await mkdir(path.join(dataDir, 'flows'));
	await writeFile(path.join(dataDir, 'flows', `${projectId}.json`), JSON.stringify(list));
	assert.equal((await store.get(projectId)).flows.length, 500);

	const before = await readFile(path.join(dataDir, 'flows', `${projectId}.json`), 'utf8');
	const result = await store.saveEdits(projectId, [
		{ name: 'One more', start: '/more', access: 'unknown', state: 'active', screens: [] },
	]);

	assert.deepEqual(result, { ok: false, errors: { list: 'The list is full: it holds at most 500 flows.' } });
	assert.equal(await readFile(path.join(dataDir, 'flows', `${projectId}.json`), 'utf8'), before);
});

test('a damaged flows file starts empty and is kept aside', async () => {
	const dataDir = await mkdtemp(path.join(tmpdir(), 'flow-flows-'));
	const store = createFlowStore({ dataDir });

	await store.applyScan(projectId, firstScan, now);
	await writeFile(path.join(dataDir, 'flows', `${projectId}.json`), '{oops');

	assert.deepEqual(await store.get(projectId), empty);
});

test('the store refuses ids that are not project ids', async () => {
	const store = createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-flows-')) });

	await assert.rejects(store.get('../x'));
});

test('a rescan without ids matches flows and screens by name, and keeps dismissed ones out', () => {
	const noIds: ScannedFlow[] = [
		{ name: 'Offers', start: '/offers', access: 'unknown', screens: [{ name: 'Offer list', kind: 'page' }] },
		{ name: 'Log in', start: '/login', access: 'logged-out', screens: [] },
	];
	const first = mergeScan({ ...empty, dismissed: ['log-in'] }, noIds, now);
	const second = mergeScan(first, noIds, now);

	assert.deepEqual(
		second.flows.map((f) => [f.id, f.missing]),
		[['offers', false]]
	);
	assert.deepEqual(
		second.flows[0]?.screens.map((s) => [s.id, s.missing]),
		[['offer-list', false]]
	);
});

test('two flows with the same name in one scan keep their ids across rescans', () => {
	const twins: ScannedFlow[] = [
		{ name: 'Offers', start: '/offers', access: 'unknown', screens: [] },
		{ name: 'Offers', start: '/offers/archive', access: 'unknown', screens: [] },
	];
	const second = mergeScan(mergeScan(empty, twins, now), twins, now);

	assert.deepEqual(
		second.flows.map((f) => [f.id, f.start, f.missing]),
		[
			['offers', '/offers', false],
			['offers-2', '/offers/archive', false],
		]
	);
});

test('a list grown by several scans can still be saved, and stops growing at 500 flows', async () => {
	const store = createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-flows-')) });
	const scan = (round: number, count = 40): ScannedFlow[] =>
		Array.from({ length: count }, (_, i) => ({
			id: `r${round}-flow-${i}`,
			name: `Flow ${round}.${i}`,
			start: `/r${round}/${i}`,
			access: 'unknown',
			screens: [],
		}));

	for (const round of [1, 2, 3]) await store.applyScan(projectId, scan(round), now);

	const grown = await store.get(projectId);

	assert.equal(grown.flows.length, 120);

	assert.equal(
		(
			await store.saveEdits(
				projectId,
				grown.flows.map((flow) => edit(flow))
			)
		).ok,
		true
	);

	let list = empty;

	for (let round = 0; round < 14; round++) list = mergeScan(list, scan(round), now);
	assert.equal(list.flows.length, 500);
});

test('saveEdits refuses the same flow or screen twice', async () => {
	const store = createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-flows-')) });

	await store.applyScan(projectId, firstScan, now);

	const login = {
		id: 'log-in',
		name: 'Log in',
		start: '/login',
		access: 'logged-out' as const,
		state: 'active' as const,
	};
	const result = await store.saveEdits(projectId, [
		{
			...login,
			screens: [
				{ id: 'form', name: 'Login form', kind: 'page', deleted: false },
				{ id: 'form', name: 'Login form again', kind: 'page', deleted: false },
			],
		},
		{ ...login, screens: [] },
	]);

	assert.equal(result.ok, false);
	assert.deepEqual(Object.keys(!result.ok ? result.errors : {}).sort(), ['0.screens.1.id', '1.id']);
});

test("the app's own access check fills in flows, but never over the designer's choice", async () => {
	const store = createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-flows-')) });
	const suggested: ScannedFlow[] = [
		{ id: 'offers', name: 'Offers', start: '/offers', access: 'unknown', screens: [] },
		{ id: 'about', name: 'About', start: '/about', access: 'unknown', screens: [] },
		{ id: 'help', name: 'Help', start: '/help', access: 'unknown', screens: [] },
	];

	const { flows } = await store.applyScan(projectId, suggested, now);
	const [offers, about, help] = flows;

	assert.ok(offers && about && help);
	// The designer decides About themselves, while the check is still running.
	assert.ok((await store.saveEdits(projectId, [edit(offers), edit(about, { access: 'logged-out' }), edit(help)])).ok);

	const list = await store.setCheckedAccess(projectId, { offers: 'logged-in', about: 'logged-in', gone: 'logged-in' });
	const byId = Object.fromEntries(list.flows.map((flow) => [flow.id, [flow.access, flow.accessFrom]]));

	assert.deepEqual(byId, {
		offers: ['logged-in', 'check'],
		about: ['logged-out', 'designer'],
		help: ['unknown', 'scan'],
	});
	assert.deepEqual(await store.get(projectId), list);
});
