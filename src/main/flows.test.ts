import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Access, Flow, FlowEdit, FlowList, ScannedFlow } from '../shared/types.ts';
import { slug } from './flow-ids.ts';
import type { FlowStore } from './flows.ts';
import { checkFlowList } from './flow-check.ts';
import { maxFiles, repoPaths } from './flow-limits.ts';
import { createFlowStore, parseScanResult } from './flows.ts';
import { flowKey, maxStoredFlows, maxStoredScreens, mergeScan, screenKey } from './merge-scan.ts';

const projectId = '6f1c2a4e-9b3d-4c8e-a1f2-3d4e5f6a7b8c';
const now = '2026-11-27T10:00:00.000Z';

/** `chmod 000` does not stop root from reading a file. */
const runsAsRoot = process.getuid?.() === 0;

const empty: FlowList = { scannedAt: null, dismissed: [], flows: [], conflicts: [], resolved: [], sharedFiles: [] };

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
	(
		await store.applyScan(
			projectId,
			ids.map((id) => ({ id, name: `Flow ${id}`, start: `/${id}`, access: 'unknown' as const, screens: [] })),
			now
		)
	).list;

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

test('parseScanResult reads structured output and rejects anything else', () => {
	const good = JSON.stringify({ is_error: false, structured_output: { flows: firstScan } });

	assert.deepEqual(parseScanResult(good), {
		ok: true,
		flows: firstScan.map((flow) => ({ ...flow, files: [] })),
		sharedFiles: [],
	});
	assert.equal(parseScanResult('not json').ok, false);
	assert.equal(parseScanResult(JSON.stringify({ is_error: true, result: 'Not logged in' })).ok, false);

	const bad = parseScanResult(
		JSON.stringify({ structured_output: { flows: [{ name: 'X', start: 'offers', access: 'maybe', screens: [] }] } })
	);

	assert.equal(bad.ok, false);
});

test('parseScanResult trims text', () => {
	const many = Array.from({ length: 2 }, (_, i) => ({
		name: ` Flow ${i} `,
		start: '/x',
		access: 'unknown',
		screens: [{ name: ' S0 ', kind: 'page' }],
	}));
	const result = parseScanResult(JSON.stringify({ structured_output: { flows: many } }));

	assert.ok(result.ok);
	assert.equal(result.flows[0]?.name, 'Flow 0');
	assert.equal(result.flows[0]?.screens[0]?.name, 'S0');
});

test('parseScanResult keeps 41 flows and 16 screens, and stops at the stored-list caps', () => {
	const flowsOf = (count: number, screenCount: number) =>
		Array.from({ length: count }, (_, i) => ({
			name: `Flow ${i}`,
			start: '/x',
			access: 'unknown',
			screens: Array.from({ length: screenCount }, (_, j) => ({ name: `S${j}`, kind: 'page' })),
		}));
	const some = parseScanResult(JSON.stringify({ structured_output: { flows: flowsOf(41, 16) } }));

	assert.ok(some.ok);
	assert.equal(some.flows.length, 41);
	assert.equal(some.flows[0]?.screens.length, 16);

	const over = parseScanResult(
		JSON.stringify({ structured_output: { flows: flowsOf(maxStoredFlows + 10, maxStoredScreens + 10) } })
	);

	assert.ok(over.ok);
	assert.equal(over.flows.length, maxStoredFlows);
	assert.equal(over.flows[0]?.screens.length, maxStoredScreens);
});

test('a Refresh after a scan of 41 flows marks none of them missing', async () => {
	const store = await freshStore();
	const flows: ScannedFlow[] = Array.from({ length: 41 }, (_, i) => ({
		id: `flow-${i}`,
		name: `Flow ${i}`,
		start: '/x',
		access: 'unknown',
		screens: [{ id: 'main', name: 'Main', kind: 'page' }],
	}));

	await store.applyScan(projectId, flows, now);
	assert.equal((await store.get(projectId)).flows.length, 41);

	const again = parseScanResult(JSON.stringify({ structured_output: { flows } }));

	assert.ok(again.ok);

	const { list } = await store.applyScan(projectId, again.flows, now);

	assert.equal(list.flows.length, 41);
	assert.deepEqual(
		list.flows.filter((flow) => flow.missing),
		[]
	);
});

test('parseScanResult refuses a flow whose start is //other.example/x', () => {
	const result = parseScanResult(
		JSON.stringify({
			structured_output: {
				flows: [{ name: 'Offers', start: '//other.example/x', access: 'unknown', screens: [] }],
			},
		})
	);

	assert.deepEqual(result, { ok: false, message: "Claude's answer had a flow that doesn't fit: Offers." });
});

test('the editor refuses a start of //other.example/x', async () => {
	const store = await freshStore();
	const { flows } = await scanned(store, ['a']);
	const [a] = flows;

	assert.ok(a);

	const result = await store.saveEdits(projectId, [edit(a, { start: '//other.example/x' })]);

	assert.deepEqual(result, { ok: false, errors: { '0.start': 'Start with a /, e.g. /offers/new.' } });
});

test('a stored flow with an off-host start can still be ignored and deleted, but a valid start cannot become one', async () => {
	const dataDir = await mkdtemp(path.join(tmpdir(), 'flow-flows-'));
	const store = createFlowStore({ dataDir });
	const { flows } = await scanned(store, ['a']);
	const [a] = flows;

	assert.ok(a);

	// A list stored by an earlier version, when any start was kept.
	const legacy = { ...empty, flows: [{ ...a, start: 'https://evil.example/x' }] };

	await writeFile(path.join(dataDir, 'flows', `${projectId}.json`), JSON.stringify(legacy));

	const [old] = legacy.flows;

	assert.ok(old);

	const ignored = await store.saveEdits(projectId, [edit(old, { state: 'ignored' })]);

	assert.ok(ignored.ok, JSON.stringify(ignored));
	assert.equal(ignored.list.flows[0]?.state, 'ignored');
	assert.equal(ignored.list.flows[0]?.start, 'https://evil.example/x');

	const deleted = await store.saveEdits(projectId, [edit(old, { state: 'deleted' })]);

	assert.ok(deleted.ok, JSON.stringify(deleted));
	assert.equal(deleted.list.flows[0]?.state, 'deleted');

	// Changing the start to another bad one, or a new flow with one, is still refused.
	const badStart = { '0.start': 'Start with a /, e.g. /offers/new.' };

	assert.deepEqual(await store.saveEdits(projectId, [edit(old, { start: 'https://other.example/y' })]), {
		ok: false,
		errors: badStart,
	});

	const fresh = await freshStore();
	const { flows: freshFlows } = await scanned(fresh, ['a']);

	assert.ok(freshFlows[0]);
	assert.deepEqual(await fresh.saveEdits(projectId, [edit(freshFlows[0], { start: 'https://evil.example/x' })]), {
		ok: false,
		errors: badStart,
	});
});

test('a start of 300 characters is kept whole by the editor and by Ignore', async () => {
	const store = await freshStore();
	const start = `/${'a'.repeat(299)}`;
	const parsed = parseScanResult(
		JSON.stringify({ structured_output: { flows: [{ id: 'a', name: 'A', start, access: 'unknown', screens: [] }] } })
	);

	assert.ok(parsed.ok);
	assert.equal(parsed.flows[0]?.start.length, 300);

	const { list } = await store.applyScan(projectId, parsed.flows, now);
	const [a] = list.flows;

	assert.ok(a);
	assert.equal(a.start.length, 300);

	const edited = await store.saveEdits(projectId, [edit(a)]);

	assert.ok(edited.ok);
	assert.equal(edited.list.flows[0]?.start, start);

	const ignored = await store.saveEdits(projectId, [edit(a, { state: 'ignored' })]);

	assert.ok(ignored.ok);
	assert.equal(ignored.list.flows[0]?.start, start);
});

test('parseScanResult reads similarTo and drops one that does not fit, keeping the item', () => {
	const parse = (similarTo: unknown, screenSimilarTo: unknown = undefined) =>
		parseScanResult(
			JSON.stringify({
				structured_output: {
					flows: [
						{
							name: 'Sign',
							start: '/sign',
							access: 'unknown',
							similarTo,
							screens: [{ name: 'Pad', kind: 'page', similarTo: screenSimilarTo }],
						},
					],
				},
			})
		);
	const flow = (similarTo: unknown, screenSimilarTo?: unknown) => {
		const result = parse(similarTo, screenSimilarTo);

		assert.ok(result.ok);

		return result.flows[0];
	};

	assert.deepEqual(flow({ id: ' old ', reason: ' It moved. ' }, { id: 'pad', reason: 'Same pad.' }), {
		name: 'Sign',
		start: '/sign',
		access: 'unknown',
		files: [],
		similarTo: { id: 'old', reason: 'It moved.' },
		screens: [{ name: 'Pad', kind: 'page', similarTo: { id: 'pad', reason: 'Same pad.' } }],
	});
	assert.equal(flow({ id: 'old', reason: 'x'.repeat(300) })?.similarTo?.reason.length, 200);

	for (const bad of [
		'old',
		7,
		null,
		[],
		{ id: 'old' },
		{ reason: 'It moved.' },
		{ id: '', reason: 'x' },
		{ id: 'a', reason: ' ' },
	]) {
		const kept = flow(bad, bad);

		assert.equal(kept?.name, 'Sign', JSON.stringify(bad));
		assert.ok(!('similarTo' in (kept ?? {})), JSON.stringify(bad));
		assert.ok(!('similarTo' in (kept?.screens[0] ?? {})), JSON.stringify(bad));
	}
});

/** The scanned flow `parseScanResult` makes of one answer flow carrying `files`, and the top-level `sharedFiles`. */
const parsedFiles = (files: unknown, sharedFiles?: unknown) => {
	const result = parseScanResult(
		JSON.stringify({
			structured_output: {
				flows: [{ name: 'Sign', start: '/sign', access: 'unknown', files, screens: [] }],
				sharedFiles,
			},
		})
	);

	assert.ok(result.ok);

	return { files: result.flows[0]?.files, sharedFiles: result.sharedFiles };
};

test('parseScanResult reads files and sharedFiles', () => {
	const dirty = [
		'src/pages/offers.tsx',
		' ./src/app.routes.ts ',
		'/etc/passwd',
		'../x.ts',
		'src/../x.ts',
		'',
		5,
		'src/pages/offers.tsx',
		'a'.repeat(301),
	];
	const clean = ['src/pages/offers.tsx', 'src/app.routes.ts'];

	assert.deepEqual(parsedFiles(dirty, dirty), { files: clean, sharedFiles: clean });

	const forty = Array.from({ length: 40 }, (_, i) => `src/p${i}.ts`);

	assert.deepEqual(parsedFiles(forty, forty).files, forty.slice(0, maxFiles));
	assert.equal(maxFiles, 30);
	assert.deepEqual(parsedFiles(forty, forty).sharedFiles, forty.slice(0, 30));
	assert.deepEqual(parsedFiles(undefined), { files: [], sharedFiles: [] });
	assert.deepEqual(parsedFiles('src/a.ts', { 0: 'src/a.ts' }), { files: [], sharedFiles: [] });
	// Windows-style separators and `..` hidden behind them are refused too.
	assert.deepEqual(repoPaths(['src\\..\\x.ts', 'C:\\x.ts', 'src/ok.ts', '..', '.', './']), ['src/ok.ts']);
});

test('lists saved before files read with empty ones', async () => {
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
		state: 'active',
		hiddenAt: null,
		addedAt: null,
		screens: [],
	};

	await mkdir(path.join(dataDir, 'flows'));
	await writeFile(
		path.join(dataDir, 'flows', `${projectId}.json`),
		JSON.stringify({ scannedAt: null, dismissed: [], flows: [old, { ...old, id: 'b', files: 'src/a.ts' }] })
	);

	const list = await store.get(projectId);

	assert.deepEqual(
		list.flows.map((flow) => flow.files),
		[[], []]
	);
	assert.deepEqual(list.sharedFiles, []);
});

test('saving edits keeps a flow files, and a new designer flow has none', async () => {
	const store = await freshStore();
	const { flows } = await store
		.applyScan(projectId, [{ ...firstScan[0]!, files: ['src/a.tsx'] }], now)
		.then((r) => r.list);
	const [flow] = flows;

	assert.ok(flow);

	const result = await store.saveEdits(projectId, [
		edit(flow, { name: 'Renamed' }),
		{ name: 'Own flow', start: '/own', access: 'logged-in', state: 'active', screens: [] },
	]);

	assert.ok(result.ok);
	assert.deepEqual(
		result.list.flows.map((f) => [f.name, f.files]),
		[
			['Renamed', ['src/a.tsx']],
			['Own flow', []],
		]
	);
});

test('choosing the new one takes the files the held-back flow carried', async () => {
	const store = await freshStore();
	const { list } = await store.applyScan(projectId, [sign, checkout], now);
	const [signFlow] = list.flows;

	assert.ok(signFlow);
	assert.ok((await store.saveEdits(projectId, [edit(signFlow, { state: 'deleted' })], now)).ok);
	await store.applyScan(projectId, [sign, checkout, { ...signature, files: ['src/signature.tsx'] }], t1);

	const resolved = await store.resolveConflict(projectId, signatureKey, 'new');

	assert.deepEqual(resolved.flows.at(-1)?.files, ['src/signature.tsx']);
});

test('the store saves, edits and removes a project list', async () => {
	const dataDir = await mkdtemp(path.join(tmpdir(), 'flow-flows-'));
	const store = createFlowStore({ dataDir });

	assert.deepEqual(await store.get(projectId), empty);

	const { list: stored } = await store.applyScan(projectId, firstScan, now);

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
	assert.deepEqual([list.conflicts, list.resolved], [[], []]);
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
		).list;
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

test(
	"a flow file that can't be read for the moment is left alone and the save fails",
	{ skip: runsAsRoot && 'chmod 000 does not block root' },
	async (t) => {
		const dataDir = await mkdtemp(path.join(tmpdir(), 'flow-flows-'));
		const store = createFlowStore({ dataDir });
		const file = path.join(dataDir, 'flows', `${projectId}.json`);
		const { list } = await store.applyScan(projectId, firstScan, now);
		const [login] = list.flows;

		assert.ok(login);

		const before = await readFile(file, 'utf8');

		await chmod(file, 0o000);
		t.after(() => chmod(file, 0o600));

		await assert.rejects(store.get(projectId));
		await assert.rejects(store.saveEdits(projectId, [edit(login, { name: 'Renamed' })]));
		await assert.rejects(store.applyScan(projectId, [], now));

		await chmod(file, 0o600);

		assert.equal(await readFile(file, 'utf8'), before);
		assert.deepEqual((await store.get(projectId)).flows, list.flows);
	}
);

test('the store refuses ids that are not project ids', async () => {
	const store = createFlowStore({ dataDir: await mkdtemp(path.join(tmpdir(), 'flow-flows-')) });

	await assert.rejects(store.get('../x'));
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

	for (let round = 0; round < 14; round++) list = mergeScan(list, scan(round), now).list;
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

	const {
		list: { flows },
	} = await store.applyScan(projectId, suggested, now);
	const [offers, about, help] = flows;

	assert.ok(offers && about && help);
	// The designer decides About themselves, while the check is still running.
	assert.ok((await store.saveEdits(projectId, [edit(offers), edit(about, { access: 'logged-out' }), edit(help)])).ok);

	const list = await store.setCheckedAccess(
		projectId,
		new Map<string, Access>([
			['offers', 'logged-in'],
			['about', 'logged-in'],
			['gone', 'logged-in'],
		])
	);
	const byId = Object.fromEntries(list.flows.map((flow) => [flow.id, [flow.access, flow.accessFrom]]));

	assert.deepEqual(byId, {
		offers: ['logged-in', 'check'],
		about: ['logged-out', 'designer'],
		help: ['unknown', 'scan'],
	});
	assert.deepEqual(await store.get(projectId), list);
});

test('the access check fills in active flows only', async () => {
	const store = await freshStore();
	const { flows } = await scanned(store, ['a', 'b', 'c']);
	const [a, b, c] = flows;

	assert.ok(a && b && c);
	assert.ok(
		(await store.saveEdits(projectId, [edit(a), edit(b, { state: 'ignored' }), edit(c, { state: 'deleted' })])).ok
	);

	const list = await store.setCheckedAccess(
		projectId,
		new Map<string, Access>([
			['a', 'logged-in'],
			['b', 'logged-in'],
			['c', 'logged-in'],
		])
	);

	assert.deepEqual(
		list.flows.map((flow) => [flow.id, flow.state, flow.access, flow.accessFrom]),
		[
			['a', 'active', 'logged-in', 'check'],
			['b', 'ignored', 'unknown', 'scan'],
			['c', 'deleted', 'unknown', 'scan'],
		]
	);
});

test('a checked access for a flow with id "constructor" is stored as given', async () => {
	const store = await freshStore();
	// Lists stored before ids were kept off Object.prototype names can hold such ids.
	const stored = await store.importList(projectId, {
		dismissed: [],
		resolved: [],
		sharedFiles: [],
		flows: ['constructor', 'toString'].map((id) => ({
			id,
			name: `Flow ${id}`,
			start: `/${id}`,
			access: 'unknown' as const,
			accessFrom: 'scan' as const,
			origin: 'scan' as const,
			edited: false,
			missing: false,
			state: 'active' as const,
			hiddenAt: null,
			addedAt: now,
			files: [],
			notes: '',
			screens: [],
		})),
	});

	assert.deepEqual(
		stored.flows.map((flow) => [flow.id, flow.access]),
		[
			['constructor', 'unknown'],
			['toString', 'unknown'],
		]
	);

	const list = await store.setCheckedAccess(projectId, new Map<string, Access>([['constructor', 'logged-in']]));

	assert.equal(list.flows[0]?.access, 'logged-in');
	assert.equal(list.flows[1]?.access, 'unknown'); // "toString" was not checked
	assert.equal(checkFlowList(list).ok, true);
	assert.deepEqual(await store.get(projectId), list);
});

const t1 = '2026-11-28T10:00:00.000Z';

const sign: ScannedFlow = {
	id: 'sign',
	name: 'Sign',
	start: '/contracts/1/sign',
	access: 'logged-in',
	screens: [{ id: 'pad', name: 'Signature pad', kind: 'page' }],
};

const signature: ScannedFlow = {
	id: 'signature',
	name: 'Signature',
	start: '/contracts/1/signature',
	access: 'logged-in',
	screens: [{ id: 'sig-pad', name: 'Pad', kind: 'page' }],
	similarTo: { id: 'sign', reason: 'The route moved.' },
};

const signatureKey = flowKey('signature', '/contracts/1/signature');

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

const noItems = { id: 'no-items', name: ' empty CART ', kind: 'state' as const };
const noItemsKey = screenKey('checkout', 'no-items', noItems.name);

/** `sign` deleted by the designer, then a scan at `t1` that returns `signature` and holds it back. */
async function withFlowConflict(store: FlowStore): Promise<FlowList> {
	const { list } = await store.applyScan(projectId, [sign, checkout], now);
	const [signFlow] = list.flows;

	assert.ok(signFlow);
	assert.ok((await store.saveEdits(projectId, [edit(signFlow, { state: 'deleted' })], now)).ok);

	const scan = await store.applyScan(projectId, [sign, checkout, signature], t1);

	assert.deepEqual(
		scan.list.conflicts.map((conflict) => conflict.id),
		[signatureKey]
	);

	return scan.list;
}

/** `empty` deleted from `checkout` by the designer, then a scan at `t1` that returns `no-items` and holds it back. */
async function withScreenConflict(store: FlowStore, extraScreens = 0): Promise<FlowList> {
	const extra = Array.from({ length: extraScreens }, (_, i) => ({
		id: `extra-${i}`,
		name: `Extra ${i}`,
		kind: 'page' as const,
	}));
	const first = { ...checkout, screens: [...checkout.screens, ...extra] };
	const { list } = await store.applyScan(projectId, [first], now);
	const [flow] = list.flows;

	assert.ok(flow);
	assert.ok(
		(
			await store.saveEdits(
				projectId,
				[edit(flow, { screens: edit(flow).screens.map((screen) => ({ ...screen, deleted: screen.id === 'empty' })) })],
				now
			)
		).ok
	);

	const scan = await store.applyScan(projectId, [{ ...first, screens: [...first.screens, noItems] }], t1);

	assert.deepEqual(
		scan.list.conflicts.map((conflict) => conflict.id),
		[noItemsKey]
	);

	return scan.list;
}

test('choosing the new one adds it as active and keeps the hidden one hidden', async () => {
	const store = await freshStore();

	await withFlowConflict(store);

	const list = await store.resolveConflict(projectId, signatureKey, 'new');
	const added = list.flows.at(-1);

	assert.equal(added?.id, 'signature');
	assert.deepEqual([added?.state, added?.origin, added?.addedAt], ['active', 'scan', t1]);
	assert.deepEqual(
		added?.screens.map((screen) => [screen.id, screen.name, screen.deleted]),
		[['sig-pad', 'Pad', false]]
	);
	assert.equal(list.flows.find((flow) => flow.id === 'sign')?.state, 'deleted');
	assert.deepEqual([list.conflicts, list.resolved], [[], []]);
	assert.deepEqual(await store.get(projectId), list);

	const rescan = await store.applyScan(projectId, [sign, checkout, signature], t1);

	assert.deepEqual(rescan.list.flows, list.flows);
	assert.deepEqual(rescan.list.conflicts, []);
});

test('choosing the old one drops the new item and remembers it', async () => {
	const store = await freshStore();

	await withFlowConflict(store);

	const list = await store.resolveConflict(projectId, signatureKey, 'old');

	assert.deepEqual(
		list.flows.map((flow) => flow.id),
		['sign', 'checkout']
	);
	assert.deepEqual([list.conflicts, list.resolved], [[], [signatureKey]]);
	assert.deepEqual(await store.get(projectId), list);

	const rescan = await store.applyScan(projectId, [sign, checkout, signature], t1);

	assert.deepEqual(rescan.list.conflicts, []);
	assert.deepEqual(rescan.summary, { flows: 0, screens: 0, leftOut: 0, conflicts: 0 });
});

test("a screen conflict's new screen goes at the end of its flow", async () => {
	const store = await freshStore();

	await withScreenConflict(store);

	const list = await store.resolveConflict(projectId, noItemsKey, 'new');
	const screens = list.flows[0]?.screens;

	assert.deepEqual(
		screens?.map((screen) => [screen.id, screen.deleted]),
		[
			['cart', false],
			['empty', true],
			['no-items', false],
		]
	);
	assert.deepEqual(
		[screens?.at(-1)?.origin, screens?.at(-1)?.name, screens?.at(-1)?.kind],
		['scan', noItems.name, 'state']
	);
	assert.deepEqual([list.conflicts, list.resolved], [[], []]);
});

test("a screen conflict's old choice remembers the screen", async () => {
	const store = await freshStore();

	await withScreenConflict(store);

	const list = await store.resolveConflict(projectId, noItemsKey, 'old');

	assert.deepEqual(
		list.flows[0]?.screens.map((screen) => screen.id),
		['cart', 'empty']
	);
	assert.deepEqual([list.conflicts, list.resolved], [[], [noItemsKey]]);
});

test('resolving a conflict that is gone changes nothing', async () => {
	const store = await freshStore();
	const pending = await withFlowConflict(store);

	assert.deepEqual(await store.resolveConflict(projectId, 'never-there', 'new'), pending);
	assert.deepEqual(await store.resolveConflict(projectId, 'never-there', 'old'), pending);

	const resolved = await store.resolveConflict(projectId, signatureKey, 'old');

	assert.deepEqual(await store.resolveConflict(projectId, signatureKey, 'old'), resolved);
	assert.deepEqual(await store.resolveConflict(projectId, signatureKey, 'new'), resolved);
	assert.deepEqual(await store.get(projectId), resolved);
});

test('resolving a screen conflict whose flow was deleted meanwhile changes nothing', async () => {
	const store = await freshStore();
	const pending = await withScreenConflict(store);
	const [flow] = pending.flows;

	assert.ok(flow);

	const saved = await store.saveEdits(projectId, [edit(flow, { state: 'deleted' })], now);

	assert.ok(saved.ok);
	assert.deepEqual(saved.list.conflicts, []);
	assert.deepEqual(await store.resolveConflict(projectId, noItemsKey, 'new'), saved.list);
	assert.deepEqual(await store.resolveConflict(projectId, noItemsKey, 'old'), saved.list);
});

test('resolving a conflict whose hidden item was restored changes nothing', async () => {
	const store = await freshStore();
	const pending = await withFlowConflict(store);
	const signFlow = pending.flows.find((flow) => flow.id === 'sign');

	assert.ok(signFlow);

	const saved = await store.saveEdits(projectId, [edit(signFlow, { state: 'active' })], t1);

	assert.ok(saved.ok);
	assert.deepEqual(saved.list.conflicts, []);
	assert.deepEqual(await store.resolveConflict(projectId, signatureKey, 'new'), saved.list);
});

test('the new flow is refused when the list is full, and the conflict stays pending', async () => {
	const store = await freshStore();

	await store.applyScan(projectId, [sign], now);

	const [signFlow] = (await store.get(projectId)).flows;

	assert.ok(signFlow);
	assert.ok((await store.saveEdits(projectId, [edit(signFlow, { state: 'deleted' })], now)).ok);

	for (let round = 0; round < 13; round++) {
		const count = Math.min(40, maxStoredFlows - 1 - round * 40);

		if (count <= 0) break;
		await scanned(
			store,
			Array.from({ length: count }, (_, i) => `r${round}-${i}`)
		);
	}
	assert.equal((await store.get(projectId)).flows.length, maxStoredFlows);

	const full = (await store.applyScan(projectId, [signature], t1)).list;

	assert.equal(full.conflicts.length, 1);
	await assert.rejects(
		store.resolveConflict(projectId, signatureKey, 'new'),
		/The list is full: it holds at most 500 flows\./
	);
	assert.deepEqual(await store.get(projectId), full);

	const dropped = await store.resolveConflict(projectId, signatureKey, 'old');

	assert.deepEqual(dropped.resolved, [signatureKey]);
});

test('the new screen is refused when its flow is full, and the conflict stays pending', async () => {
	const store = await freshStore();
	const full = await withScreenConflict(store, 98);

	assert.equal(full.flows[0]?.screens.length, 100);
	await assert.rejects(store.resolveConflict(projectId, noItemsKey, 'new'), /A flow holds at most 100 screens\./);
	assert.deepEqual(await store.get(projectId), full);
});

test('a resolved-in flow whose id is taken gets a free one', async () => {
	const store = await freshStore();

	await withFlowConflict(store);

	const [signFlow, checkoutFlow] = (await store.get(projectId)).flows;

	assert.ok(signFlow && checkoutFlow);
	// The designer adds a flow of their own with the id the conflict would take.
	assert.ok(
		(
			await store.saveEdits(
				projectId,
				[
					edit(signFlow),
					edit(checkoutFlow),
					{ name: 'Signature', start: '/mine', access: 'unknown', state: 'active', screens: [] },
				],
				t1
			)
		).ok
	);

	const list = await store.resolveConflict(projectId, signatureKey, 'new');

	assert.deepEqual(
		list.flows.map((flow) => flow.id),
		['sign', 'checkout', 'signature', 'signature-2']
	);
	assert.equal(list.flows.at(-1)?.start, '/contracts/1/signature');
});

test('a save without access keeps the login setting a scan filled in meanwhile', async () => {
	const store = await freshStore();
	const flow = (access: 'unknown' | 'logged-in'): ScannedFlow => ({
		id: 'pay',
		name: 'Pay',
		start: '/pay',
		access,
		screens: [
			{ id: 'form', name: 'Form', kind: 'page' },
			{ id: 'done', name: 'Done', kind: 'page' },
		],
	});

	// The editor opens on "Not sure", then a scan fills the login setting in.
	const opened = (await store.applyScan(projectId, [flow('unknown')], now)).list.flows[0];

	assert.ok(opened);
	await store.applyScan(projectId, [flow('logged-in')], t1);

	const { access: _access, ...reorder } = edit(opened, { screens: [...edit(opened).screens].reverse() });
	const saved = await store.saveEdits(projectId, [reorder]);

	assert.ok(saved.ok, JSON.stringify(!saved.ok && saved.errors));
	assert.deepEqual(
		saved.list.flows[0]?.screens.map((screen) => screen.id),
		['done', 'form']
	);
	assert.deepEqual([saved.list.flows[0]?.access, saved.list.flows[0]?.accessFrom], ['logged-in', 'scan']);

	const rescanned = (await store.applyScan(projectId, [flow('unknown')], t1)).list.flows[0];

	assert.deepEqual([rescanned?.access, rescanned?.accessFrom], ['logged-in', 'scan']);
});

test('an edit with a changed access sets it as the designer’s, and an unchanged one does not', async () => {
	const store = await freshStore();
	const [pay] = (await scanned(store, ['pay'])).flows;

	assert.ok(pay);

	const unchanged = await store.saveEdits(projectId, [edit(pay)]);

	assert.ok(unchanged.ok);
	assert.deepEqual([unchanged.list.flows[0]?.access, unchanged.list.flows[0]?.accessFrom], ['unknown', 'scan']);

	const changed = await store.saveEdits(projectId, [edit(pay, { access: 'logged-out' })]);

	assert.ok(changed.ok);
	assert.deepEqual([changed.list.flows[0]?.access, changed.list.flows[0]?.accessFrom], ['logged-out', 'designer']);
});

test('a new flow must say whether it needs a login', async () => {
	const store = await freshStore();
	const [pay] = (await scanned(store, ['pay'])).flows;

	assert.ok(pay);

	const noAccess = { name: 'Own', start: '/own', state: 'active' as const, screens: [] };
	const refused = await store.saveEdits(projectId, [noAccess]);

	assert.equal(refused.ok, false);
	assert.deepEqual(!refused.ok && refused.errors, { '0.access': 'Choose whether it needs a login.' });

	// An id that is not in the list is a new flow too.
	const unknownId = await store.saveEdits(projectId, [{ ...noAccess, id: 'nope' }]);

	assert.deepEqual(!unknownId.ok && unknownId.errors, { '0.access': 'Choose whether it needs a login.' });

	// An access that is not one of the values is refused for an existing flow as well.
	const bad = await store.saveEdits(projectId, [edit(pay, { access: 'maybe' as never })]);

	assert.deepEqual(!bad.ok && bad.errors, { '0.access': 'Choose whether it needs a login.' });
});

/** A store whose stored list is `list`, written as the store writes it. */
async function storeWith(list: FlowList) {
	const dataDir = await mkdtemp(path.join(tmpdir(), 'flow-flows-'));
	const file = path.join(dataDir, 'flows', `${projectId}.json`);

	await mkdir(path.dirname(file), { recursive: true });
	await writeFile(file, `${JSON.stringify(list, null, '\t')}\n`);

	return { dataDir, file, store: createFlowStore({ dataDir }) };
}

const importedFlow = (id: string, overrides: Partial<Flow> = {}): Flow => ({
	id,
	name: id,
	start: `/${id}`,
	access: 'logged-in',
	accessFrom: 'scan',
	origin: 'scan',
	edited: false,
	missing: false,
	state: 'active',
	hiddenAt: null,
	addedAt: null,
	files: [],
	notes: '',
	screens: [{ id: 'a', name: 'A', kind: 'page', origin: 'scan', edited: false, missing: false, deleted: false }],
	...overrides,
});

test('importList writes ids, hiddenAt, dismissed and resolved as given', async () => {
	const store = await freshStore();
	const shared = {
		flows: [importedFlow('x'), importedFlow('y', { state: 'ignored', hiddenAt: '2026-11-29T09:00:00.000Z' })],
		sharedFiles: ['src/styles.css'],
		dismissed: ['old'],
		resolved: [flowKey('x', '/x')],
	};

	await store.importList(projectId, shared);
	assert.deepEqual(await store.get(projectId), { ...shared, scannedAt: null, conflicts: [] });
});

test('importList keeps my scan time and the conflicts that still stand', async () => {
	const hidden = importedFlow('archive', { state: 'ignored', hiddenAt: '2026-11-29T09:00:00.000Z' });
	const deleted = importedFlow('drafts', { state: 'deleted', hiddenAt: '2026-11-29T09:00:00.000Z' });
	const conflict = (hiddenId: string) => ({
		id: flowKey('new', `/${hiddenId}-new`),
		kind: 'flow' as const,
		item: { id: `${hiddenId}-new`, name: 'New', start: `/${hiddenId}-new`, access: 'logged-in' as const, screens: [] },
		hiddenId,
		reason: 'Looks the same.',
		from: 'claude' as const,
	});
	const { store } = await storeWith({
		scannedAt: '2026-11-29T08:00:00.000Z',
		dismissed: [],
		flows: [hidden, deleted],
		conflicts: [conflict('archive'), conflict('drafts')],
		resolved: [],
		sharedFiles: [],
	});

	// The import keeps archive hidden and makes drafts active again.
	await store.importList(projectId, {
		flows: [hidden, { ...deleted, state: 'active', hiddenAt: null }],
		sharedFiles: [],
		dismissed: [],
		resolved: [],
	});

	const list = await store.get(projectId);

	assert.equal(list.scannedAt, '2026-11-29T08:00:00.000Z');
	assert.deepEqual(list.conflicts, [conflict('archive')]);
});

test('importList refuses a broken list and writes nothing', async () => {
	const { store, file } = await storeWith({
		scannedAt: null,
		dismissed: [],
		flows: [importedFlow('x')],
		conflicts: [],
		resolved: [],
		sharedFiles: [],
	});
	const before = await readFile(file, 'utf8');

	await assert.rejects(
		store.importList(projectId, {
			flows: [importedFlow('x', { start: 'x' })],
			sharedFiles: [],
			dismissed: [],
			resolved: [],
		}),
		/This share has a broken flow "x"/
	);
	assert.equal(await readFile(file, 'utf8'), before);
});

test('a stored list from before notes reads with empty notes', async () => {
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
		state: 'active',
		hiddenAt: null,
		addedAt: null,
		files: [],
		screens: [],
	};

	await mkdir(path.join(dataDir, 'flows'));
	await writeFile(
		path.join(dataDir, 'flows', `${projectId}.json`),
		JSON.stringify({ scannedAt: null, dismissed: [], flows: [old, { ...old, id: 'b', notes: 5 }] })
	);

	const list = await store.get(projectId);

	assert.deepEqual(
		list.flows.map((flow) => flow.notes),
		['', '']
	);
});

test('a save with notes keeps them, cleaned', async () => {
	const store = await freshStore();
	const flow = (await scanned(store, ['a'])).flows[0];

	assert.ok(flow);

	const saved = await store.saveEdits(projectId, [edit(flow, { notes: '  Use Test d.o.o.\r\n ' })]);

	assert.ok(saved.ok, JSON.stringify(!saved.ok && saved.errors));
	assert.equal(saved.list.flows[0]?.notes, 'Use Test d.o.o.');
	assert.equal((await store.get(projectId)).flows[0]?.notes, 'Use Test d.o.o.');
});

test('a save without notes keeps the stored notes', async () => {
	const store = await freshStore();
	const flow = (await scanned(store, ['a'])).flows[0];

	assert.ok(flow);
	await store.saveEdits(projectId, [edit(flow, { notes: 'Use Test d.o.o.' })]);

	const saved = await store.saveEdits(projectId, [edit(flow, { name: 'Renamed' })]);

	assert.ok(saved.ok, JSON.stringify(!saved.ok && saved.errors));
	assert.equal(saved.list.flows[0]?.notes, 'Use Test d.o.o.');
});

test('notes with an address are refused by field', async () => {
	const store = await freshStore();
	const flow = (await scanned(store, ['a'])).flows[0];

	assert.ok(flow);
	assert.deepEqual(await store.saveEdits(projectId, [edit(flow, { notes: 'Go to https://x.test' })]), {
		ok: false,
		errors: { '0.notes': 'Leave addresses out of the notes: describe the page instead.' },
	});
	assert.equal((await store.get(projectId)).flows[0]?.notes, '');
});

test('a rescan leaves notes as they are and does not mark the flow edited', async () => {
	const store = await freshStore();
	const flow = (await scanned(store, ['a'])).flows[0];

	assert.ok(flow);
	await store.saveEdits(projectId, [edit(flow, { notes: 'Use Test d.o.o.' })]);

	const rescanned = (await scanned(store, ['a'])).flows[0];

	assert.equal(rescanned?.notes, 'Use Test d.o.o.');
	assert.equal(rescanned?.edited, false);
});

test('a scanned flow starts with empty notes', async () => {
	const store = await freshStore();
	const list = (await store.applyScan(projectId, firstScan, now)).list;

	assert.deepEqual(
		list.flows.map((flow) => flow.notes),
		['', '']
	);
});
