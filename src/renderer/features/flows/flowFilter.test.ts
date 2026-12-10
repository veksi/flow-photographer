import { expect, test } from 'vitest';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type {
	CaptureEntry,
	CaptureRecord,
	CompareResult,
	DesignLink,
	Flow,
	FlowList,
	OutdatedReport,
	Screen,
	ScreenAttempt,
} from '../../../shared/types.ts';
import {
	countChoices,
	emptyFilter,
	isFiltering,
	matchFlows,
	matchRefs,
	type FilterData,
	type FlowFilter,
} from './flowFilter.ts';
import type { FlowMatch } from './flowFilter.ts';

const screen = (id: string, overrides: Partial<Screen> = {}): Screen => ({
	id,
	name: id,
	kind: 'page',
	origin: 'scan',
	edited: false,
	missing: false,
	deleted: false,
	...overrides,
});

const flow = (id: string, overrides: Partial<Flow>, screens: Screen[]): Flow => ({
	id,
	name: id,
	start: `/${id}`,
	access: 'logged-out',
	accessFrom: 'scan',
	origin: 'scan',
	edited: false,
	missing: false,
	state: 'active',
	hiddenAt: null,
	addedAt: null,
	files: [],
	notes: '',
	screens,
	...overrides,
});

const key = (flowId: string, screenId: string) => screenStoreKey(flowId, screenId);
const entry = (result: CompareResult) => ({ compare: { result } }) as CaptureEntry;
const attempt = (outcome: ScreenAttempt['outcome']) => ({ outcome }) as ScreenAttempt;
const link = { fileKey: 'f', nodeId: '1:2', url: 'https://www.figma.com/design/f?node-id=1-2' } satisfies DesignLink;

const list: FlowList = {
	scannedAt: null,
	dismissed: [],
	conflicts: [],
	resolved: [],
	sharedFiles: [],
	flows: [
		flow('a', { name: 'Create offer', start: '/offers', access: 'logged-in' }, [
			screen('a0', { name: 'Offer list' }),
			screen('a1', { name: 'Empty list', kind: 'state' }),
			screen('a2', { name: 'Old', deleted: true }),
		]),
		flow('b', { name: 'Log in', start: '/login' }, [
			screen('b0', { name: 'Login' }),
			screen('b1', { name: 'Wrong password', kind: 'state', origin: 'designer' }),
		]),
		flow('c', { name: 'Reports', start: '/reports', access: 'unknown', state: 'ignored' }, [
			screen('c0', { name: 'Report' }),
		]),
		flow('d', { name: 'Empty', start: '/empty', access: 'logged-in' }, []),
	],
};

const captures: CaptureRecord = {
	version: 1,
	lastRun: null,
	screens: {
		[key('a', 'a0')]: { captures: { '390': entry('changed') }, last: null },
		[key('a', 'a1')]: { captures: {}, last: attempt('couldnt') },
		[key('b', 'b0')]: { captures: { '390': entry('same') }, last: null },
	},
};

const outdated: OutdatedReport = {
	commit: null,
	notice: null,
	screens: {
		[key('a', 'a0')]: { state: 'outdated', reason: null },
		[key('a', 'a2')]: { state: 'outdated', reason: null },
		[key('b', 'b0')]: { state: 'maybe-outdated', reason: null },
		[key('c', 'c0')]: { state: 'outdated', reason: null },
	},
};

const data: FilterData = {
	list,
	captures,
	outdated,
	links: { [key('b', 'b0')]: link },
	frames: { [key('b', 'b0')]: ['390'] },
};

const ids = (matches: FlowMatch[]) => matches.map(({ flow, screens }) => [flow.id, screens.map((s) => s.id)]);

test('matchFlows: no filter shows the active flows with their live screens', () => {
	expect(ids(matchFlows(data, emptyFilter))).toEqual([
		['a', ['a0', 'a1']],
		['b', ['b0', 'b1']],
		['d', []],
	]);
	expect(matchFlows(data, emptyFilter)[0].live).toBe(2);
});

test('matchFlows: choices in one filter add up', () => {
	expect(ids(matchFlows(data, { ...emptyFilter, access: ['logged-out', 'unknown'] }))).toEqual([['b', ['b0', 'b1']]]);
});

test('matchFlows: different filters narrow each other', () => {
	expect(ids(matchFlows(data, { ...emptyFilter, access: ['logged-in'], shots: ['outdated'] }))).toEqual([
		['a', ['a0']],
	]);
});

test('matchFlows: a screen filter keeps only its screens, and the flow still shows', () => {
	const [a] = matchFlows(data, { ...emptyFilter, kind: ['state'], access: ['logged-in'] });
	expect([a.screens.map((s) => s.id), a.live]).toEqual([['a1'], 2]);
});

test.each<[Partial<FlowFilter>, [string, string[]][]]>([
	[
		{ shots: ['none'] },
		[
			['a', ['a1']],
			['b', ['b1']],
		],
	],
	[{ shots: ['couldnt'] }, [['a', ['a1']]]],
	[{ shots: ['changed'] }, [['a', ['a0']]]],
	[
		{ shots: ['outdated'] },
		[
			['a', ['a0']],
			['b', ['b0']],
		],
	],
	[{ shots: ['changed', 'couldnt'] }, [['a', ['a0', 'a1']]]],
	[{ design: ['linked'] }, [['b', ['b0']]]],
	[
		{ design: ['unlinked'] },
		[
			['a', ['a0', 'a1']],
			['b', ['b1']],
		],
	],
	[{ figma: ['placed'] }, [['b', ['b0']]]],
	[
		{ figma: ['unplaced'] },
		[
			['a', ['a0', 'a1']],
			['b', ['b1']],
		],
	],
	[{ origin: ['designer'] }, [['b', ['b1']]]],
])('matchFlows: %j', (part, expected) => {
	expect(ids(matchFlows(data, { ...emptyFilter, ...part }))).toEqual(expected);
});

test('matchFlows: text in a flow name or start passes all its screens, text in a screen name only that screen', () => {
	expect(ids(matchFlows(data, { ...emptyFilter, text: '  OFFERS ' }))).toEqual([['a', ['a0', 'a1']]]);
	expect(ids(matchFlows(data, { ...emptyFilter, text: 'password' }))).toEqual([['b', ['b1']]]);
	expect(ids(matchFlows(data, { ...emptyFilter, text: 'list' }))).toEqual([['a', ['a0', 'a1']]]);
});

test('matchFlows: Status with choices shows hidden flows, and only the chosen', () => {
	expect(ids(matchFlows(data, { ...emptyFilter, status: ['ignored'] }))).toEqual([['c', ['c0']]]);
	expect(ids(matchFlows(data, { ...emptyFilter, status: ['ready', 'ignored'] })).map(([id]) => id)).toEqual([
		'a',
		'b',
		'c',
		'd',
	]);
});

test('matchFlows: a flow with no screens hides once a screen filter or a text that is not its own is set', () => {
	expect(ids(matchFlows(data, { ...emptyFilter, kind: ['page'] })).map(([id]) => id)).toEqual(['a', 'b']);
	expect(ids(matchFlows(data, { ...emptyFilter, text: 'empty' }))).toEqual([
		['a', ['a1']],
		['d', []],
	]);
});

test('matchFlows: a filter whose record has not loaded matches nothing', () => {
	const loading = { ...data, captures: undefined, outdated: undefined, links: undefined, frames: undefined };
	const parts: Partial<FlowFilter>[] = [
		{ shots: ['none'] },
		{ shots: ['outdated'] },
		{ design: ['unlinked'] },
		{ figma: ['unplaced'] },
	];
	for (const part of parts) expect(matchFlows(loading, { ...emptyFilter, ...part })).toEqual([]);
	expect(ids(matchFlows(loading, { ...emptyFilter, kind: ['state'] }))).toEqual([
		['a', ['a1']],
		['b', ['b1']],
	]);
});

test.each(['(', '[a-', '\\', '.*', '🙂'])('matchFlows: the text %s is plain text', (text) => {
	expect(matchFlows(data, { ...emptyFilter, text })).toEqual([]);
});

test('matchFlows: text ignores case beyond ASCII', () => {
	const named = { ...data, list: { ...data.list, flows: [flow('s', { name: 'Šifrarnik' }, [screen('s0')])] } };
	expect(ids(matchFlows(named, { ...emptyFilter, text: 'šIFRA' }))).toEqual([['s', ['s0']]]);
});

test('matchRefs: the matching screens of active flows only, in list order', () => {
	expect(matchRefs(matchFlows(data, { ...emptyFilter, status: ['ready', 'ignored'], shots: ['outdated'] }))).toEqual([
		{ flowId: 'a', screenId: 'a0' },
		{ flowId: 'b', screenId: 'b0' },
	]);
});

test('countChoices: flows for Access and Status, live screens of active flows for the rest', () => {
	const counts = countChoices(data);
	expect(counts.access).toEqual({ 'logged-in': 2, 'logged-out': 1, unknown: 1 });
	expect(counts.status).toEqual({ ready: 3, new: 0, missing: 0, ignored: 1, deleted: 0 });
	expect(counts.kind).toEqual({ page: 2, state: 2 });
	expect(counts.shots).toEqual({ none: 2, couldnt: 1, changed: 1, outdated: 2 });
	expect(counts.design).toEqual({ linked: 1, unlinked: 3 });
	expect(counts.figma).toEqual({ placed: 1, unplaced: 3 });
	expect(counts.origin).toEqual({ scan: 3, designer: 1 });
});

test('countChoices: a count whose record has not loaded is 0', () => {
	const counts = countChoices({
		...data,
		captures: undefined,
		outdated: undefined,
		links: undefined,
		frames: undefined,
	});
	expect(counts.shots).toEqual({ none: 0, couldnt: 0, changed: 0, outdated: 0 });
	expect(counts.design).toEqual({ linked: 0, unlinked: 0 });
	expect(counts.figma).toEqual({ placed: 0, unplaced: 0 });
	expect(counts.kind).toEqual({ page: 2, state: 2 });
});

test('isFiltering: spaces alone are no filter', () => {
	expect(isFiltering({ ...emptyFilter, text: '  ' })).toBe(false);
	expect(isFiltering({ ...emptyFilter, kind: ['page'] })).toBe(true);
});
