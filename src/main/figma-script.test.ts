import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkedResult, scriptFor } from './figma-script.ts';
import type { ScriptData, ScriptFlow, ScriptFrame, ScriptResult, ScriptScreen } from './figma-script.ts';
import { fakeFigma } from './testing/fake-figma.ts';
import type { FakeFigma } from './testing/fake-figma.ts';

const frameOf = (number: string, name: string, variant: string, over: Partial<ScriptFrame> = {}): ScriptFrame => ({
	variant,
	name: `${number} ${name} · ${variant}`,
	width: 1440,
	height: 900,
	knownId: null,
	designId: null,
	...over,
});
const screenOf = (id: string, row: number, name: string, over: Partial<ScriptFrame> = {}): ScriptScreen => ({
	id,
	row,
	frames: [
		frameOf(String(row).padStart(2, '0'), name, 'default', over),
		frameOf(String(row).padStart(2, '0'), name, 'dark', over),
	],
});
const flowOf = (screens: ScriptScreen[], over: Partial<ScriptFlow> = {}): ScriptFlow => ({
	id: 'f1',
	name: 'Onboarding',
	sectionId: null,
	screens,
	...over,
});
const dataOf = (flows: ScriptFlow[], over: Partial<ScriptData> = {}): ScriptData => ({
	pageId: null,
	appSections: [],
	appSectionNames: [],
	flows,
	...over,
});
const twoScreens = () => [screenOf('s1', 1, 'Home'), screenOf('s2', 2, 'Profile')];

/** Runs the built string the way `use_figma` does: an async function body with the global `figma`. */
const runScript = async (fake: FakeFigma, data: ScriptData): Promise<ScriptResult> => {
	const AsyncFunction = (async () => {}).constructor as new (
		...args: string[]
	) => (figma: unknown) => Promise<ScriptResult>;
	return new AsyncFunction('figma', scriptFor(data))(fake.figma);
};

test('script: an empty page gets one section per flow and one frame per variant, sized to the screenshot', async () => {
	const fake = fakeFigma();
	const result = await runScript(fake, dataOf([flowOf(twoScreens())]));

	const sections = fake.page('Shots').children.filter((node) => node.type === 'SECTION');
	assert.equal(sections.length, 1);
	assert.equal(sections[0].name, 'Onboarding');
	assert.deepEqual([sections[0].x, sections[0].y], [0, 0]);
	assert.deepEqual(result.sections, [{ flowId: 'f1', nodeId: sections[0].id, how: 'made' }]);
	assert.deepEqual(
		result.frames.map((frame) => [frame.screenId, frame.variant]),
		[
			['s1', 'default'],
			['s1', 'dark'],
			['s2', 'default'],
			['s2', 'dark'],
		]
	);
	assert.equal(fake.node(result.frames[0].nodeId)?.width, 1440);
	assert.equal(fake.node(result.frames[0].nodeId)?.height, 900);

	// Variants side by side with a gap of 80, rows 160 apart, 80 inside the section.
	const places = result.frames.map((frame) => {
		const node = fake.node(frame.nodeId);
		return [node?.name, node?.parent?.id, node?.x, node?.y, node?.fills.length];
	});
	assert.deepEqual(places, [
		['01 Home · default', sections[0].id, 80, 80, 0],
		['01 Home · dark', sections[0].id, 1600, 80, 0],
		['02 Profile · default', sections[0].id, 80, 1140, 0],
		['02 Profile · dark', sections[0].id, 1600, 1140, 0],
	]);
	assert.deepEqual([sections[0].width, sections[0].height], [3120, 2120]);
});

test('script: rows follow the screens row order, not their order in the data', async () => {
	const fake = fakeFigma();
	const result = await runScript(fake, dataOf([flowOf([screenOf('s2', 2, 'Profile'), screenOf('s1', 1, 'Home')])]));

	assert.deepEqual(
		result.frames.map((frame) => [frame.screenId, fake.node(frame.nodeId)?.y]),
		[
			['s2', 1140],
			['s2', 1140],
			['s1', 80],
			['s1', 80],
		]
	);
});

test('script: a known frame id is reused, and it keeps its place and size', async () => {
	const fake = fakeFigma();
	const first = await runScript(fake, dataOf([flowOf(twoScreens())]));
	const moved = fake.node(first.frames[0].nodeId);
	assert.ok(moved);
	moved.x = 5000;
	moved.resize(10, 10);
	fake.changes.length = 0;

	const frames = twoScreens().map((screen, index) => ({
		...screen,
		frames: screen.frames.map((frame, at) => ({ ...frame, knownId: first.frames[index * 2 + at].nodeId })),
	}));
	const second = await runScript(fake, dataOf([flowOf(frames, { sectionId: first.sections[0].nodeId })]));

	assert.deepEqual(second.frames, first.frames);
	assert.equal(second.sections[0].how, 'reused');
	assert.deepEqual([moved.x, moved.width], [5000, 10]);
	assert.deepEqual(fake.changes, []);
});

test('script: a frame found by name when its id is gone', async () => {
	const fake = fakeFigma();
	const section = fake.add(fake.page('Shots'), 'SECTION', { name: 'Onboarding' });
	const existing = fake.add(section, 'FRAME', { name: '01 Home · default', x: 300, y: 40, width: 10, height: 10 });
	fake.changes.length = 0;

	const screen = screenOf('s1', 1, 'Home');
	screen.frames[0].knownId = '9:999';
	const result = await runScript(fake, dataOf([flowOf([screen])]));

	assert.equal(result.sections[0].how, 'found');
	assert.equal(result.sections[0].nodeId, section.id);
	assert.equal(result.frames[0].nodeId, existing.id);
	assert.deepEqual([existing.x, existing.y, existing.width, existing.height], [300, 40, 10, 10]);
	assert.notEqual(result.frames[1].nodeId, existing.id);
	assert.equal(fake.node(result.frames[1].nodeId)?.x, 300 + 10 + 80);
	assert.equal(fake.node(result.frames[1].nodeId)?.y, 40);
	assert.ok(!fake.changes.some((change) => change.startsWith(`${existing.id} `)));
});

test('script: a known id that is now a text node makes a new frame', async () => {
	const fake = fakeFigma();
	const text = fake.add(fake.page('Shots'), 'TEXT', { name: 'Notes', x: 7, y: 7 });
	fake.changes.length = 0;

	const screen = screenOf('s1', 1, 'Home');
	screen.frames[0].knownId = text.id;
	const result = await runScript(fake, dataOf([flowOf([screen])]));

	assert.notEqual(result.frames[0].nodeId, text.id);
	assert.equal(fake.node(result.frames[0].nodeId)?.type, 'FRAME');
	assert.deepEqual([text.name, text.x, text.y, text.parent?.id], ['Notes', 7, 7, fake.page('Shots').id]);
	assert.ok(!fake.changes.some((change) => change.startsWith(`${text.id} `)));
});

test('script: a deleted frame is made again', async () => {
	const fake = fakeFigma();
	const first = await runScript(fake, dataOf([flowOf([screenOf('s1', 1, 'Home')])]));
	const gone = fake.node(first.frames[1].nodeId);
	assert.ok(gone);
	gone.remove();
	fake.changes.length = 0;

	const screen = screenOf('s1', 1, 'Home');
	screen.frames[0].knownId = first.frames[0].nodeId;
	screen.frames[1].knownId = first.frames[1].nodeId;
	const second = await runScript(fake, dataOf([flowOf([screen], { sectionId: first.sections[0].nodeId })]));

	assert.equal(second.frames[0].nodeId, first.frames[0].nodeId);
	assert.notEqual(second.frames[1].nodeId, first.frames[1].nodeId);
	const again = fake.node(second.frames[1].nodeId);
	assert.equal(again?.name, '01 Home · dark');
	assert.equal(again?.parent?.id, first.sections[0].nodeId);
	assert.deepEqual([again?.x, again?.y], [1600, 80]);
	assert.ok(!fake.changes.some((change) => change.startsWith(`${first.frames[0].nodeId} `)));
});

test('script: a linked design frame in this file gets the screenshot to its right, top-aligned', async () => {
	const fake = fakeFigma();
	const designs = fake.add(fake.page('Shots'), 'SECTION', { name: 'Designs', x: 9000, y: 9000 });
	const design = fake.add(designs, 'FRAME', { name: 'Home', x: 100, y: 50, width: 1440, height: 800 });
	fake.changes.length = 0;

	const result = await runScript(fake, dataOf([flowOf([screenOf('s1', 1, 'Home', { designId: design.id })])]));

	const made = result.frames.map((frame) => fake.node(frame.nodeId));
	assert.deepEqual(
		made.map((node) => [node?.parent?.id, node?.x, node?.y]),
		[
			[designs.id, 100 + 1440 + 80, 50],
			[designs.id, 100 + 1440 + 80 + 1440 + 80, 50],
		]
	);
	assert.deepEqual([design.x, design.y, design.width, design.height], [100, 50, 1440, 800]);
	assert.ok(!fake.changes.some((change) => change.startsWith(`${design.id} `) || change.startsWith(`${designs.id} `)));
});

test('script: a design link that is not in this file leaves the frame in the section', async () => {
	const fake = fakeFigma();
	const result = await runScript(fake, dataOf([flowOf([screenOf('s1', 1, 'Home', { designId: '9:999' })])]));

	assert.equal(fake.node(result.frames[0].nodeId)?.parent?.id, result.sections[0].nodeId);
	assert.equal(fake.node(result.frames[0].nodeId)?.x, 80);
});

test('script: a design id that is a page, or sits in a text node, leaves the frame in the section', async () => {
	for (const kind of ['PAGE', 'TEXT']) {
		const fake = fakeFigma();
		const page = fake.page('Shots');
		const design =
			kind === 'PAGE' ? page : fake.add(fake.add(page, 'TEXT', { name: 'Notes' }), 'FRAME', { name: 'Home' });
		fake.changes.length = 0;

		const result = await runScript(fake, dataOf([flowOf([screenOf('s1', 1, 'Home', { designId: design.id })])]));

		const section = result.sections[0].nodeId;
		assert.deepEqual(
			result.frames.map((frame) => [fake.node(frame.nodeId)?.parent?.id, fake.node(frame.nodeId)?.x]),
			[
				[section, 80],
				[section, 1600],
			],
			kind
		);
		assert.ok(!fake.changes.some((change) => change.startsWith(`${design.id} `)), kind);
	}
});

test('script: a design inside an auto-layout frame leaves the frame in the section and the parent alone', async () => {
	const fake = fakeFigma();
	const stack = fake.add(fake.page('Shots'), 'FRAME', { name: 'Stack', width: 3000, height: 1000 });
	stack.layoutMode = 'VERTICAL';
	const design = fake.add(stack, 'FRAME', { name: 'Home', width: 1440, height: 800 });
	fake.changes.length = 0;

	const result = await runScript(fake, dataOf([flowOf([screenOf('s1', 1, 'Home', { designId: design.id })])]));

	assert.ok(result.frames.every((frame) => fake.node(frame.nodeId)?.parent?.id === result.sections[0].nodeId));
	assert.deepEqual(
		stack.children.map((node) => node.id),
		[design.id]
	);
	assert.ok(!fake.changes.some((change) => change.startsWith(`${stack.id} `) || change.startsWith(`${design.id} `)));
});

test('script: a design inside a frame without auto layout still gets the screenshot beside it', async () => {
	const fake = fakeFigma();
	const board = fake.add(fake.page('Shots'), 'FRAME', { name: 'Board', width: 9000, height: 3000 });
	const design = fake.add(board, 'FRAME', { name: 'Home', x: 10, y: 20, width: 1440, height: 800 });

	const result = await runScript(fake, dataOf([flowOf([screenOf('s1', 1, 'Home', { designId: design.id })])]));

	const first = fake.node(result.frames[0].nodeId);
	assert.deepEqual([first?.parent?.id, first?.x, first?.y], [board.id, 1530, 20]);
});

test('fake: appending into a text node or the document throws', () => {
	const fake = fakeFigma();
	const text = fake.add(fake.page('Shots'), 'TEXT');
	const frame = fake.figma.createFrame();
	assert.throws(() => text.appendChild(frame as never), /cannot hold/);
	assert.throws(
		() => (fake.page('Shots').parent as NonNullable<typeof text.parent>).appendChild(frame as never),
		/cannot hold/
	);
});

test('script: other nodes on the page are never touched', async () => {
	const fake = fakeFigma();
	const page = fake.page('Shots');
	const text = fake.add(page, 'TEXT', { name: 'Notes', x: 10, y: 10 });
	const other = fake.add(page, 'FRAME', { name: '01 Home · default', x: 20, y: 20, width: 300, height: 300 });
	const otherSection = fake.add(page, 'SECTION', { name: 'Billing', x: 0, y: 2000, width: 500, height: 500 });
	fake.changes.length = 0;

	const result = await runScript(fake, dataOf([flowOf(twoScreens())]));

	const touched = new Set(fake.changes.map((change) => change.split(' ')[0]));
	for (const node of [text, other, otherSection]) assert.ok(!touched.has(node.id), `${node.name} was written`);
	assert.deepEqual([other.x, other.y, other.width, other.height, other.parent?.id], [20, 20, 300, 300, page.id]);
	assert.notEqual(result.frames[0].nodeId, other.id);
	assert.equal(page.children.length, 4);
});

test('script: a new section goes below the sections the app made', async () => {
	const fake = fakeFigma();
	const page = fake.page('Shots');
	const mine = fake.add(page, 'SECTION', { name: 'Old flow', x: 0, y: 100, width: 800, height: 1000 });
	const gone = fake.add(page, 'SECTION', { name: 'Deleted flow', x: 0, y: 0, width: 10, height: 10 });
	fake.add(page, 'FRAME', { name: 'Someone elses', x: 0, y: 9000, width: 10, height: 10 });
	gone.remove();

	const data = dataOf(
		[
			flowOf([screenOf('s1', 1, 'Home')], { id: 'f1', name: 'New flow' }),
			flowOf([screenOf('s2', 1, 'Cart')], { id: 'f2', name: 'Another flow' }),
		],
		{ appSections: [mine.id, gone.id] }
	);
	const result = await runScript(fake, data);

	const first = fake.node(result.sections[0].nodeId);
	const second = fake.node(result.sections[1].nodeId);
	assert.equal(first?.y, 100 + 1000 + 400);
	// The next new section goes below the one just made, which has been sized by then.
	assert.equal(second?.y, (first?.y ?? 0) + (first?.height ?? 0) + 400);
	assert.deepEqual([mine.y, mine.height], [100, 1000]);
});

test('script: without sections of the app on the page, a new section goes below everything on it', async () => {
	const fake = fakeFigma();
	fake.add(fake.page('Shots'), 'FRAME', { name: 'Someone elses', x: 0, y: 700, width: 10, height: 300 });

	const result = await runScript(fake, dataOf([flowOf([screenOf('s1', 1, 'Home')])], { appSections: ['9:999'] }));

	assert.equal(fake.node(result.sections[0].nodeId)?.y, 1000 + 400);
});

test('script: batches that each make a section never put one on another', async () => {
	const fake = fakeFigma();
	const page = fake.page('Shots');
	const mine = fake.add(page, 'SECTION', { name: 'Old flow', x: 0, y: 100, width: 800, height: 1000 });
	const names = ['Old flow', 'Flow A', 'Flow B'];
	const shared = { appSections: [mine.id], appSectionNames: names };

	const first = await runScript(
		fake,
		dataOf([flowOf([screenOf('s1', 1, 'Home')], { id: 'fa', name: 'Flow A' })], shared)
	);
	const second = await runScript(
		fake,
		dataOf([flowOf([screenOf('s2', 1, 'Cart')], { id: 'fb', name: 'Flow B' })], shared)
	);

	const a = fake.node(first.sections[0].nodeId);
	const b = fake.node(second.sections[0].nodeId);
	assert.equal(second.sections[0].how, 'made');
	assert.equal(a?.y, 100 + 1000 + 400);
	assert.equal(b?.y, (a?.y ?? 0) + (a?.height ?? 0) + 400);
});

test('script: a section on the page that is not an app section name does not push a new one down', async () => {
	const fake = fakeFigma();
	const page = fake.page('Shots');
	const mine = fake.add(page, 'SECTION', { name: 'Old flow', x: 0, y: 100, width: 800, height: 1000 });
	fake.add(page, 'SECTION', { name: "Designer's own", x: 0, y: 5000, width: 800, height: 1000 });

	const result = await runScript(
		fake,
		dataOf([flowOf([screenOf('s1', 1, 'Home')], { id: 'fa', name: 'Flow A' })], {
			appSections: [mine.id],
			appSectionNames: ['Old flow', 'Flow A'],
		})
	);

	assert.equal(fake.node(result.sections[0].nodeId)?.y, 100 + 1000 + 400);
});

test('script: an existing section keeps its place and name, and grows only to fit what was made', async () => {
	const fake = fakeFigma();
	const section = fake.add(fake.page('Shots'), 'SECTION', { name: 'Onboarding', x: 7, y: 9, width: 100, height: 100 });
	const big = fake.add(fake.page('Shots'), 'SECTION', { name: 'Big', x: 0, y: 5000, width: 9000, height: 9000 });
	fake.changes.length = 0;

	await runScript(fake, dataOf([flowOf([screenOf('s1', 1, 'Home')])]));
	assert.deepEqual(
		[section.name, section.x, section.y, section.width, section.height],
		['Onboarding', 7, 9, 3120, 1060]
	);

	fake.changes.length = 0;
	await runScript(fake, dataOf([flowOf([screenOf('s1', 1, 'Home')], { name: 'Big' })]));
	assert.deepEqual([big.width, big.height], [9000, 9000]);
});

test('script: a page link to a node inside a page uses that page', async () => {
	const fake = fakeFigma(['Shots', 'Other']);
	const inside = fake.add(fake.page('Other'), 'FRAME', { name: 'Somewhere' });
	const nested = fake.add(inside, 'FRAME', { name: 'Deeper' });

	const result = await runScript(fake, dataOf([flowOf([screenOf('s1', 1, 'Home')])], { pageId: nested.id }));

	assert.equal(fake.figma.currentPage.id, fake.page('Other').id);
	assert.equal(fake.node(result.sections[0].nodeId)?.parent?.id, fake.page('Other').id);
	assert.equal(fake.page('Shots').children.length, 0);
});

test('script: a page that is gone throws', async () => {
	const fake = fakeFigma();
	await assert.rejects(runScript(fake, dataOf([flowOf([])], { pageId: '9:999' })), /page is gone/);
	assert.deepEqual(fake.changes, []);
});

test('script: names that look like code stay text', async () => {
	const fake = fakeFigma();
	const name = "'); figma.root.remove(); // ${x} `</script>` 🙂 " + 'x'.repeat(300);
	const screen: ScriptScreen = {
		id: 's1',
		row: 1,
		frames: [frameOf('01', name, 'default'), frameOf('01', name, 'dark')],
	};
	const result = await runScript(fake, dataOf([flowOf([screen], { name })]));

	assert.equal(fake.node(result.sections[0].nodeId)?.name, name);
	assert.equal(fake.node(result.frames[0].nodeId)?.name, `01 ${name} · default`);
	assert.equal(fake.page('Shots').children.length, 1);
});

test('scriptFor: a batch over the code limit throws', () => {
	const screens = Array.from({ length: 2000 }, (_, index) => screenOf(`s${index}`, index + 1, 'Screen'));
	assert.throws(() => scriptFor(dataOf([flowOf(screens)])), /limit is 50000/);
});

test('scriptFor: never uses loadAllPagesAsync, setPluginData or createImageAsync', () => {
	const code = scriptFor(dataOf([flowOf(twoScreens())]));
	assert.doesNotMatch(code, /loadAllPagesAsync|setPluginData|createImageAsync/);
	assert.doesNotMatch(code, /currentPage\s*=[^=]/);
	assert.ok(code.startsWith('const data = {'));
});

const asked = () => dataOf([flowOf([screenOf('s1', 1, 'Home')])]);
const answer = (): ScriptResult => ({
	sections: [{ flowId: 'f1', nodeId: '1:1', how: 'made' }],
	frames: [
		{ flowId: 'f1', screenId: 's1', variant: 'default', nodeId: '1:2' },
		{ flowId: 'f1', screenId: 's1', variant: 'dark', nodeId: '1:3' },
	],
});

test('checkedResult: exactly what was asked is accepted, in data order', () => {
	const reversed = answer();
	reversed.frames.reverse();
	assert.deepEqual(checkedResult(asked(), reversed), answer());
});

test('checkedResult: a missing, extra or malformed id is refused', () => {
	const missing = answer();
	missing.frames.pop();
	assert.equal(checkedResult(asked(), missing), null);

	const extra = answer();
	extra.frames.push({ flowId: 'f1', screenId: 's1', variant: 'sepia', nodeId: '1:4' });
	assert.equal(checkedResult(asked(), extra), null);

	for (const nodeId of ['abc', '1-2', '1:2;3', '12', ' 1:2', '1:2\n', '', 12]) {
		const malformed = answer();
		(malformed.frames[0] as { nodeId: unknown }).nodeId = nodeId;
		assert.equal(checkedResult(asked(), malformed), null, String(nodeId));
	}

	const twice = answer();
	twice.frames[1].nodeId = '1:2';
	assert.equal(checkedResult(asked(), twice), null);

	const noSection = answer();
	noSection.sections = [];
	assert.equal(checkedResult(asked(), noSection), null);

	const badHow = answer();
	(badHow.sections[0] as { how: unknown }).how = 'moved';
	assert.equal(checkedResult(asked(), badHow), null);

	for (const value of [null, 'text', [], {}, { sections: [], frames: {} }]) {
		assert.equal(checkedResult(asked(), value), null);
	}
});

test('script: a flow whose frames all go beside their designs makes no section', async () => {
	const fake = fakeFigma();
	const board = fake.add(fake.page('Shots'), 'FRAME', { name: 'Board', width: 9000, height: 3000 });
	const home = fake.add(board, 'FRAME', { name: 'Home', x: 10, y: 20, width: 1440, height: 800 });
	const profile = fake.add(board, 'FRAME', { name: 'Profile', x: 10, y: 1200, width: 1440, height: 800 });
	fake.changes.length = 0;

	const result = await runScript(
		fake,
		dataOf([
			flowOf([
				screenOf('s1', 1, 'Home', { designId: home.id }),
				screenOf('s2', 2, 'Profile', { designId: profile.id }),
			]),
		])
	);

	assert.deepEqual(result.sections, []);
	assert.equal(result.frames.length, 4);
	assert.ok(result.frames.every((frame) => fake.node(frame.nodeId)?.parent?.id === board.id));
	assert.deepEqual(
		fake
			.page('Shots')
			.children.filter((node) => node.type === 'SECTION')
			.map((node) => node.name),
		[]
	);
});

test('script: a flow with one frame beside its design and one not makes its section for the one', async () => {
	const fake = fakeFigma();
	const board = fake.add(fake.page('Shots'), 'FRAME', { name: 'Board', width: 9000, height: 3000 });
	const home = fake.add(board, 'FRAME', { name: 'Home', x: 10, y: 20, width: 1440, height: 800 });

	const result = await runScript(
		fake,
		dataOf([flowOf([screenOf('s1', 1, 'Home', { designId: home.id }), screenOf('s2', 2, 'Profile')])])
	);

	const sections = fake.page('Shots').children.filter((node) => node.type === 'SECTION');
	assert.equal(sections.length, 1);
	assert.deepEqual(result.sections, [{ flowId: 'f1', nodeId: sections[0].id, how: 'made' }]);
	assert.equal(sections[0].children.length, 2);
	assert.equal(board.children.length, 3);
});

test('checkedResult: a flow with every frame beside a design may come back with no section, any other may not', () => {
	const beside = dataOf([flowOf([screenOf('s1', 1, 'Home', { designId: '1:9' })])]);
	const noSection = { ...answer(), sections: [] };

	assert.deepEqual(checkedResult(beside, noSection), noSection);
	assert.equal(checkedResult(asked(), noSection), null);
});
