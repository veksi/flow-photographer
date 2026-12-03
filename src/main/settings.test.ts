import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { AppSettings } from '../shared/types.ts';
import { defaultSettings } from '../shared/settings-defaults.ts';
import { createSettingsStore, readSettings, settingsErrors } from './settings.ts';

const tempDir = () => mkdtemp(path.join(tmpdir(), 'flow-settings-'));

const changed: AppSettings = {
	version: 1,
	models: { scan: 'opus', capture: 'haiku', explain: 'sonnet', review: 'opus', figma: 'opus' },
	opusRetry: false,
	warnRunPercent: 5,
	warnPlanPercent: 70,
	stopRunPercent: 25,
	stopEnabled: false,
};

test('the default settings', () => {
	assert.deepEqual(defaultSettings, {
		version: 1,
		models: { scan: 'sonnet', capture: 'sonnet', explain: 'haiku', review: 'sonnet', figma: 'haiku' },
		opusRetry: true,
		warnRunPercent: 10,
		warnPlanPercent: 80,
		stopRunPercent: 40,
		stopEnabled: true,
	});
	assert.deepEqual(settingsErrors(defaultSettings), {});
});

test('get returns the defaults when settings.json is missing', async () => {
	const store = createSettingsStore({ dataDir: await tempDir() });

	assert.deepEqual(await store.get(), defaultSettings);
});

test('readSettings keeps good fields and falls back one by one', () => {
	const read = readSettings({
		models: { scan: 'opus', capture: 'gpt' },
		warnRunPercent: 150,
		stopEnabled: false,
		warnPlanPercent: 'x',
	});

	assert.equal(read.models.scan, 'opus');
	assert.equal(read.models.capture, 'sonnet');
	assert.equal(read.models.explain, 'haiku');
	assert.equal(read.warnRunPercent, 10);
	assert.equal(read.stopEnabled, false);
	assert.equal(read.warnPlanPercent, 80);
	assert.equal(read.opusRetry, true);
	assert.equal(read.version, 1);
});

test('readSettings reads anything that is not settings as the defaults', () => {
	for (const raw of [null, undefined, 'sonnet', 42, [], { models: 'opus' }, { models: null, opusRetry: 'yes' }]) {
		assert.deepEqual(readSettings(raw), defaultSettings, JSON.stringify(raw));
	}
	assert.equal(readSettings({ warnRunPercent: 12.5 }).warnRunPercent, 10);
	assert.equal(readSettings({ warnRunPercent: 0 }).warnRunPercent, 10);
	assert.notEqual(readSettings({}).models, defaultSettings.models, 'each read gives its own copy');
});

test('readSettings falls back to default stop and warn when the stop is not above the run warning', () => {
	const read = readSettings({ warnRunPercent: 50, stopRunPercent: 40 });

	assert.equal(read.warnRunPercent, 10);
	assert.equal(read.stopRunPercent, 40);
	assert.equal(readSettings({ warnRunPercent: 30, stopRunPercent: 30 }).warnRunPercent, 10);
	assert.deepEqual(
		[readSettings({ warnRunPercent: 30, stopRunPercent: 31 })].map((s) => [s.warnRunPercent, s.stopRunPercent]),
		[[30, 31]]
	);
});

test('readSettings survives broken JSON', async () => {
	const dataDir = await tempDir();

	await writeFile(path.join(dataDir, 'settings.json'), '{');

	assert.deepEqual(await createSettingsStore({ dataDir }).get(), defaultSettings);
});

test('save refuses a stop at or below the run warning', async () => {
	const dataDir = await tempDir();
	const store = createSettingsStore({ dataDir });

	await store.save(changed);

	const before = await readFile(path.join(dataDir, 'settings.json'), 'utf8');

	for (const stopRunPercent of [20, 19]) {
		const result = await store.save({ ...defaultSettings, warnRunPercent: 20, stopRunPercent });

		assert.equal(result.ok, false);
		assert.equal(!result.ok && result.errors.stopRunPercent, 'Stop must be above the run warning.');
	}
	assert.equal(await readFile(path.join(dataDir, 'settings.json'), 'utf8'), before);
});

test('save refuses percentages outside 1 to 100', async () => {
	const store = createSettingsStore({ dataDir: await tempDir() });
	const result = await store.save({ ...defaultSettings, warnPlanPercent: 101, warnRunPercent: 0 });

	assert.equal(result.ok, false);
	assert.equal(!result.ok && result.errors.warnPlanPercent, 'Use a whole number from 1 to 100.');
	assert.equal(!result.ok && result.errors.warnRunPercent, 'Use a whole number from 1 to 100.');
	assert.deepEqual(await store.get(), defaultSettings);
});

test('save writes and get reads back', async () => {
	const dataDir = await tempDir();
	const store = createSettingsStore({ dataDir });
	const result = await store.save(changed);

	assert.deepEqual(result, { ok: true, settings: changed });
	assert.deepEqual(await store.get(), changed);
	assert.deepEqual(await createSettingsStore({ dataDir }).get(), changed);
	assert.deepEqual(JSON.parse(await readFile(path.join(dataDir, 'settings.json'), 'utf8')), changed);
});

test('a settings file without the figma job reads Haiku for it', async () => {
	const dataDir = await tempDir();
	const models = { scan: 'opus', capture: 'opus', explain: 'opus', review: 'opus' };
	await writeFile(path.join(dataDir, 'settings.json'), JSON.stringify({ ...changed, models }));

	const read = await createSettingsStore({ dataDir }).get();

	assert.equal(read.models.figma, 'haiku');
	assert.equal(read.models.scan, 'opus');
});
