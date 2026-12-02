import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { defaultCaptureSettings } from '../shared/capture-defaults.ts';
import type { CaptureTheme, CaptureWidth, SaveResult, SharedProject, Stack } from '../shared/types.ts';
import { safeFolderName } from '../shared/folders.ts';
import { createProjectStore, uniqueProjectName } from './projects.ts';

async function setup(detect: (appRepo: string) => Promise<Stack[]> = async () => []) {
	const root = await mkdtemp(path.join(tmpdir(), 'flow-projects-'));
	const dataDir = path.join(root, 'data');
	const picturesDir = path.join(root, 'Pictures');

	await mkdir(dataDir);
	await mkdir(picturesDir);

	return { root, dataDir, picturesDir, store: createProjectStore({ dataDir, picturesDir, detect }) };
}

function saved(result: SaveResult) {
	assert.ok(result.ok, JSON.stringify(!result.ok && result.errors));

	return result.project;
}

test('save creates a project with defaults', async () => {
	const { store, picturesDir } = await setup();
	const project = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));

	assert.match(project.id, /^[0-9a-f-]{36}$/);
	assert.equal(project.screenshotFolder, path.join(picturesDir, 'Flow Photographer', 'Shop'));
	assert.equal(project.session, null);
	assert.equal(project.appRepo, null);
	assert.deepEqual(
		(await store.list()).projects.map((p) => p.id),
		[project.id]
	);
});

test('save reports every invalid field', async () => {
	const { store } = await setup();
	const result = await store.save({
		name: ' ',
		testAddress: 'ftp://x',
		figmaPage: 'https://example.com/design/x',
		appRepo: 'relative/path',
	});

	assert.equal(result.ok, false);
	assert.deepEqual(Object.keys(!result.ok ? result.errors : {}).sort(), [
		'appRepo',
		'figmaPage',
		'name',
		'testAddress',
	]);
});

test('folder fields must be existing absolute folders', async () => {
	const { store, root } = await setup();
	const missing = await store.save({ name: 'A', testAddress: 'https://example.com', e2eRepo: path.join(root, 'nope') });
	const good = await store.save({
		name: 'B',
		testAddress: 'https://example.com',
		e2eRepo: root,
		figmaPage: 'https://www.figma.com/design/abc/File?node-id=1-2',
	});

	assert.ok(!missing.ok && missing.errors.e2eRepo);
	assert.equal(saved(good).e2eRepo, root);
});

test('names are unique ignoring case', async () => {
	const { store } = await setup();
	const shop = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));
	const second = await store.save({ name: 'shop', testAddress: 'https://example.com' });

	assert.ok(!second.ok && second.errors.name);
	saved(await store.save({ id: shop.id, name: 'Shop', testAddress: 'https://example.com' }));
});

test('editing an unknown id is refused', async () => {
	const { store } = await setup();
	const result = await store.save({
		id: '00000000-0000-4000-8000-000000000000',
		name: 'X',
		testAddress: 'https://example.com',
	});

	assert.ok(!result.ok && result.errors.id);
});

test('renaming keeps the screenshot folder', async () => {
	const { store } = await setup();
	const shop = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));
	const renamed = saved(await store.save({ id: shop.id, name: 'Store', testAddress: 'https://example.com' }));

	assert.equal(renamed.screenshotFolder, shop.screenshotFolder);
	assert.equal(renamed.createdAt, shop.createdAt);
});

test('safeFolderName', () => {
	assert.equal(safeFolderName('A/B'), 'A-B');
	assert.equal(safeFolderName('..'), 'Project');
	assert.equal(safeFolderName('Client: v2'), 'Client- v2');
	assert.equal(safeFolderName('x'.repeat(100)).length, 80);
});

test('default folders stay inside Pictures/Flow Photographer', async () => {
	const { store, picturesDir } = await setup();
	const base = path.join(picturesDir, 'Flow Photographer') + path.sep;

	for (const name of ['A/B', '..', '../../etc', 'Client: v2', 'y'.repeat(80)]) {
		const project = saved(await store.save({ name, testAddress: 'https://example.com' }));

		assert.ok(project.screenshotFolder.startsWith(base), `${name} → ${project.screenshotFolder}`);
	}
});

test('a damaged projects.json is backed up', async () => {
	const { store, dataDir } = await setup();

	await writeFile(path.join(dataDir, 'projects.json'), '{not json');

	const { projects, notice } = await store.list();
	const backups = (await readdir(dataDir)).filter((name) => name.startsWith('projects.damaged-'));

	assert.deepEqual(projects, []);
	assert.ok(notice);
	assert.equal(backups.length, 1);
	assert.equal(await readFile(path.join(dataDir, String(backups[0])), 'utf8'), '{not json');
});

test('session files are private and cleared on host change', async () => {
	const { store } = await setup();
	const shop = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));
	const withSession = await store.writeSession(shop.id, { cookies: [], origins: [] }, 'https://example.com');
	const file = store.sessionPath(shop.id);

	assert.equal(withSession.session?.origin, 'https://example.com');
	assert.equal((await stat(file)).mode & 0o777, 0o600);
	assert.equal((await stat(path.dirname(file))).mode & 0o777, 0o700);

	const sameHost = saved(await store.save({ id: shop.id, name: 'Shop', testAddress: 'https://www.example.com/other' }));

	assert.ok(sameHost.session);

	const otherHost = saved(await store.save({ id: shop.id, name: 'Shop', testAddress: 'https://example.org' }));

	assert.equal(otherHost.session, null);
	await assert.rejects(stat(file));
});

test('clearSession deletes the file', async () => {
	const { store } = await setup();
	const shop = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));

	await store.writeSession(shop.id, { cookies: [], origins: [] }, 'https://example.com');

	const cleared = await store.clearSession(shop.id);

	assert.equal(cleared.session, null);
	await assert.rejects(stat(store.sessionPath(shop.id)));
	await store.clearSession(shop.id);
});

test('while a run uses the session, Log out and an address change are refused and the session stays', async () => {
	const root = await mkdtemp(path.join(tmpdir(), 'flow-projects-'));
	const dataDir = path.join(root, 'data');
	let running: string | null = null;
	const store = createProjectStore({
		dataDir,
		picturesDir: path.join(root, 'Pictures'),
		detect: async () => [],
		sessionInUse: (id) => id === running,
	});

	await mkdir(dataDir);

	const shop = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));

	await store.writeSession(shop.id, { cookies: [], origins: [] }, 'https://example.com');
	running = shop.id;

	await assert.rejects(store.logout(shop.id), {
		message: 'Screenshots are being taken with this login. Wait for them or cancel them, then log out.',
	});
	assert.deepEqual(await store.save({ id: shop.id, name: 'Shop', testAddress: 'https://example.org' }), {
		ok: false,
		errors: {
			testAddress: 'Screenshots are being taken at this address. Wait for them or cancel them, then change it.',
		},
	});
	// Other changes still save, and the session file is still there.
	assert.equal(
		saved(await store.save({ id: shop.id, name: 'Shop 2', testAddress: 'https://example.com' })).name,
		'Shop 2'
	);
	await stat(store.sessionPath(shop.id));

	running = null;
	assert.equal((await store.logout(shop.id)).session, null);
});

test('remove deletes the project and its session file', async () => {
	const { store } = await setup();
	const shop = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));

	await store.writeSession(shop.id, { cookies: [], origins: [] }, 'https://example.com');
	await store.remove(shop.id);

	assert.deepEqual((await store.list()).projects, []);
	await assert.rejects(stat(store.sessionPath(shop.id)));
});

test('sessionPath rejects anything but a UUID', async () => {
	const { store } = await setup();

	assert.throws(() => store.sessionPath('../x'));
});

test('two quick saves both land', async () => {
	const { store } = await setup();

	await Promise.all([
		store.save({ name: 'One', testAddress: 'https://example.com' }),
		store.save({ name: 'Two', testAddress: 'https://example.com' }),
	]);

	assert.equal((await store.list()).projects.length, 2);
});

test('editing with the form payload keeps a default folder that does not exist yet', async () => {
	const { store } = await setup();
	const shop = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));
	// The form sends every field back, including the stored default folder.
	const edited = await store.save({
		id: shop.id,
		name: 'Shop 2',
		testAddress: 'https://example.com',
		appRepo: null,
		e2eRepo: null,
		figmaPage: null,
		screenshotFolder: shop.screenshotFolder,
	});

	assert.equal(saved(edited).screenshotFolder, shop.screenshotFolder);
});

test('addresses with a username or password are refused', async () => {
	const { store } = await setup();
	const result = await store.save({ name: 'X', testAddress: 'https://user:secret@example.org/' });

	assert.ok(!result.ok && result.errors.testAddress);
});

test('refreshSession writes only while the checked session is still current', async () => {
	const { store } = await setup();
	const shop = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));
	const withSession = await store.writeSession(shop.id, { cookies: [], origins: [] }, 'https://example.com');
	const checked = withSession.session;

	assert.ok(checked);
	assert.ok(await store.refreshSession(shop.id, { cookies: [], origins: [] }, checked));

	// Logged out while a check was running: the check must not bring the session back.
	const current = (await store.get(shop.id))?.session;

	assert.ok(current);
	await store.clearSession(shop.id);
	assert.equal(await store.refreshSession(shop.id, { cookies: [], origins: [] }, current), null);
	assert.equal((await store.get(shop.id))?.session, null);
	await assert.rejects(stat(store.sessionPath(shop.id)));

	// Deleted while a check was running: no session file is left behind.
	const again = await store.writeSession(shop.id, { cookies: [], origins: [] }, 'https://example.com');

	await store.remove(shop.id);
	assert.equal(await store.refreshSession(shop.id, { cookies: [], origins: [] }, again.session ?? current), null);
	await assert.rejects(stat(store.sessionPath(shop.id)));
});

test('two reads of a damaged file at once both succeed', async () => {
	const { store, dataDir } = await setup();

	await writeFile(path.join(dataDir, 'projects.json'), '{not json');

	const results = await Promise.all([store.list(), store.list()]);
	const backups = (await readdir(dataDir)).filter((name) => name.startsWith('projects.damaged-'));

	assert.deepEqual(
		results.map((result) => result.projects),
		[[], []]
	);
	assert.equal(backups.length, 1);
});

test('damage first seen by a save is still reported', async () => {
	const { store, dataDir } = await setup();

	await writeFile(path.join(dataDir, 'projects.json'), '{not json');
	saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));

	const { projects, notice } = await store.list();

	assert.equal(projects.length, 1);
	assert.match(String(notice), /projects\.damaged-/);
	assert.equal((await store.list()).notice, null, 'the notice shows once');
});

test('an unreadable project list is never overwritten', async () => {
	const { store, dataDir } = await setup();
	const file = path.join(dataDir, 'projects.json');

	// A folder in place of the file: reading fails with something other than "missing".
	await mkdir(file);

	const { projects, notice } = await store.list();

	assert.deepEqual(projects, []);
	assert.match(String(notice), /couldn't read/i);
	await assert.rejects(store.save({ name: 'Shop', testAddress: 'https://example.com' }), /couldn't read/i);
	assert.ok((await stat(file)).isDirectory());
});

test('entries that are not projects are left out and the file is backed up', async () => {
	const { store, dataDir } = await setup();
	const good = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));
	const text = JSON.stringify([null, good, { name: 1 }, 'x']);

	await writeFile(path.join(dataDir, 'projects.json'), text);

	const { projects, notice } = await store.list();
	const backups = (await readdir(dataDir)).filter((name) => name.startsWith('projects.damaged-'));

	assert.deepEqual(
		projects.map((p) => p.id),
		[good.id]
	);
	assert.match(String(notice), /3 entries/);
	assert.equal(backups.length, 1);
	assert.equal(await readFile(path.join(dataDir, String(backups[0])), 'utf8'), text);
	assert.equal(await store.get('00000000-0000-4000-8000-000000000000'), null);
});

test('writeSession never leaves a session file for a project that is gone', async () => {
	const { store } = await setup();
	const shop = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));

	await store.remove(shop.id);
	await assert.rejects(
		store.writeSession(shop.id, { cookies: [], origins: [] }, 'https://example.com'),
		/No such project/
	);
	await assert.rejects(stat(store.sessionPath(shop.id)));
});

test('writeSession refuses a login that was started for another address', async () => {
	const { store } = await setup();
	const shop = saved(await store.save({ name: 'Shop', testAddress: 'https://old.example.com' }));

	saved(await store.save({ id: shop.id, name: 'Shop', testAddress: 'https://new.example.com' }));
	await assert.rejects(
		store.writeSession(shop.id, { cookies: [], origins: [] }, 'https://old.example.com', 'https://old.example.com'),
		/address changed/
	);
	await assert.rejects(stat(store.sessionPath(shop.id)));
	assert.equal((await store.get(shop.id))?.session, null);

	// The same host still saves, whatever the path.
	const kept = await store.writeSession(
		shop.id,
		{ cookies: [], origins: [] },
		'https://new.example.com',
		'https://new.example.com/app'
	);

	assert.equal(kept.session?.origin, 'https://new.example.com');
});

test('clearSession leaves a session that replaced the one it was asked to clear', async () => {
	const { store } = await setup();
	const shop = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));
	const old = (await store.writeSession(shop.id, { cookies: [], origins: [] }, 'https://example.com')).session;

	assert.ok(old);
	await new Promise((resolve) => setTimeout(resolve, 5));

	const replaced = (await store.writeSession(shop.id, { cookies: [], origins: [] }, 'https://example.com')).session;
	const result = await store.clearSession(shop.id, old);

	assert.deepEqual(result.session, replaced);
	assert.ok((await stat(store.sessionPath(shop.id))).isFile());
	assert.equal((await store.clearSession(shop.id, replaced ?? undefined)).session, null);
});

test('a damaged project list that cannot be backed up is reported and never overwritten', async (t) => {
	const { store, dataDir } = await setup();
	const file = path.join(dataDir, 'projects.json');

	await writeFile(file, '{not json');
	// A read-only folder: the file can be read, but not moved aside.
	await chmod(dataDir, 0o500);
	t.after(() => chmod(dataDir, 0o700));

	const { projects, notice } = await store.list();

	assert.deepEqual(projects, []);
	assert.match(String(notice), /couldn't be backed up/i);
	await assert.rejects(store.save({ name: 'Shop', testAddress: 'https://example.com' }), /couldn't be backed up/i);
	assert.equal(await readFile(file, 'utf8'), '{not json');
});

test('saving a project with an app repo detects its stack, and again only when the repo changes', async () => {
	const calls: string[] = [];
	const { root, store } = await setup(async (repo) => (calls.push(repo), repo.endsWith('one') ? ['next'] : ['vue']));
	const one = path.join(root, 'one');
	const two = path.join(root, 'two');

	await mkdir(one);
	await mkdir(two);

	const first = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com', appRepo: one }));

	assert.deepEqual(first.stacks, ['next']);
	assert.deepEqual(
		saved(await store.save({ id: first.id, name: 'Shop 2', testAddress: 'https://example.com', appRepo: one })).stacks,
		['next']
	);
	assert.deepEqual(calls, [one]);
	assert.deepEqual(
		saved(await store.save({ id: first.id, name: 'Shop 2', testAddress: 'https://example.com', appRepo: two })).stacks,
		['vue']
	);
	assert.deepEqual(
		saved(await store.save({ id: first.id, name: 'Shop 2', testAddress: 'https://example.com', appRepo: null })).stacks,
		null
	);
	assert.deepEqual(calls, [one, two]);
});

test('a project saved without an app repo has no stacks yet', async () => {
	const calls: string[] = [];
	const { store } = await setup(async (repo) => (calls.push(repo), ['vue']));
	const project = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));

	assert.equal(project.stacks, null);
	assert.deepEqual(calls, []);
});

test('projects saved before stacks existed read as not checked', async () => {
	const { store, dataDir } = await setup();
	const base = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));
	const { stacks: _stacks, ...old } = base;
	const entry = (id: string, name: string, extra: object) => ({ ...old, id, name, ...extra });

	await writeFile(
		path.join(dataDir, 'projects.json'),
		JSON.stringify([
			old,
			entry('00000000-0000-4000-8000-000000000001', 'Mixed', { stacks: ['vue', 'cobol', 7] }),
			entry('00000000-0000-4000-8000-000000000002', 'Text', { stacks: 'vue' }),
		])
	);

	const { projects, notice } = await store.list();

	assert.deepEqual(
		projects.map((p) => p.stacks),
		[null, ['vue'], null]
	);
	assert.equal(notice, null);
	assert.equal((await readdir(dataDir)).filter((name) => name.startsWith('projects.damaged-')).length, 0);
});

test('setStacks changes only the stacks', async () => {
	const { store } = await setup();
	const shop = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));
	const before = await store.writeSession(shop.id, { cookies: [], origins: [] }, 'https://example.com');
	const after = await store.setStacks(shop.id, ['angular']);

	assert.deepEqual(after, { ...before, stacks: ['angular'] });
	assert.ok(after.session);
	assert.deepEqual((await store.get(shop.id))?.stacks, ['angular']);
	await assert.rejects(store.setStacks('00000000-0000-4000-8000-000000000000', ['vue']), /No such project/);
});

test('a detection that throws still saves the project', async () => {
	const { root, store } = await setup(async () => {
		throw new Error('boom');
	});
	const repo = path.join(root, 'app');

	await mkdir(repo);

	assert.deepEqual(
		saved(await store.save({ name: 'Shop', testAddress: 'https://example.com', appRepo: repo })).stacks,
		[]
	);
});

const defaults = defaultCaptureSettings();

test('a new project gets the default capture settings', async () => {
	const { store } = await setup();
	const project = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));

	assert.deepEqual(
		{
			variants: project.variants,
			masking: project.masking,
			allowFormSubmit: project.allowFormSubmit,
			allowedWritePaths: project.allowedWritePaths,
		},
		defaults
	);
});

test('projects saved before capture settings read with defaults', async () => {
	const { store, dataDir } = await setup();
	const base = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));
	const { variants: _v, masking: _m, allowFormSubmit: _a, allowedWritePaths: _w, ...old } = base;

	await writeFile(path.join(dataDir, 'projects.json'), JSON.stringify([old]));

	const { projects, notice } = await store.list();

	assert.deepEqual(projects, [{ ...old, ...defaults }]);
	assert.equal(notice, null);
	assert.equal((await readdir(dataDir)).filter((name) => name.startsWith('projects.damaged-')).length, 0);
});

test('stored capture settings that are not valid read cleaned up', async () => {
	const { store, dataDir } = await setup();
	const base = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));

	await writeFile(
		path.join(dataDir, 'projects.json'),
		JSON.stringify([{ ...base, variants: { widths: [7], themes: 'dark', languages: [1] }, allowFormSubmit: 'yes' }])
	);

	const [project] = (await store.list()).projects;

	assert.deepEqual(project?.variants, defaults.variants);
	assert.equal(project?.allowFormSubmit, false);
});

test('save keeps settings it is sent and the stored ones it is not', async () => {
	const { store, dataDir } = await setup();
	const variants = {
		widths: [1440, 390] as CaptureWidth[],
		themes: ['light', 'dark'] as CaptureTheme[],
		languages: ['hr'],
	};
	const masking = { detectors: { ...defaults.masking.detectors, card: false }, selectors: ['.avatar'] };
	const first = saved(
		await store.save({
			name: 'Shop',
			testAddress: 'https://example.com',
			variants,
			masking,
			allowFormSubmit: true,
			allowedWritePaths: ['/api/search'],
		})
	);

	assert.deepEqual(first.variants, variants);
	assert.deepEqual(first.masking, masking);
	assert.equal(first.allowFormSubmit, true);
	assert.deepEqual(first.allowedWritePaths, ['/api/search']);

	const second = saved(await store.save({ id: first.id, name: 'Shop 2', testAddress: 'https://example.com' }));

	assert.deepEqual(second.variants, variants);
	assert.deepEqual(second.masking, masking);
	assert.equal(second.allowFormSubmit, true);
	assert.deepEqual(second.allowedWritePaths, ['/api/search']);

	const third = saved(
		await store.save({ id: first.id, name: 'Shop 2', testAddress: 'https://example.com', allowFormSubmit: false })
	);

	assert.equal(third.allowFormSubmit, false);
	assert.deepEqual(third.variants, variants);
	assert.deepEqual(await store.get(first.id), third);

	const before = await readFile(path.join(dataDir, 'projects.json'), 'utf8');
	const bad = await store.save({
		id: first.id,
		name: 'Shop 3',
		testAddress: 'https://example.com',
		variants: { ...variants, widths: [] },
		allowedWritePaths: ['nope'],
	});

	assert.ok(!bad.ok);
	assert.equal(bad.errors['variants.widths'], 'Pick at least one width.');
	assert.equal(bad.errors.allowedWritePaths, 'Start each path with /, e.g. /api/search.');
	assert.equal(await readFile(path.join(dataDir, 'projects.json'), 'utf8'), before);
});

test('setAllowFormSubmit changes only that field', async () => {
	const { store } = await setup();
	const shop = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));
	const before = await store.writeSession(shop.id, { cookies: [], origins: [] }, 'https://example.com');
	const after = await store.setAllowFormSubmit(shop.id, true);

	assert.deepEqual(after, { ...before, allowFormSubmit: true });
	assert.ok(after.session);
	assert.deepEqual(await store.get(shop.id), after);
	assert.deepEqual(await store.setAllowFormSubmit(shop.id, false), before);
	await assert.rejects(store.setAllowFormSubmit('00000000-0000-4000-8000-000000000000', true), /No such project/);
});

test('uniqueProjectName adds a number to a taken name, ignoring case', () => {
	assert.equal(uniqueProjectName('Shop', ['Other']), 'Shop');
	assert.equal(uniqueProjectName('Shop', ['shop']), 'Shop (2)');
	assert.equal(uniqueProjectName('Shop', ['Shop', 'Shop (2)']), 'Shop (3)');
	assert.equal(uniqueProjectName('Shop', ['Other'], ' (copy)'), 'Shop (copy)');
	assert.equal(uniqueProjectName('Shop', ['Shop', 'Shop (copy)'], ' (copy)'), 'Shop (copy) (2)');
	assert.equal(uniqueProjectName('x'.repeat(80), ['x'.repeat(80)]), `${'x'.repeat(76)} (2)`);
	assert.equal(uniqueProjectName('x'.repeat(80), [], ' (copy)'), `${'x'.repeat(73)} (copy)`);
});

function sharedProject(overrides: Partial<SharedProject> = {}): SharedProject {
	return {
		id: '0b9d3c55-6c2f-4a7e-9d1b-2f4e8a6c1d30',
		name: 'Shop',
		testAddress: 'https://shop.example.com',
		figmaPage: null,
		stacks: ['react'],
		variants: { widths: [1440, 390], themes: ['light'], languages: [] },
		masking: defaultCaptureSettings().masking,
		allowedWritePaths: ['/api/search'],
		...overrides,
	};
}

test('importProject keeps the shared id and settings, with no folders and no login', async () => {
	const { store, picturesDir } = await setup();
	const project = await store.importProject(sharedProject());

	assert.equal(project.id, '0b9d3c55-6c2f-4a7e-9d1b-2f4e8a6c1d30');
	assert.deepEqual(project.stacks, ['react']);
	assert.deepEqual(project.variants, { widths: [1440, 390], themes: ['light'], languages: [] });
	assert.deepEqual(project.allowedWritePaths, ['/api/search']);
	assert.equal(project.appRepo, null);
	assert.equal(project.e2eRepo, null);
	assert.equal(project.screenshotFolder, path.join(picturesDir, 'Flow Photographer', 'Shop'));
	assert.equal(project.session, null);
	assert.equal(project.allowFormSubmit, false);
	assert.deepEqual((await store.list()).projects, [project]);
});

test('importProject refuses an id this Mac already has', async () => {
	const { store } = await setup();

	await store.importProject(sharedProject());
	await assert.rejects(store.importProject(sharedProject({ name: 'Other' })), /You already have this project/);
	assert.equal((await store.list()).projects.length, 1);
});

test('importProject checks the fields, not the folders, and writes nothing on a broken one', async () => {
	const { store } = await setup();

	await assert.rejects(store.importProject(sharedProject({ testAddress: 'ftp://x' })), /starting with http/);
	await assert.rejects(
		store.importProject(sharedProject({ variants: { widths: [], themes: ['light'], languages: [] } })),
		/at least one width/
	);
	assert.deepEqual((await store.list()).projects, []);
});

test('importProject gives a taken name a number, and a copy its suffix', async () => {
	const { store } = await setup();

	saved(await store.save({ name: 'Shop', testAddress: 'https://example.com' }));

	const imported = await store.importProject(sharedProject());
	const copy = await store.importProject(sharedProject({ id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f' }), {
		suffix: ' (copy)',
	});

	assert.equal(imported.name, 'Shop (2)');
	assert.equal(copy.name, 'Shop (copy)');
});

/** A saved project with an app repo, a login and forms allowed: what Update mine must leave alone. */
async function withLogin(store: Awaited<ReturnType<typeof setup>>['store'], root: string) {
	const appRepo = path.join(root, 'app');

	await mkdir(appRepo);

	const project = saved(
		await store.save({ name: 'Shop', testAddress: 'https://shop.example.com', appRepo, allowFormSubmit: true })
	);

	await store.writeSession(project.id, { cookies: [], origins: [] }, 'https://shop.example.com');

	return (await store.get(project.id))!;
}

test('applyShared changes only what it is sent', async () => {
	const { store, root } = await setup();
	const project = await withLogin(store, root);
	const figmaPage = 'https://www.figma.com/design/AbCdEfGhIjKlMnOpQrStUv/Shop';
	const result = await store.applyShared(project.id, { figmaPage });

	assert.deepEqual(result, { project: { ...project, figmaPage }, loggedOut: false });
	assert.deepEqual(await store.get(project.id), { ...project, figmaPage });
	await stat(store.sessionPath(project.id));
});

test('their address on another host logs out', async () => {
	const { store, root } = await setup();
	const project = await withLogin(store, root);
	const result = await store.applyShared(project.id, { testAddress: 'https://other.example.com' });

	assert.equal(result.loggedOut, true);
	assert.equal(result.project.session, null);
	assert.equal(result.project.testAddress, 'https://other.example.com');
	await assert.rejects(stat(store.sessionPath(project.id)));
});

test('their address on the same host keeps the login', async () => {
	const { store, root } = await setup();
	const project = await withLogin(store, root);
	const result = await store.applyShared(project.id, { testAddress: 'https://shop.example.com/app' });

	assert.equal(result.loggedOut, false);
	assert.deepEqual(result.project.session, project.session);
	await stat(store.sessionPath(project.id));
});

test('applyShared gives a taken name a number, checks the fields and knows only existing projects', async () => {
	const { store, root } = await setup();
	const project = await withLogin(store, root);

	saved(await store.save({ name: 'Other', testAddress: 'https://example.com' }));

	assert.equal((await store.applyShared(project.id, { name: 'Other' })).project.name, 'Other (2)');
	await assert.rejects(store.applyShared(project.id, { testAddress: 'ftp://x' }), /starting with http/);
	await assert.rejects(store.applyShared('1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f', { name: 'X' }), /No such project/);
});
