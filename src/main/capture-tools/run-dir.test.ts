import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { detectors } from '../../shared/types.ts';
import type { Detector, MaskReport } from '../../shared/types.ts';
import { capturedOtherPng, readRunOutput, readRunSettings, writeCapture, writeRunSettings } from './run-dir.ts';
import type { CapturedScreen, RunSettings } from './run-dir.ts';

const settings: RunSettings = {
	flow: { id: 'offers', name: 'Offers', start: '/offers', usesSession: false },
	screens: [{ id: 'new-offer', name: 'New offer', kind: 'page' }],
	variant: { name: 'default', width: 1440, theme: 'light', language: null },
	masking: {
		detectors: Object.fromEntries(detectors.map((detector) => [detector, true])) as Record<Detector, boolean>,
		selectors: [],
	},
	allowFormSubmit: false,
	allowedWritePaths: [],
	stepBudget: 40,
	visible: true,
	handWaitMs: 600_000,
	variants: [{ name: 'default', width: 1440, theme: 'light', language: null }],
	recipes: {},
};

async function runFolder(t: TestContext): Promise<string> {
	const runDir = await mkdtemp(path.join(tmpdir(), 'run-dir-test-'));

	t.after(() => rm(runDir, { recursive: true, force: true }));

	return runDir;
}

test('run settings are read back as written, with visible and the wait limit', async (t) => {
	const runDir = await runFolder(t);

	await writeRunSettings(runDir, settings);

	assert.deepEqual(await readRunSettings(runDir), settings);
});

test('run settings without a boolean visible or a whole positive wait limit are refused', async (t) => {
	const runDir = await runFolder(t);

	await writeRunSettings(runDir, settings);

	const written = JSON.parse(await readFile(path.join(runDir, 'settings.json'), 'utf8')) as Record<string, unknown>;
	const broken = [
		{ ...written, visible: 'true' },
		{ ...written, visible: undefined },
		{ ...written, handWaitMs: '600000' },
		{ ...written, handWaitMs: 0 },
		{ ...written, handWaitMs: 1.5 },
		{ ...written, handWaitMs: undefined },
	];

	for (const value of broken) {
		await writeFile(path.join(runDir, 'settings.json'), JSON.stringify(value));
		await assert.rejects(readRunSettings(runDir), /not valid/, JSON.stringify(value));
	}
});

test('settings without variants or recipes are not valid', async (t) => {
	const runDir = await runFolder(t);

	await writeRunSettings(runDir, settings);

	const written = JSON.parse(await readFile(path.join(runDir, 'settings.json'), 'utf8')) as Record<string, unknown>;
	const broken = [
		{ ...written, variants: undefined },
		{ ...written, variants: [] },
		{ ...written, variants: [{ name: 'x', width: 'wide', theme: 'light', language: null }] },
		{ ...written, recipes: undefined },
		{ ...written, recipes: { offers: { steps: [{ do: 'open', value: 'offers' }], end: settings.recipes } } },
	];

	for (const value of broken) {
		await writeFile(path.join(runDir, 'settings.json'), JSON.stringify(value));
		await assert.rejects(readRunSettings(runDir), /not valid/, JSON.stringify(value));
	}

	const recipes = {
		'new-offer': {
			steps: [{ do: 'open', value: '/offers' }],
			end: { path: '/offers', status: 200, heading: 'offers' },
		},
	};

	await writeRunSettings(runDir, { ...settings, recipes } as RunSettings);
	assert.deepEqual((await readRunSettings(runDir)).recipes, recipes);
});

const report: MaskReport = {
	counts: { card: 0, email: 0, iban: 0, phone: 0, secret: 0 },
	selectors: {},
	invalid: [],
	areas: [],
};
const capturedOf = (others: CapturedScreen['others']): CapturedScreen =>
	({
		screenId: 'new-offer',
		index: 0,
		at: '2026-12-10T10:00:00.000Z',
		recipe: {
			steps: [],
			end: { path: '/offers', status: 200, heading: 'offers' },
			language: null,
			savedAt: '2026-12-10T10:00:00.000Z',
			broken: null,
		},
		report,
		others,
	}) as unknown as CapturedScreen;

test('a capture with others is read back with them, and one whose PNG is missing without it', async (t) => {
	const runDir = await runFolder(t);

	await writeRunSettings(runDir, settings);

	const others = [
		{ variant: 'narrow', report },
		{ variant: 'dark', report },
		{ variant: 'wide', report },
	];
	const pictures = ['one', 'two', 'three'];

	await writeCapture(
		runDir,
		capturedOf(others),
		Buffer.from('main'),
		pictures.map((text) => Buffer.from(text))
	);
	assert.deepEqual((await readRunOutput(runDir)).captured[0]?.others, others);

	// A picture that is missing ends the list there: each entry kept still names its own file by its place.
	await rm(capturedOtherPng(runDir, 0, 2));

	const kept = (await readRunOutput(runDir)).captured[0]?.others ?? [];

	assert.deepEqual(kept, [others[0]]);

	for (const [position] of kept.entries()) {
		assert.equal((await readFile(capturedOtherPng(runDir, 0, position + 1))).toString(), pictures[position]);
	}
});

test('a capture record from before others reads with an empty list', async (t) => {
	const runDir = await runFolder(t);

	await writeRunSettings(runDir, settings);
	await writeCapture(runDir, capturedOf([]), Buffer.from('main'));

	const file = path.join(runDir, 'captures', '0.json');
	const record = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;

	delete record['others'];
	await writeFile(file, JSON.stringify(record));

	assert.deepEqual((await readRunOutput(runDir)).captured[0]?.others, []);
});
