import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { detectors } from '../../shared/types.ts';
import type { Detector } from '../../shared/types.ts';
import { readRunSettings, writeRunSettings } from './run-dir.ts';
import type { RunSettings } from './run-dir.ts';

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
