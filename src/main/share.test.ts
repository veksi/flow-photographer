import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { screenStoreKey } from '../shared/screen-key.ts';
import type { ShareBundle } from '../shared/types.ts';
import { defaultChoices } from '../shared/share-choices.ts';
import { createDesignStore } from './design-store.ts';
import { createFlowStore } from './flows.ts';
import { createProjectStore } from './projects.ts';
import { createRecipeStore } from './recipes.ts';
import { gunzipSync } from 'node:zlib';
import { clipboardShare, copyResult, createShareManager } from './share.ts';
import { codePrefix } from './share-format.ts';
import { testPng } from './testing/png.ts';
import { buildBundle } from './share-bundle.ts';
import { encodeShareCode } from './share-format.ts';
import { flow, now, sampleBook, sampleDesign, sampleLink, sampleList, sampleProject, screen } from './testing/share.ts';

/** Real stores on a temp folder, and the manager over them. */
async function setup(t: TestContext, options: { newId?: () => string; busy?: (id: string) => string | null } = {}) {
	const root = await mkdtemp(path.join(tmpdir(), 'share-test-'));

	t.after(() => rm(root, { recursive: true, force: true }));

	const dataDir = path.join(root, 'data');
	const picturesDir = path.join(root, 'Pictures');

	await mkdir(dataDir);
	await mkdir(picturesDir);

	const projects = createProjectStore({ dataDir, picturesDir, detect: async () => ['react'] });
	const flows = createFlowStore({ dataDir });
	const recipes = createRecipeStore({ dataDir });
	const design = createDesignStore({ dataDir });
	const share = createShareManager({
		projects,
		flows,
		recipes,
		design,
		busy: () => null,
		now: () => '2026-11-30T12:00:00.000Z',
		...options,
	});

	return { root, dataDir, projects, flows, recipes, design, share };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/**
 * A project with everything a share must carry and everything it must not: three folders, a login
 * whose cookie is `private-cookie-value`, flows with a held-back conflict, recipes that type test
 * data, a design link and a stored design review.
 */
async function seed({ root, dataDir, projects, recipes, design }: Setup) {
	const folders: Record<string, string> = Object.fromEntries(
		await Promise.all(
			['appRepo', 'e2eRepo', 'screenshotFolder'].map(async (field) => {
				const folder = path.join(root, `private-${field}`);

				await mkdir(folder);

				return [field, folder] as const;
			})
		)
	);
	const saved = await projects.save({
		name: 'Shop',
		testAddress: 'https://shop.example.com',
		figmaPage: 'https://www.figma.com/design/AbCdEfGhIjKlMnOpQrStUv/Shop',
		allowFormSubmit: true,
		allowedWritePaths: ['/api/search'],
		...folders,
	});

	assert.ok(saved.ok);

	const id = saved.project.id;
	const cookie = { name: 'sid', value: 'private-cookie-value', domain: 'shop.example.com', path: '/' };

	await projects.writeSession(id, { cookies: [cookie], origins: [] } as never, 'https://shop.example.com');

	const flowsFile = path.join(dataDir, 'flows', `${id}.json`);

	await mkdir(path.dirname(flowsFile), { recursive: true });
	await writeFile(flowsFile, `${JSON.stringify(sampleList(), null, '\t')}\n`);
	await recipes.replace(id, sampleBook().screens);

	const summary = { flowId: 'offers', screenId: 'summary' };
	const png = testPng(2, 3);

	await design.link(id, summary, sampleLink);
	await design.saveReview(
		id,
		summary,
		{
			result: { summary: 'private-review-summary', differences: [], frame: null },
			sha256: createHash('sha256').update(png).digest('hex'),
			variant: '1440',
			fileKey: sampleLink.fileKey,
			nodeId: sampleLink.nodeId,
			at: '2026-11-30T10:00:00.000Z',
		},
		png
	);

	return { id, project: (await projects.get(id))!, folders };
}

/** Deletes the project and its three store files, as a teammate's Mac without it would be. */
async function forget({ projects, flows, recipes, design }: Setup, id: string) {
	await projects.remove(id);
	await flows.remove(id);
	await recipes.remove(id);
	await design.remove(id);
}

test('round trip: export then import gives the same setup', async (t) => {
	for (const form of ['code', 'file'] as const) {
		const stores = await setup(t);
		const { id, project } = await seed(stores);
		const list = await stores.flows.get(id);
		const book = await stores.recipes.get(id);
		const links = (await stores.design.get(id)).links;
		const text = form === 'code' ? await stores.share.code(id) : (await stores.share.file(id)).text;

		await forget(stores, id);

		const result = await stores.share.importShare(text, 'new');

		assert.ok(result.ok, form);

		const imported = result.project;

		for (const field of [
			'id',
			'name',
			'testAddress',
			'figmaPage',
			'stacks',
			'variants',
			'masking',
			'allowedWritePaths',
		] as const) {
			assert.deepEqual(imported[field], project[field], `${form}: ${field}`);
		}
		assert.equal(imported.allowFormSubmit, false);
		assert.deepEqual(await stores.flows.get(id), { ...list, conflicts: [], scannedAt: null }, form);
		assert.deepEqual(await stores.recipes.get(id), book, form);
		assert.deepEqual((await stores.design.get(id)).links, links, form);
	}
});

test('nothing private leaves the Mac', async (t) => {
	const stores = await setup(t);
	const { id, folders } = await seed(stores);
	const code = await stores.share.code(id);
	const texts = [
		code,
		gunzipSync(Buffer.from(code.slice(codePrefix.length), 'base64url')).toString('utf8'),
		(await stores.share.file(id)).text,
	];

	for (const text of texts) {
		for (const secret of [
			// The session's origin is the test address, which travels; its cookie must not.
			'private-cookie-value',
			...Object.values(folders),
			stores.projects.sessionPath(id),
			stores.dataDir,
			'private-conflict-reason',
			'private-review-summary',
			'allowFormSubmit',
		]) {
			assert.ok(!text.includes(secret), secret);
		}
	}
});

test('the file is named after the project', async (t) => {
	const stores = await setup(t);
	const saved = await stores.projects.save({ name: 'Shop / Web', testAddress: 'https://shop.example.com' });

	assert.ok(saved.ok);
	assert.equal((await stores.share.file(saved.project.id)).fileName, 'Shop - Web.flowphoto.json');
});

test('a long code is still copied, with a note; the clipboard gives back only a share', async () => {
	assert.deepEqual(copyResult('x'.repeat(35_000)), { length: 35_000, long: false });
	assert.deepEqual(copyResult('x'.repeat(35_001)), { length: 35_001, long: true });
	assert.deepEqual(clipboardShare('hunter2'), {
		ok: false,
		error: 'The clipboard holds no Flow Photographer share.',
	});
	assert.deepEqual(clipboardShare('flowphoto:1:abc'), { ok: true, text: 'flowphoto:1:abc' });
});

/** Every file under the data folder (not the folders the stores make), to show that something wrote nothing. */
async function filesIn(dataDir: string): Promise<string[]> {
	const entries = await readdir(dataDir, { recursive: true, withFileTypes: true });

	return entries
		.filter((entry) => entry.isFile())
		.map((entry) => path.join(entry.parentPath, entry.name))
		.sort();
}

/** A share of the sample project with two active flows (5 live screens, 1 deleted), one ignored (3 screens). */
function previewCode(): string {
	const list = sampleList({
		flows: [
			flow('offers', 'Create an offer', '/offers', {
				screens: [screen('list', 'Offer list'), screen('summary', 'Summary'), screen('old', 'Old', { deleted: true })],
			}),
			flow('settings', 'Settings', '/settings', {
				screens: [screen('profile', 'Profile'), screen('team', 'Team'), screen('billing', 'Billing')],
			}),
			flow('archive', 'Archive', '/archive', {
				state: 'ignored',
				hiddenAt: '2026-11-29T09:00:00.000Z',
				screens: [screen('a', 'A'), screen('b', 'B'), screen('c', 'C')],
			}),
		],
	});

	return encodeShareCode(
		buildBundle({ project: sampleProject(), list, book: sampleBook(), design: sampleDesign(), now })
	);
}

test('preview counts what is in a share and says whether this Mac has it, writing nothing', async (t) => {
	const stores = await setup(t);
	const code = previewCode();
	const before = await filesIn(stores.dataDir);
	const preview = await stores.share.preview(code);

	assert.deepEqual(preview, {
		ok: true,
		preview: {
			projectId: sampleProject().id,
			name: 'Shop',
			host: 'shop.example.com',
			flows: 2,
			hiddenFlows: 1,
			screens: 5,
			hiddenScreens: 4,
			recipes: 2,
			designLinks: 1,
			existing: null,
		},
	});
	assert.deepEqual(await filesIn(stores.dataDir), before);

	await stores.share.importShare(code, 'new');

	const again = await stores.share.preview(code);

	assert.equal(again.ok && again.preview.existing, 'Shop');
});

test('refusals come back as one sentence, and nothing is written', async (t) => {
	const stores = await setup(t);
	const before = await filesIn(stores.dataDir);
	const brokenRecipe = encodeShareCode({
		...buildBundle({ project: sampleProject(), list: sampleList(), book: sampleBook(), design: sampleDesign(), now }),
		recipes: { [screenStoreKey('offers', 'summary')]: { recipe: { steps: 'x' } as never, byVariant: {} } },
	});

	for (const [text, error] of [
		['flowphoto:2:abc', 'This was shared from a newer Flow Photographer. Update the app, then import it again.'],
		['hello', "This isn't a Flow Photographer share."],
		[brokenRecipe, 'This share has a broken recipe for "Summary".'],
	]) {
		assert.deepEqual(await stores.share.preview(text), { ok: false, error });
		assert.deepEqual(await stores.share.importShare(text, 'new'), { ok: false, error });
	}
	assert.deepEqual(await filesIn(stores.dataDir), before);
});

test('importing a project this Mac has as new is refused, and mine stays as it is', async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const code = await stores.share.code(id);

	// Their copy has no flows: importing it as new must not touch mine.
	await stores.flows.importList(id, { flows: [], sharedFiles: [], dismissed: [], resolved: [] });

	const mine = await stores.flows.get(id);
	const theirs = encodeShareCode({
		...buildBundle({
			project: (await stores.projects.get(id))!,
			list: sampleList(),
			book: sampleBook(),
			design: sampleDesign(),
			now,
		}),
	});

	assert.deepEqual(await stores.share.importShare(theirs, 'new'), {
		ok: false,
		error: 'You already have this project. Choose Update mine or Add as copy.',
	});
	assert.deepEqual(await stores.flows.get(id), mine);
	assert.ok(code);
});

test('Add as copy gets a new id and name, and leaves the original alone', async (t) => {
	const ids = ['1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f', '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a'];
	const stores = await setup(t, { newId: () => ids.shift()! });
	const { id, project } = await seed(stores);
	const code = await stores.share.code(id);
	const original = {
		project: await stores.projects.get(id),
		list: await stores.flows.get(id),
		book: await stores.recipes.get(id),
		design: await stores.design.get(id),
	};
	const first = await stores.share.importShare(code, 'copy');
	const second = await stores.share.importShare(code, 'copy');

	assert.ok(first.ok && second.ok);
	assert.equal(first.project.id, '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f');
	assert.equal(first.project.name, 'Shop (copy)');
	assert.equal(second.project.name, 'Shop (copy) (2)');
	assert.deepEqual((await stores.flows.get(first.project.id)).flows, original.list.flows);
	assert.deepEqual(await stores.recipes.get(first.project.id), original.book);
	assert.deepEqual((await stores.design.get(first.project.id)).links, original.design.links);
	assert.deepEqual(await stores.projects.get(id), original.project);
	assert.deepEqual(await stores.flows.get(id), original.list);
	assert.equal(project.name, 'Shop');
});

test('a failed project write removes what the import wrote', async (t) => {
	const stores = await setup(t);
	const code = encodeShareCode(
		buildBundle({ project: sampleProject(), list: sampleList(), book: sampleBook(), design: sampleDesign(), now })
	);
	const failing = createShareManager({
		...stores,
		projects: {
			...stores.projects,
			importProject: async () => {
				throw new Error('Disk full.');
			},
		},
		busy: () => null,
	});
	const before = await filesIn(stores.dataDir);

	assert.deepEqual(await failing.importShare(code, 'new'), {
		ok: false,
		error: "Couldn't import the project: Disk full.",
	});
	assert.deepEqual(await filesIn(stores.dataDir), before);
});

const rootSkip = process.getuid?.() === 0 && 'chmod 000 does not block root';

test('an import whose flow file is unreadable leaves the files that are there alone', { skip: rootSkip }, async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const code = await stores.share.code(id);

	// The project is gone but its files are still there, as after a delete that stopped half way.
	await stores.projects.remove(id);

	const flowsFile = path.join(stores.dataDir, 'flows', `${id}.json`);
	const before = await contents(stores.dataDir);

	await chmod(flowsFile, 0o000);
	// The temp folder may be gone by now; a file without permission is removed with it anyway.
	t.after(() => chmod(flowsFile, 0o600).catch(() => undefined));

	const result = await stores.share.importShare(code, 'new');

	assert.ok(!result.ok);
	assert.match(result.error, /^Couldn't import the project: /);

	await chmod(flowsFile, 0o600);

	assert.deepEqual(await contents(stores.dataDir), before);
});

test('Update mine with an unreadable flow file fails and changes nothing', { skip: rootSkip }, async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const text = await theirShare(stores, id, (bundle) => (bundle.project.figmaPage = null));
	const review = await stores.share.differences(id, text);

	assert.ok(review.ok);

	const flowsFile = path.join(stores.dataDir, 'flows', `${id}.json`);
	const before = await contents(stores.dataDir);

	await chmod(flowsFile, 0o000);
	// The temp folder may be gone by now; a file without permission is removed with it anyway.
	t.after(() => chmod(flowsFile, 0o600).catch(() => undefined));

	await assert.rejects(stores.share.apply(id, text, defaultChoices(review.differences)));
	await chmod(flowsFile, 0o600);

	assert.deepEqual(await contents(stores.dataDir), before);
	assert.ok((await stores.projects.get(id))?.figmaPage);
});

/** A teammate's share of my project as it is now, with `change` applied to it. */
async function theirShare(stores: Setup, id: string, change: (bundle: ShareBundle) => void = () => {}) {
	const bundle = buildBundle({
		project: (await stores.projects.get(id))!,
		list: await stores.flows.get(id),
		book: await stores.recipes.get(id),
		design: await stores.design.get(id),
		now,
	});

	change(bundle);

	return encodeShareCode(bundle);
}

/** Every file under the data folder with its content, to show that the stores are as they were. */
async function contents(dataDir: string): Promise<Record<string, string>> {
	return Object.fromEntries(
		await Promise.all((await filesIn(dataDir)).map(async (file) => [file, await readFile(file, 'utf8')] as const))
	);
}

test('differences needs the same project, and one this Mac has', async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const other = encodeShareCode(
		buildBundle({ project: sampleProject(), list: sampleList(), book: sampleBook(), design: sampleDesign(), now })
	);

	assert.deepEqual(await stores.share.differences(id, other), {
		ok: false,
		error: 'This share is for another project.',
	});
	assert.deepEqual(await stores.share.differences(sampleProject().id, other), {
		ok: false,
		error: 'No such project.',
	});

	const changed = await theirShare(stores, id, (b) => (b.project.figmaPage = null));
	const result = await stores.share.differences(id, changed);

	assert.deepEqual(result.ok && result.differences.map((d) => d.id), ['["setting","figmaPage"]']);
});

test('a list with legacy ids such as "Login_Page" and "offers/new" exports and updates', async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const list = await stores.flows.get(id);

	await stores.flows.importList(id, {
		...list,
		flows: [
			...list.flows,
			flow('Login_Page', 'Log in', '/login', { screens: [screen('Step_1', 'Step one')] }),
			flow('offers/new', 'New offer', '/offers/new', { screens: [screen('constructor', 'Form')] }),
		],
	});

	const text = await theirShare(stores, id, (b) => {
		const [login, offer] = b.flows.flows.slice(-2);

		login!.name = 'Sign in';
		offer!.screens[0]!.name = 'New offer form';
	});
	const review = await stores.share.differences(id, text);

	assert.ok(review.ok);
	assert.equal(review.differences.length, 2);

	const choices = Object.fromEntries(review.differences.map((item) => [item.id, 'theirs' as const]));

	assert.ok((await stores.share.apply(id, text, choices)).ok);
	assert.deepEqual(
		(await stores.flows.get(id)).flows
			.slice(-2)
			.map((item) => [item.id, item.name, item.screens.map((one) => one.name)]),
		[
			['Login_Page', 'Sign in', ['Step one']],
			['offers/new', 'New offer', ['New offer form']],
		]
	);
});

const billingFlow = () => flow('billing', 'Billing', '/billing', { screens: [screen('invoice', 'Invoice')] });

test('apply writes exactly the choices', async (t) => {
	const stores = await setup(t);
	const { id, project } = await seed(stores);
	const figmaPage = 'https://www.figma.com/design/AbCdEfGhIjKlMnOpQrStUv/Other';
	const list = await stores.flows.get(id);
	const book = await stores.recipes.get(id);
	const links = (await stores.design.get(id)).links;
	const text = await theirShare(stores, id, (b) => {
		b.project.figmaPage = figmaPage;
		b.project.name = 'Shop staging';
		b.flows.flows.push(billingFlow());
	});
	const result = await stores.share.apply(id, text, {
		'["setting","name"]': 'mine',
		'["setting","figmaPage"]': 'theirs',
		'["flow","billing"]': 'add',
	});

	assert.ok(result.ok);
	assert.equal(result.loggedOut, false);
	assert.deepEqual(await stores.projects.get(id), { ...project, figmaPage });
	assert.deepEqual(result.project, { ...project, figmaPage });
	assert.deepEqual(await stores.flows.get(id), { ...list, flows: [...list.flows, billingFlow()] });
	assert.deepEqual(await stores.recipes.get(id), book);
	assert.deepEqual((await stores.design.get(id)).links, links);
});

test('their test address on another host logs out', async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const text = await theirShare(stores, id, (b) => (b.project.testAddress = 'https://staging.example.org'));
	const result = await stores.share.apply(id, text, { '["setting","testAddress"]': 'theirs' });

	assert.ok(result.ok);
	assert.equal(result.loggedOut, true);
	assert.equal((await stores.projects.get(id))?.session, null);
	assert.deepEqual(await readdir(path.dirname(stores.projects.sessionPath(id))), []);
});

test('Cancel writes nothing', async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const text = await theirShare(stores, id, (b) => (b.project.name = 'Shop staging'));
	const before = await contents(stores.dataDir);

	assert.ok((await stores.share.differences(id, text)).ok);
	assert.deepEqual(await contents(stores.dataDir), before);
});

test('a stale review writes nothing', async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const text = await theirShare(stores, id, (b) => (b.flows.flows[0].name = 'Offers list'));
	const review = await stores.share.differences(id, text);

	assert.ok(review.ok);

	// Theirs and mine now agree on the name, so the review's one difference is gone.
	const [offers] = (await stores.flows.get(id)).flows;
	const saved = await stores.flows.saveEdits(id, [
		{
			id: offers.id,
			name: 'Offers list',
			start: offers.start,
			state: offers.state,
			screens: offers.screens.map(({ id: screenId, name, kind, deleted }) => ({ id: screenId, name, kind, deleted })),
		},
	]);

	assert.ok(saved.ok);

	const before = await contents(stores.dataDir);

	assert.deepEqual(await stores.share.apply(id, text, defaultChoices(review.differences)), {
		ok: false,
		error: 'Your project changed since the review opened. Open the share again.',
	});
	assert.deepEqual(await contents(stores.dataDir), before);
});

test('a busy project writes nothing', async (t) => {
	const stores = await setup(t, { busy: () => 'Wait for the scan to finish.' });
	const { id } = await seed(stores);
	const text = await theirShare(stores, id, (b) => (b.project.name = 'Shop staging'));
	const before = await contents(stores.dataDir);

	assert.deepEqual(await stores.share.apply(id, text, { '["setting","name"]': 'theirs' }), {
		ok: false,
		error: 'Wait for the scan to finish.',
	});
	assert.deepEqual(await contents(stores.dataDir), before);
});

/** My project with 500 flows (the offers one first), and a share that holds the offers flow and one more. */
async function fullListWithOneMore(stores: Setup, id: string) {
	const many = Array.from({ length: 497 }, (_, i) => flow(`f${i}`, `Flow ${i}`, `/f${i}`));

	await stores.flows.importList(id, {
		flows: [...sampleList().flows, ...many],
		sharedFiles: [],
		dismissed: [],
		resolved: [],
	});
	assert.equal((await stores.flows.get(id)).flows.length, 500);

	return theirShare(stores, id, (b) => {
		b.flows.flows = [b.flows.flows[0], flow('extra', 'Extra', '/extra')];
	});
}

test('Add on a full list blames my list, not the share', async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const text = await fullListWithOneMore(stores, id);
	const before = await contents(stores.dataDir);

	assert.deepEqual(await stores.share.apply(id, text, { '["flow","extra"]': 'add' }), {
		ok: false,
		error: 'Your flow list is full (500 flows). Leave out the new flows, or delete some of yours first.',
	});
	assert.deepEqual(await contents(stores.dataDir), before);
});

test('a full list with no Add choice still applies', async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const text = await fullListWithOneMore(stores, id);

	assert.ok((await stores.share.apply(id, text, { '["flow","extra"]': 'skip' })).ok);
	assert.equal((await stores.flows.get(id)).flows.length, 500);
});

test('Add on a full flow blames my flow, not the share', async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const full = Array.from({ length: 100 }, (_, i) => screen(`s${i}`, `Screen ${i}`));

	await stores.flows.importList(id, {
		flows: [flow('billing', 'Billing', '/billing', { screens: full })],
		sharedFiles: [],
		dismissed: [],
		resolved: [],
	});

	const text = await theirShare(stores, id, (b) => {
		b.flows.flows = [flow('billing', 'Billing', '/billing', { screens: [screen('extra', 'Extra')] })];
		b.recipes = {};
		b.designLinks = {};
	});
	const before = await contents(stores.dataDir);

	assert.deepEqual(await stores.share.apply(id, text, { '["screen","billing","extra"]': 'add' }), {
		ok: false,
		error: 'Your flow "Billing" is full (100 screens). Leave out its new screens.',
	});
	assert.deepEqual(await contents(stores.dataDir), before);
});

test('a failed project write says what was saved', async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const failing = createShareManager({
		...stores,
		projects: {
			...stores.projects,
			applyShared: async () => {
				throw new Error('Disk full.');
			},
		},
		busy: () => null,
	});
	const text = await theirShare(stores, id, (b) => (b.project.name = 'Shop staging'));

	assert.deepEqual(await failing.apply(id, text, { '["setting","name"]': 'theirs' }), {
		ok: false,
		error: 'Saved the flows, recipes and design links, but not the project settings: Disk full.',
	});
});

/** A manager whose recipe or design link store fails when written to. */
function failingAt(stores: Setup, step: 'recipes' | 'links') {
	const fail = async () => {
		throw new Error('Disk full.');
	};

	return createShareManager({
		...stores,
		recipes: step === 'recipes' ? { ...stores.recipes, replace: fail } : stores.recipes,
		design: step === 'links' ? { ...stores.design, replaceLinks: fail } : stores.design,
		busy: () => null,
	});
}

test('Apply failing at the recipes step says which parts were saved', async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const text = await theirShare(stores, id, (b) => (b.project.name = 'Shop staging'));

	assert.deepEqual(await failingAt(stores, 'recipes').apply(id, text, { '["setting","name"]': 'theirs' }), {
		ok: false,
		error: 'Saved the flows, but not the recipes, design links and project settings: Disk full.',
	});
});

test('Apply failing at the design links step says which parts were saved', async (t) => {
	const stores = await setup(t);
	const { id } = await seed(stores);
	const text = await theirShare(stores, id, (b) => (b.project.name = 'Shop staging'));

	assert.deepEqual(await failingAt(stores, 'links').apply(id, text, { '["setting","name"]': 'theirs' }), {
		ok: false,
		error: 'Saved the flows and recipes, but not the design links and project settings: Disk full.',
	});
});
