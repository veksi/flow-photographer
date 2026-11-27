import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { FlowList, ScannedFlow } from '../shared/types.ts';
import { createFlowStore, mergeScan, parseScanResult, slug } from './flows.ts';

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

test('the store saves, edits, dismisses and removes a project list', async () => {
	const dataDir = await mkdtemp(path.join(tmpdir(), 'flow-flows-'));
	const store = createFlowStore({ dataDir });

	assert.deepEqual(await store.get(projectId), empty);

	const scanned = await store.applyScan(projectId, firstScan, now);

	assert.equal(scanned.flows.length, 2);

	const [login, offer] = scanned.flows;

	assert.ok(login && offer);

	// The designer renames a screen, adds one, sets the access and deletes the offer flow.
	const result = await store.saveEdits(projectId, [
		{
			id: login.id,
			name: login.name,
			start: '/login',
			access: 'logged-in',
			screens: [
				{ id: 'form', name: 'Login form, empty', kind: 'page' },
				{ name: 'Locked account', kind: 'state' },
			],
		},
		{ name: 'Own flow', start: '/own', access: 'logged-in', screens: [] },
	]);

	assert.ok(result.ok, JSON.stringify(!result.ok && result.errors));

	const [login2, own] = result.list.flows;

	assert.equal(login2?.accessFrom, 'designer', 'access changed in the editor counts as the designer’s');
	assert.equal(login2?.edited, false, 'name and start unchanged');
	assert.equal(login2?.screens[0]?.edited, true);
	assert.deepEqual(
		login2?.screens.map((s) => [s.id, s.origin]),
		[
			['form', 'scan'],
			['locked-account', 'designer'],
		]
	);
	assert.equal(own?.id, 'own-flow');
	assert.equal(own?.origin, 'designer');
	assert.deepEqual(result.list.dismissed, ['create-offer']);

	const file = path.join(dataDir, 'flows', `${projectId}.json`);

	assert.ok(JSON.parse(await readFile(file, 'utf8')).flows.length === 2);
	await store.remove(projectId);
	await assert.rejects(stat(file));
});

test('saveEdits refuses bad input', async () => {
	const store = createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-flows-')) });
	const result = await store.saveEdits(projectId, [
		{ name: ' ', start: 'no-slash', access: 'logged-in', screens: [{ name: '', kind: 'page' }] },
	]);

	assert.equal(result.ok, false);
	assert.deepEqual(Object.keys(!result.ok ? result.errors : {}).sort(), ['0.name', '0.screens.0.name', '0.start']);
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

	const unchanged = grown.flows.map(({ id, name, start, access, screens }) => ({ id, name, start, access, screens }));

	assert.equal((await store.saveEdits(projectId, unchanged)).ok, true);

	let list = empty;

	for (let round = 0; round < 14; round++) list = mergeScan(list, scan(round), now);
	assert.equal(list.flows.length, 500);
});

test('saveEdits refuses the same flow or screen twice', async () => {
	const store = createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-flows-')) });

	await store.applyScan(projectId, firstScan, now);

	const login = { id: 'log-in', name: 'Log in', start: '/login', access: 'logged-out' as const };
	const result = await store.saveEdits(projectId, [
		{
			...login,
			screens: [
				{ id: 'form', name: 'Login form', kind: 'page' },
				{ id: 'form', name: 'Login form again', kind: 'page' },
			],
		},
		{ ...login, screens: [] },
	]);

	assert.equal(result.ok, false);
	assert.deepEqual(Object.keys(!result.ok ? result.errors : {}).sort(), ['0.screens.1.id', '1.id']);
});

test("the app's own access check fills in flows, but never over the designer's choice", async () => {
	const store = createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-flows-')) });
	const scanned: ScannedFlow[] = [
		{ id: 'offers', name: 'Offers', start: '/offers', access: 'unknown', screens: [] },
		{ id: 'about', name: 'About', start: '/about', access: 'unknown', screens: [] },
		{ id: 'help', name: 'Help', start: '/help', access: 'unknown', screens: [] },
	];

	await store.applyScan(projectId, scanned, now);
	// The designer decides About themselves, while the check is still running.
	assert.ok(
		(
			await store.saveEdits(projectId, [
				scanned[0],
				{ ...scanned[1], access: 'logged-out' },
				scanned[2],
			] as ScannedFlow[])
		).ok
	);

	const list = await store.setCheckedAccess(projectId, { offers: 'logged-in', about: 'logged-in', gone: 'logged-in' });
	const byId = Object.fromEntries(list.flows.map((flow) => [flow.id, [flow.access, flow.accessFrom]]));

	assert.deepEqual(byId, {
		offers: ['logged-in', 'check'],
		about: ['logged-out', 'designer'],
		help: ['unknown', 'scan'],
	});
	assert.deepEqual(await store.get(projectId), list);
});
