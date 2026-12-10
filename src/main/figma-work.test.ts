import assert from 'node:assert/strict';
import { test } from 'node:test';
import { screenStoreKey } from '../shared/screen-key.ts';
import { defaultCaptureSettings } from '../shared/capture-defaults.ts';
import type {
	CaptureEntry,
	CaptureScope,
	DesignLink,
	FigmaPlacements,
	Flow,
	PlacedFrame,
	Project,
	Screen,
	ScreenCaptures,
	Variants,
} from '../shared/types.ts';
import { batchName, placementWork } from './figma-work.ts';
import type { PlacementWork } from './figma-work.ts';

const fileKey = 'AbCdEfGhIjKlMnOpQrStUv';
const oldKey = 'ZyXwVuTsRqPoNmLkJiHgFe';
const pageUrl = `https://www.figma.com/design/${fileKey}/Shop`;
const hash = (n: string) => n.repeat(64).slice(0, 64);

const projectOf = (over: Partial<Project> = {}): Project => ({
	id: 'p1',
	name: 'Shop',
	testAddress: 'https://shop.test',
	appRepo: '/repo',
	e2eRepo: null,
	figmaPage: pageUrl,
	screenshotFolder: '/shots',
	createdAt: '2026-12-01T10:00:00.000Z',
	session: null,
	stacks: null,
	...defaultCaptureSettings(),
	...over,
});
const withVariants = (variants: Variants) => projectOf({ variants });
const screenOf = (id: string, deleted = false): Screen => ({
	id,
	name: `Screen ${id}`,
	kind: 'page',
	origin: 'scan',
	edited: false,
	missing: false,
	deleted,
});
const flowOf = (id: string, screens: Screen[], over: Partial<Flow> = {}): Flow => ({
	id,
	name: `Flow ${id}`,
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
	...over,
});
const entryOf = (sha256: string, over: Partial<CaptureEntry> = {}): CaptureEntry => ({
	file: `/shots/${sha256.slice(0, 4)}.png`,
	takenAt: '2026-12-03T10:00:00.000Z',
	commit: null,
	sha256,
	width: 1440,
	height: 900,
	masked: { counts: { email: 0, iban: 0, phone: 0, card: 0, secret: 0 }, selectors: {}, invalid: [], areas: [] },
	previous: null,
	compare: null,
	diff: null,
	...over,
});

type Captures = Record<string, ScreenCaptures>;

const sha = (screenId: string, variant = 'default') => `${screenId}-${variant}`.padEnd(64, '0');

/** A capture of every given variant for every screen of the flows, its hash made from the screen and variant. */
const captured = (flows: Flow[], variants: string[] = ['default']): Captures =>
	Object.fromEntries(
		flows.flatMap((flow) =>
			flow.screens.map((screen) => [
				screenStoreKey(flow.id, screen.id),
				{
					captures: Object.fromEntries(
						variants.map((variant) => [
							variant,
							entryOf(sha(screen.id, variant), { file: `/shots/${flow.id}/${screen.id}/${variant}.png` }),
						])
					),
					last: null,
				},
			])
		)
	);

const placedFrame = (nodeId: string, sha256: string | null, key = fileKey): PlacedFrame => ({
	fileKey: key,
	nodeId,
	sha256,
	at: '2026-12-02T10:00:00.000Z',
});
const placements = (over: Partial<FigmaPlacements> = {}): FigmaPlacements => ({
	version: 1,
	frames: {},
	sections: {},
	...over,
});
const link = (nodeId: string, key = fileKey): DesignLink => ({
	fileKey: key,
	nodeId,
	url: `https://www.figma.com/design/${key}/Shop?node-id=${nodeId.replace(':', '-')}`,
});

const plan = (
	flows: Flow[],
	over: {
		project?: Project;
		scope?: CaptureScope;
		captures?: Captures;
		placed?: FigmaPlacements;
		links?: Record<string, DesignLink>;
	} = {}
): PlacementWork | null =>
	placementWork({
		project: over.project ?? projectOf(),
		flows,
		scope: over.scope ?? { kind: 'project' },
		captures: over.captures ?? captured(flows),
		placed: over.placed ?? placements(),
		links: over.links ?? {},
	});

/** The script's data of a batch, read back out of its code. */
const dataOfBatch = (code: string) => {
	const line = code.split('\n')[0] ?? '';

	return JSON.parse(line.slice('const data = '.length, -1)) as {
		pageId: string | null;
		appSections: string[];
		appSectionNames: string[];
		flows: {
			id: string;
			name: string;
			sectionId: string | null;
			screens: {
				id: string;
				row: number;
				frames: {
					variant: string;
					name: string;
					width: number;
					height: number;
					knownId: string | null;
					designId: string | null;
				}[];
			}[];
		}[];
	};
};
const pictureIds = (work: PlacementWork) =>
	work.batches.map((batch) => batch.pictures.map((picture) => `${picture.ref.screenId}/${picture.variant}`));
const key = screenStoreKey;

test('placementWork: new and changed screenshots are planned, unchanged ones not', () => {
	const flows = [flowOf('f1', [screenOf('same'), screenOf('changed'), screenOf('fresh')])];
	const work = plan(flows, {
		placed: placements({
			frames: {
				[key('f1', 'same')]: { default: placedFrame('1:1', sha('same')) },
				[key('f1', 'changed')]: { default: placedFrame('1:2', hash('b')) },
			},
		}),
	});

	assert.ok(work);
	assert.equal(work.fileKey, fileKey);
	assert.equal(work.total, 2);
	assert.deepEqual(pictureIds(work), [['changed/default', 'fresh/default']]);

	const [batch] = work.batches;
	const data = dataOfBatch(batch?.code ?? '');

	assert.deepEqual(
		data.flows[0]?.screens.map((screen) => [screen.id, screen.row, screen.frames[0]?.knownId]),
		[
			['changed', 2, '1:2'],
			['fresh', 3, null],
		]
	);
});

test('placementWork: a picture carries the capture file, its hash, and the frame size from the capture', () => {
	const flows = [flowOf('f1', [screenOf('s1')])];
	const captures = captured(flows);

	captures[key('f1', 's1')]!.captures['default'] = entryOf(sha('s1'), {
		file: '/shots/f1/01-s1/default.png',
		width: 390,
		height: 2400,
	});

	const work = plan(flows, { captures });
	const [picture] = work?.batches[0]?.pictures ?? [];

	assert.deepEqual(picture, {
		ref: { flowId: 'f1', screenId: 's1' },
		variant: 'default',
		file: '/shots/f1/01-s1/default.png',
		sha256: sha('s1'),
		linked: false,
	});
	assert.deepEqual(dataOfBatch(work?.batches[0]?.code ?? '').flows[0]?.screens[0]?.frames[0], {
		variant: 'default',
		name: '01 Screen s1 · default',
		width: 390,
		height: 2400,
		knownId: null,
		designId: null,
	});
});

test('placementWork: a frame known but never filled is planned again', () => {
	const flows = [flowOf('f1', [screenOf('s1')])];
	const work = plan(flows, {
		placed: placements({ frames: { [key('f1', 's1')]: { default: placedFrame('4:5', null) } } }),
	});

	assert.deepEqual(pictureIds(work!), [['s1/default']]);
	assert.equal(dataOfBatch(work!.batches[0]!.code).flows[0]?.screens[0]?.frames[0]?.knownId, '4:5');
});

test('placementWork: a one-screen run never plans the rest of the project', () => {
	const flows = [flowOf('f1', [screenOf('s1'), screenOf('s2')]), flowOf('f2', [screenOf('s3')])];
	const work = plan(flows, { scope: { kind: 'screens', screens: [{ flowId: 'f1', screenId: 's2' }] } });

	assert.deepEqual(pictureIds(work!), [['s2/default']]);
	// The screen keeps its place in the flow, as in its file name.
	assert.equal(dataOfBatch(work!.batches[0]!.code).flows[0]?.screens[0]?.row, 2);
	assert.deepEqual(pictureIds(plan(flows, { scope: { kind: 'flows', flowIds: ['f2'] } })!), [['s3/default']]);
});

test('placementWork: inactive flows and deleted screens are left out', () => {
	const flows = [
		flowOf('f1', [screenOf('gone', true), screenOf('s1')]),
		flowOf('f2', [screenOf('s2')], { state: 'ignored' }),
	];
	const work = plan(flows, { captures: captured(flows) });

	assert.deepEqual(pictureIds(work!), [['s1/default']]);
	// `row` counts the live screens: the deleted one is not a place.
	assert.equal(dataOfBatch(work!.batches[0]!.code).flows[0]?.screens[0]?.row, 1);
	assert.equal(plan([flowOf('f2', [screenOf('s2')], { state: 'ignored' })]), null);
});

test('placementWork: a variant without a capture is not planned, and variants come in the project order', () => {
	const flows = [flowOf('f1', [screenOf('s1')])];
	const project = withVariants({ widths: [1440, 390], themes: ['light'], languages: [] });
	const captures = captured(flows, ['390', '1440']);
	const work = plan(flows, { project, captures });

	assert.deepEqual(pictureIds(work!), [['s1/1440', 's1/390']]);

	delete captures[key('f1', 's1')]!.captures['1440'];

	assert.deepEqual(pictureIds(plan(flows, { project, captures })!), [['s1/390']]);
	assert.equal(plan(flows, { project, captures: {} }), null);
});

test('placementWork: frames stored for another file are ignored', () => {
	const flows = [flowOf('f1', [screenOf('s1')])];
	const work = plan(flows, {
		placed: placements({
			frames: { [key('f1', 's1')]: { default: placedFrame('1:1', sha('s1'), oldKey) } },
			sections: { f1: { fileKey: oldKey, nodeId: '2:2' } },
		}),
	});

	// Placed in 'Old' with the same picture, yet planned: the page is another file.
	assert.deepEqual(pictureIds(work!), [['s1/default']]);

	const data = dataOfBatch(work!.batches[0]!.code);

	assert.equal(data.flows[0]?.sectionId, null);
	assert.equal(data.flows[0]?.screens[0]?.frames[0]?.knownId, null);
	assert.deepEqual(data.appSections, []);
});

test('placementWork: the section ids of this file are known, and all of them go in appSections', () => {
	const flows = [flowOf('f1', [screenOf('s1')]), flowOf('f2', [screenOf('s2')])];
	const work = plan(flows, {
		scope: { kind: 'flows', flowIds: ['f2'] },
		placed: placements({
			sections: {
				f1: { fileKey, nodeId: '2:1' },
				f2: { fileKey, nodeId: '2:2' },
				f3: { fileKey: oldKey, nodeId: '2:3' },
			},
		}),
	});
	const data = dataOfBatch(work!.batches[0]!.code);

	assert.deepEqual(
		data.flows.map((flow) => [flow.id, flow.sectionId]),
		[['f2', '2:2']]
	);
	assert.deepEqual([...data.appSections].sort(), ['2:1', '2:2']);
});

test('placementWork: the page id is the link node id, or null for a link with no node', () => {
	const flows = [flowOf('f1', [screenOf('s1')])];

	assert.equal(dataOfBatch(plan(flows)!.batches[0]!.code).pageId, null);
	assert.equal(
		dataOfBatch(plan(flows, { project: projectOf({ figmaPage: `${pageUrl}?node-id=7-8` }) })!.batches[0]!.code).pageId,
		'7:8'
	);
});

test('placementWork: a design link in another file gets no side-by-side, but its picture is linked', () => {
	const flows = [flowOf('f1', [screenOf('s1')])];
	const work = plan(flows, { links: { [key('f1', 's1')]: link('9:9', oldKey) } });

	assert.equal(dataOfBatch(work!.batches[0]!.code).flows[0]?.screens[0]?.frames[0]?.designId, null);
	assert.equal(work!.batches[0]!.pictures[0]!.linked, true);
});

test('placementWork: only the compared variant goes beside the design frame', () => {
	const flows = [flowOf('f1', [screenOf('s1')])];
	const project = withVariants({ widths: [1440, 390], themes: ['light'], languages: [] });
	const work = plan(flows, {
		project,
		captures: captured(flows, ['1440', '390']),
		links: { [key('f1', 's1')]: link('9:9') },
	});
	const frames = dataOfBatch(work!.batches[0]!.code).flows[0]?.screens[0]?.frames;

	assert.deepEqual(
		frames?.map((frame) => [frame.variant, frame.designId]),
		[
			['1440', '9:9'],
			['390', null],
		]
	);
	assert.deepEqual(
		work!.batches[0]!.pictures.map((picture) => [picture.variant, picture.linked]),
		[
			['1440', true],
			['390', false],
		]
	);
});

test('placementWork: the compared variant is found among all captures, not only the planned ones', () => {
	const flows = [flowOf('f1', [screenOf('s1')])];
	const project = withVariants({ widths: [1440, 390], themes: ['light'], languages: [] });
	const work = plan(flows, {
		project,
		captures: captured(flows, ['1440', '390']),
		links: { [key('f1', 's1')]: link('9:9') },
		placed: placements({ frames: { [key('f1', 's1')]: { '1440': placedFrame('1:1', sha('s1', '1440')) } } }),
	});

	assert.deepEqual(pictureIds(work!), [['s1/390']]);
	assert.equal(dataOfBatch(work!.batches[0]!.code).flows[0]?.screens[0]?.frames[0]?.designId, null);
	assert.equal(work!.batches[0]!.pictures[0]!.linked, false);
});

test('placementWork: no Figma page, or nothing changed, is null', () => {
	const flows = [flowOf('f1', [screenOf('s1')])];

	assert.equal(plan(flows, { project: projectOf({ figmaPage: null }) }), null);
	assert.equal(plan(flows, { project: projectOf({ figmaPage: 'not a link' }) }), null);
	assert.equal(
		plan(flows, {
			placed: placements({ frames: { [key('f1', 's1')]: { default: placedFrame('1:1', sha('s1')) } } }),
		}),
		null
	);
	assert.equal(plan([]), null);
});

test('placementWork: 61 pictures in one flow make two batches, a screen never split', () => {
	const many = flowOf(
		'f1',
		Array.from({ length: 61 }, (_, index) => screenOf(`s${index + 1}`))
	);
	const sizes = (work: PlacementWork | null) => work?.batches.map((batch) => batch.pictures.length);

	assert.deepEqual(sizes(plan([many])), [60, 1]);
	assert.equal(plan([many])?.total, 61);

	const three = flowOf(
		'f1',
		Array.from({ length: 30 }, (_, index) => screenOf(`s${index + 1}`))
	);
	const project = withVariants({ widths: [1440, 768, 390], themes: ['light'], languages: [] });
	const work = plan([three], { project, captures: captured([three], ['1440', '768', '390']) });

	assert.deepEqual(sizes(work), [60, 30]);
	for (const batch of work!.batches) {
		const perScreen = new Map<string, number>();

		for (const { ref } of batch.pictures) perScreen.set(ref.screenId, (perScreen.get(ref.screenId) ?? 0) + 1);
		assert.ok([...perScreen.values()].every((count) => count === 3));
	}
	// The second batch continues the same flow in the same section.
	assert.deepEqual(
		work!.batches.map((batch) => dataOfBatch(batch.code).flows.map((flow) => [flow.id, flow.screens.length])),
		[[['f1', 20]], [['f1', 10]]]
	);
});

test('placementWork: a batch holds whole flows when they fit, and the pictures follow the script order', () => {
	const flows = [
		flowOf(
			'f1',
			Array.from({ length: 40 }, (_, index) => screenOf(`a${index}`))
		),
		flowOf(
			'f2',
			Array.from({ length: 30 }, (_, index) => screenOf(`b${index}`))
		),
		flowOf('f3', [screenOf('c0')]),
	];
	const work = plan(flows);

	assert.deepEqual(
		work!.batches.map((batch) => batch.pictures.length),
		[40, 31]
	);
	assert.deepEqual(
		work!.batches.map((batch) => dataOfBatch(batch.code).flows.map((flow) => flow.id)),
		[['f1'], ['f2', 'f3']]
	);
	// The order of `upload_assets`' nodeIds is the order the script returns its frames.
	for (const batch of work!.batches) {
		const fromScript = dataOfBatch(batch.code).flows.flatMap((flow) =>
			flow.screens.flatMap((screen) => screen.frames.map((frame) => `${screen.id}/${frame.variant}`))
		);

		assert.deepEqual(
			batch.pictures.map((picture) => `${picture.ref.screenId}/${picture.variant}`),
			fromScript
		);
	}
});

test('placementWork: a batch ends before its script would pass 50,000 characters', () => {
	const flows = [
		flowOf(
			'f1',
			Array.from({ length: 30 }, (_, index) => ({ ...screenOf(`s${index}`), name: `${'long '.repeat(300)}${index}` }))
		),
	];
	const work = plan(flows);

	assert.ok(work!.batches.length > 1);
	for (const batch of work!.batches) assert.ok(batch.code.length <= 50_000);
	assert.equal(work!.total, 30);
	assert.equal(
		work!.batches.reduce((sum, batch) => sum + batch.pictures.length, 0),
		30
	);
});

test('placementWork: batches named from 1 in flow order', () => {
	const flows = [
		flowOf(
			'f1',
			Array.from({ length: 60 }, (_, index) => screenOf(`a${index}`))
		),
		flowOf(
			'f2',
			Array.from({ length: 60 }, (_, index) => screenOf(`b${index}`))
		),
		flowOf('f3', [screenOf('c0')]),
	];
	const work = plan(flows);

	assert.equal(batchName(2), 'flow-photographer batch 2');
	assert.deepEqual(
		work!.batches.map((batch) => batch.name),
		['flow-photographer batch 1', 'flow-photographer batch 2', 'flow-photographer batch 3']
	);
	assert.deepEqual(
		work!.batches.map((batch) => batch.pictures[0]?.ref.flowId),
		['f1', 'f2', 'f3']
	);
});

test('placementWork: a second flow with the same name gets a suffix, counted over the whole project', () => {
	const flows = [
		flowOf('f1', [screenOf('s1')], { name: 'Checkout' }),
		flowOf('f2', [screenOf('s2')], { name: 'Checkout' }),
		flowOf('f3', [screenOf('s3')], { name: 'Checkout' }),
		flowOf('f4', [screenOf('s4')], { name: 'Other' }),
	];
	const names = (work: PlacementWork | null) =>
		work!.batches.flatMap((batch) => dataOfBatch(batch.code).flows.map((flow) => [flow.id, flow.name]));

	assert.deepEqual(names(plan(flows)), [
		['f1', 'Checkout'],
		['f2', 'Checkout (2)'],
		['f3', 'Checkout (3)'],
		['f4', 'Other'],
	]);
	// A run for the third flow alone still names it (3): the names do not depend on the scope.
	assert.deepEqual(names(plan(flows, { scope: { kind: 'flows', flowIds: ['f3'] } })), [['f3', 'Checkout (3)']]);
});

test('placementWork: appSectionNames lists every project flow name, suffixed, in every batch', () => {
	const flows = [
		flowOf(
			'f1',
			Array.from({ length: 60 }, (_, index) => screenOf(`a${index}`)),
			{ name: 'Checkout' }
		),
		flowOf(
			'f2',
			Array.from({ length: 60 }, (_, index) => screenOf(`b${index}`)),
			{ name: 'Checkout' }
		),
		flowOf('f3', [screenOf('c0')], { name: 'Other' }),
		flowOf('f4', [screenOf('d0')], { name: 'Hidden', state: 'ignored' }),
	];
	const work = plan(flows, { scope: { kind: 'flows', flowIds: ['f1', 'f2'] } });

	assert.equal(work!.batches.length, 2);
	for (const batch of work!.batches) {
		assert.deepEqual(dataOfBatch(batch.code).appSectionNames, ['Checkout', 'Checkout (2)', 'Other', 'Hidden']);
	}
});

test('placementWork: a batch carries the data its code was built from', () => {
	const work = plan([flowOf('f1', [screenOf('a'), screenOf('b')])]);
	const [batch] = work?.batches ?? [];

	assert.ok(batch);
	assert.deepEqual(batch.data, dataOfBatch(batch.code));
});
