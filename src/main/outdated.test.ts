import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { screenStoreKey } from '../shared/screen-key.ts';
import type {
	CaptureEntry,
	CaptureRecord,
	Flow,
	FlowList,
	Screen,
	ScreenCaptures,
	ScreenOutcome,
	Variants,
} from '../shared/types.ts';
import { defaultVariants } from '../shared/variants.ts';
import { fetchFailedNotice, git } from './git.ts';
import type { Git } from './git.ts';
import { checkOutdated, fileMatches } from './outdated.ts';
import { createTestRepos } from './testing/git-repos.ts';

const files = {
	'src/pages/offers.tsx': 'offers v1',
	'src/pages/people.tsx': 'people v1',
	'src/pages/offers/list.tsx': 'list v1',
	'src/styles.css': 'body {}',
	'README.md': 'one',
};

/** One variant, named `default`, as the records below are. */
const variants = defaultVariants;

const offers = screenStoreKey('offers', 'new-offer');
const people = screenStoreKey('people', 'list');
const fresh = { state: 'fresh', reason: null };
const reasons = {
	noCommit: 'This screenshot has no commit to compare.',
	gone: 'The commit of this screenshot is no longer in the app repo.',
	refresh: 'Refresh the flows to list the files behind this flow.',
	diffFailed: "Git couldn't compare the commits.",
	noRepo: "Git couldn't read the app repo.",
};

const screenOf = (id: string, deleted = false): Screen => ({
	id,
	name: id,
	kind: 'page',
	origin: 'scan',
	edited: false,
	missing: false,
	deleted,
});

const flowOf = (id: string, listed: string[], screens: Screen[], state: Flow['state'] = 'active'): Flow => ({
	id,
	name: id,
	start: `/${id}`,
	access: 'logged-out',
	accessFrom: 'scan',
	origin: 'scan',
	edited: false,
	missing: false,
	state,
	hiddenAt: null,
	addedAt: null,
	files: listed,
	screens,
});

/** `offers` (lists `src/pages/offers.tsx`) and `people` (lists `src/pages/people.tsx`), and `src/styles.css` shared. */
function listOf(peopleFiles = ['src/pages/people.tsx'], offersFiles = ['src/pages/offers.tsx']): FlowList {
	return {
		scannedAt: null,
		dismissed: [],
		conflicts: [],
		resolved: [],
		sharedFiles: ['src/styles.css'],
		flows: [flowOf('offers', offersFiles, [screenOf('new-offer')]), flowOf('people', peopleFiles, [screenOf('list')])],
	};
}

const entry = (commit: string | null, takenAt = '2026-11-30T12:00:00.000Z'): CaptureEntry => ({
	file: '/shots/example.png',
	takenAt,
	commit,
	sha256: 'a'.repeat(64),
	width: 1440,
	height: 900,
	masked: { counts: { email: 0, iban: 0, phone: 0, card: 0, secret: 0 }, selectors: {}, invalid: [], areas: [] },
	previous: null,
	compare: null,
	diff: null,
});

const captured = (captures: Record<string, CaptureEntry>, outcome: ScreenOutcome = 'taken'): ScreenCaptures => ({
	captures,
	last: { at: '2026-11-30T12:00:00.000Z', outcome, reason: null, tried: [], blockedWrites: false },
});

const recordOf = (screens: Record<string, ScreenCaptures>): CaptureRecord => ({ version: 1, screens, lastRun: null });

/** Both screens taken once, at `commit`. */
const both = (commit: string | null) =>
	recordOf({ [offers]: captured({ default: entry(commit) }), [people]: captured({ default: entry(commit) }) });

/** Throwaway repos; `taken` is the commit the app's clone starts at. */
async function setup(t: TestContext, repoFiles: Record<string, string> = files) {
	const repos = await createTestRepos(repoFiles);

	t.after(repos.remove);

	return { ...repos, taken: await repos.head(repos.app) };
}

/** The real `git`, keeping each call's args. */
function recording(fail?: (args: string[]) => boolean) {
	const calls: string[][] = [];
	const runGit: Git = async (cwd, args) => {
		calls.push(args);

		return fail?.(args) ? { ok: false, stdout: '', stderr: 'fatal: made-up failure', code: 128 } : git(cwd, args);
	};

	return { calls, runGit };
}

test('a change to a listed file marks the screen', async (t) => {
	const r = await setup(t);
	const published = await r.publish({ 'src/pages/offers.tsx': 'offers v2' });
	const report = await checkOutdated({ variants, appRepo: r.app, list: listOf(), record: both(r.taken) });

	assert.deepEqual(report, {
		commit: published,
		notice: null,
		screens: { [offers]: { state: 'outdated', reason: 'src/pages/offers.tsx changed.' }, [people]: fresh },
	});
	assert.deepEqual(Object.keys(report.screens), [offers, people], 'in flow order');
});

test("a change elsewhere doesn't", async (t) => {
	const r = await setup(t);

	await r.publish({ 'README.md': 'two' });

	const report = await checkOutdated({ variants, appRepo: r.app, list: listOf(), record: both(r.taken) });

	assert.deepEqual(report.screens, { [offers]: fresh, [people]: fresh });
});

test('a shared file marks every captured screen maybe outdated', async (t) => {
	const r = await setup(t);
	const maybe = { state: 'maybe-outdated', reason: 'src/styles.css changed.' };

	await r.publish({ 'src/styles.css': 'body { color: red }' });
	assert.deepEqual((await checkOutdated({ variants, appRepo: r.app, list: listOf(), record: both(r.taken) })).screens, {
		[offers]: maybe,
		[people]: maybe,
	});

	await r.publish({ 'src/pages/offers.tsx': 'offers v2' });
	assert.deepEqual((await checkOutdated({ variants, appRepo: r.app, list: listOf(), record: both(r.taken) })).screens, {
		[offers]: { state: 'outdated', reason: 'src/pages/offers.tsx changed.' },
		[people]: maybe,
	});
});

test("an unknown commit gives Can't tell", async (t) => {
	const r = await setup(t);
	const record = recordOf({
		[offers]: captured({ default: entry('f'.repeat(40)) }),
		[people]: captured({ default: entry(r.taken) }),
	});

	assert.deepEqual((await checkOutdated({ variants, appRepo: r.app, list: listOf(), record })).screens, {
		[offers]: { state: 'cant-tell', reason: reasons.gone },
		[people]: fresh,
	});
});

test('a short form of a real commit compares normally', async (t) => {
	const r = await setup(t);

	await r.publish({ 'src/pages/offers.tsx': 'offers v2' });

	const report = await checkOutdated({ variants, appRepo: r.app, list: listOf(), record: both(r.taken.slice(0, 7)) });

	assert.deepEqual(report.screens, {
		[offers]: { state: 'outdated', reason: 'src/pages/offers.tsx changed.' },
		[people]: fresh,
	});
});

test("a short commit that is also a branch's name gives Can't tell, not fresh", async (t) => {
	const r = await setup(t);
	const short = r.taken.slice(0, 7);
	const published = await r.publish({ 'src/pages/offers.tsx': 'offers v2' });

	// A branch named like the screenshot's short commit, at the newer commit: git would read the name as the branch.
	await r.git(r.app, 'fetch', '--quiet');
	await r.git(r.app, 'branch', short, published);

	const report = await checkOutdated({ variants, appRepo: r.app, list: listOf(), record: both(short) });

	assert.deepEqual(report.screens, {
		[offers]: { state: 'cant-tell', reason: reasons.gone },
		[people]: { state: 'cant-tell', reason: reasons.gone },
	});
});

test("an empty files gives Can't tell", async (t) => {
	const r = await setup(t);
	const list = listOf([]);

	assert.deepEqual((await checkOutdated({ variants, appRepo: r.app, list, record: both(r.taken) })).screens, {
		[offers]: fresh,
		[people]: { state: 'cant-tell', reason: reasons.refresh },
	});

	await r.publish({ 'src/styles.css': 'body { color: red }' });
	assert.deepEqual((await checkOutdated({ variants, appRepo: r.app, list, record: both(r.taken) })).screens[people], {
		state: 'maybe-outdated',
		reason: 'src/styles.css changed.',
	});
});

test('listed paths that are empty, `.`, absolute or go up match nothing', async (t) => {
	const r = await setup(t);

	await r.publish({ 'src/pages/people.tsx': 'people v2', 'README.md': 'two' });

	// None of them is a usable path, so the flow has no files: it is not marked by every change.
	const list = listOf(['', '.', './', '/', '/src/pages', '../people.tsx', 'src/../src']);

	assert.deepEqual((await checkOutdated({ variants, appRepo: r.app, list, record: both(r.taken) })).screens[people], {
		state: 'cant-tell',
		reason: reasons.refresh,
	});
	for (const listed of ['', '.', './', '/', '/src', '..', 'src/..', 'src/./pages', '../src'])
		assert.equal(fileMatches('src/pages/people.tsx', listed), false, listed);
});

test("the oldest variant's commit counts", async (t) => {
	const r = await setup(t);
	const later = await r.publish({ 'src/pages/offers.tsx': 'offers v2' });
	const record = recordOf({
		[offers]: captured({
			390: entry(later, '2026-11-30T13:00:00.000Z'),
			1440: entry(r.taken, '2026-11-30T12:00:00.000Z'),
		}),
	});

	const twoWidths: Variants = { widths: [390, 1440], themes: ['light'], languages: [] };

	assert.deepEqual((await checkOutdated({ variants: twoWidths, appRepo: r.app, list: listOf(), record })).screens, {
		[offers]: { state: 'outdated', reason: 'src/pages/offers.tsx changed.' },
	});
});

test('a capture of a variant the project no longer has does not keep a screen outdated', async (t) => {
	const r = await setup(t);
	const later = await r.publish({ 'src/pages/offers.tsx': 'offers v2' });
	const themes: Variants = { widths: [1440], themes: ['light', 'dark'], languages: [] };
	const record = recordOf({
		[offers]: captured({
			default: entry(r.taken, '2026-11-30T12:00:00.000Z'),
			light: entry(later, '2026-11-30T13:00:00.000Z'),
			dark: entry(later, '2026-11-30T13:00:00.000Z'),
		}),
	});

	assert.deepEqual((await checkOutdated({ variants: themes, appRepo: r.app, list: listOf(), record })).screens, {
		[offers]: fresh,
	});
});

test('a screen with no capture of the current variants is marked from the ones it has', async (t) => {
	const r = await setup(t);

	await r.publish({ 'src/pages/offers.tsx': 'offers v2' });

	const themes: Variants = { widths: [1440], themes: ['light', 'dark'], languages: [] };
	const record = recordOf({ [offers]: captured({ default: entry(r.taken) }) });

	assert.deepEqual((await checkOutdated({ variants: themes, appRepo: r.app, list: listOf(), record })).screens, {
		[offers]: { state: 'outdated', reason: 'src/pages/offers.tsx changed.' },
	});
});

test("no mark without a capture, after couldn't reach, on deleted screens and hidden flows", async (t) => {
	const r = await setup(t);
	const list: FlowList = {
		...listOf(),
		flows: [
			flowOf('offers', ['src/pages/offers.tsx'], [screenOf('new-offer'), screenOf('old', true), screenOf('never')]),
			flowOf('people', ['src/pages/people.tsx'], [screenOf('list'), screenOf('edit')]),
			flowOf('archive', ['src/pages/offers.tsx'], [screenOf('page')], 'ignored'),
			flowOf('gone', ['src/pages/offers.tsx'], [screenOf('page')], 'deleted'),
		],
	};
	const at = { default: entry(r.taken) };
	const record = recordOf({
		[offers]: captured(at),
		[screenStoreKey('offers', 'old')]: captured(at),
		[screenStoreKey('offers', 'never')]: captured({}),
		[people]: captured(at, 'couldnt'),
		[screenStoreKey('people', 'edit')]: captured(at, 'recipe-broke'),
		[screenStoreKey('archive', 'page')]: captured(at),
		[screenStoreKey('gone', 'page')]: captured(at),
	});

	assert.deepEqual((await checkOutdated({ variants, appRepo: r.app, list, record })).screens, { [offers]: fresh });
});

test('a screen fixed after a broken recipe is marked', async (t) => {
	const r = await setup(t);
	const record = recordOf({ [offers]: captured({ default: entry(r.taken) }, 'recipe-fixed') });

	assert.deepEqual((await checkOutdated({ variants, appRepo: r.app, list: listOf(), record })).screens, {
		[offers]: fresh,
	});
});

test('uncommitted changes are left out', async (t) => {
	const r = await setup(t);

	await writeFile(path.join(r.app, 'src/pages/offers.tsx'), 'my own edit');

	assert.deepEqual((await checkOutdated({ variants, appRepo: r.app, list: listOf(), record: both(r.taken) })).screens, {
		[offers]: fresh,
		[people]: fresh,
	});
});

test('one diff per distinct commit', async (t) => {
	const r = await setup(t);
	const second = await r.publish({ 'README.md': 'two' });
	const { calls, runGit } = recording();
	const list: FlowList = {
		...listOf(),
		flows: [flowOf('offers', ['src/pages/offers.tsx'], [screenOf('new-offer'), screenOf('edit')]), listOf().flows[1]!],
	};
	const record = recordOf({
		[offers]: captured({ default: entry(r.taken) }),
		[screenStoreKey('offers', 'edit')]: captured({ default: entry(second) }),
		[people]: captured({ default: entry(r.taken) }),
	});
	const report = await checkOutdated({ variants, appRepo: r.app, list, record, runGit });

	assert.equal(Object.keys(report.screens).length, 3);
	assert.equal(calls.filter((args) => args[0] === 'diff').length, 2, JSON.stringify(calls));
});

test("a commit that isn't a hex SHA never reaches git", async (t) => {
	const r = await setup(t);
	const { calls, runGit } = recording();
	const record = recordOf({
		[offers]: captured({ default: entry('--output=/tmp/x') }),
		[people]: captured({ default: entry('HEAD~1') }),
	});
	const report = await checkOutdated({ variants, appRepo: r.app, list: listOf(), record, runGit });
	const noCommit = { state: 'cant-tell', reason: reasons.noCommit };

	assert.deepEqual(report.screens, { [offers]: noCommit, [people]: noCommit });
	assert.ok(
		calls.every((args) => args.every((arg) => !arg.includes('--output') && !arg.includes('HEAD~1'))),
		JSON.stringify(calls)
	);

	const empty = await checkOutdated({ variants, appRepo: r.app, list: listOf(), record: both(null) });

	assert.deepEqual(empty.screens, { [offers]: noCommit, [people]: noCommit });
	for (const commit of ['ABCDEF0', 'abc123', 'a'.repeat(65), 'abc1234 ', 'g'.repeat(40)]) {
		const report = await checkOutdated({ variants, appRepo: r.app, list: listOf(), record: both(commit) });

		assert.deepEqual(report.screens[offers], noCommit, commit);
	}
});

test('an app repo inside a bigger repo', async (t) => {
	const r = await setup(t, {
		'apps/web/src/pages/offers.tsx': 'offers v1',
		'apps/web/src/pages/people.tsx': 'people v1',
		'apps/web/src/styles.css': 'body {}',
		'README.md': 'one',
	});
	const appRepo = path.join(r.app, 'apps', 'web');

	await r.publish({ 'apps/web/src/pages/offers.tsx': 'offers v2', 'README.md': 'two' });

	assert.deepEqual((await checkOutdated({ variants, appRepo, list: listOf(), record: both(r.taken) })).screens, {
		[offers]: { state: 'outdated', reason: 'src/pages/offers.tsx changed.' },
		[people]: fresh,
	});
});

test('renamed, deleted and folder entries still mark', async (t) => {
	const r = await setup(t);

	await r.git(r.publisher, 'mv', 'src/pages/offers.tsx', 'src/pages/offer.tsx');
	await r.publish({});
	await r.publish({ 'src/pages/people.tsx': null });
	assert.deepEqual((await checkOutdated({ variants, appRepo: r.app, list: listOf(), record: both(r.taken) })).screens, {
		[offers]: { state: 'outdated', reason: 'src/pages/offers.tsx changed.' },
		[people]: { state: 'outdated', reason: 'src/pages/people.tsx changed.' },
	});

	const folders = await setup(t);
	const list = listOf(['src/pages/people.tsx'], ['src/pages/offers/']);

	await folders.publish({ 'src/pages/offers/list.tsx': 'list v2' });
	assert.deepEqual(
		(await checkOutdated({ variants, appRepo: folders.app, list, record: both(folders.taken) })).screens,
		{
			[offers]: { state: 'outdated', reason: 'src/pages/offers/list.tsx changed.' },
			[people]: fresh,
		}
	);

	assert.equal(fileMatches('src/pages/offers-old.tsx', 'src/pages/offers'), false);
	assert.equal(fileMatches('src/pages/offers/list.tsx', 'src/pages/offers'), true);
	assert.equal(fileMatches('src/pages/offers.tsx', 'src/pages/offers.tsx'), true);
});

test('git failures', async (t) => {
	const r = await setup(t);
	const noRepo = { state: 'cant-tell', reason: reasons.noRepo };
	const unread = await checkOutdated({
		variants,
		appRepo: r.app,
		list: listOf(),
		record: both(r.taken),
		compared: async () => ({ commit: null, fetchFailed: false }),
	});

	assert.deepEqual(unread, { commit: null, notice: null, screens: { [offers]: noRepo, [people]: noRepo } });

	const odd = recording();
	const oddCompared = await checkOutdated({
		variants,
		appRepo: r.app,
		list: listOf(),
		record: both(r.taken),
		runGit: odd.runGit,
		compared: async () => ({ commit: '--output=/tmp/x', fetchFailed: false }),
	});

	assert.deepEqual(oddCompared, { commit: null, notice: null, screens: { [offers]: noRepo, [people]: noRepo } });
	assert.deepEqual(odd.calls, []);

	const stale = await checkOutdated({
		variants,
		appRepo: r.app,
		list: listOf(),
		record: both(r.taken),
		compared: async () => ({ commit: r.taken, fetchFailed: true }),
	});

	assert.deepEqual(stale, {
		commit: r.taken,
		notice: fetchFailedNotice,
		screens: { [offers]: fresh, [people]: fresh },
	});

	const failedDiff = recording((args) => args[0] === 'diff');
	const diffFailed = { state: 'cant-tell', reason: reasons.diffFailed };

	assert.deepEqual(
		(
			await checkOutdated({
				variants,
				appRepo: r.app,
				list: listOf(),
				record: both(r.taken),
				runGit: failedDiff.runGit,
			})
		).screens,
		{ [offers]: diffFailed, [people]: diffFailed }
	);

	const none = recording();

	assert.deepEqual(
		await checkOutdated({ variants, appRepo: null, list: listOf(), record: both(r.taken), runGit: none.runGit }),
		{
			commit: null,
			notice: null,
			screens: {},
		}
	);
	assert.deepEqual(none.calls, []);
});
