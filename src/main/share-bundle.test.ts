import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildBundle } from './share-bundle.ts';
import { now, sampleBook, sampleDesign, sampleList, sampleProject } from './testing/share.ts';

test('the bundle holds the project setup', () => {
	const project = sampleProject();
	const list = sampleList();
	const bundle = buildBundle({ project, list, book: sampleBook(), design: sampleDesign(), now });

	assert.equal(bundle.format, 'flow-photographer');
	assert.equal(bundle.version, 1);
	assert.equal(bundle.exportedAt, now);
	assert.deepEqual(bundle.project, {
		id: project.id,
		name: 'Shop',
		testAddress: 'https://shop.example.com',
		figmaPage: project.figmaPage,
		stacks: ['react'],
		variants: project.variants,
		masking: project.masking,
		allowedWritePaths: ['/api/search'],
	});
	assert.deepEqual(bundle.flows, {
		flows: list.flows,
		sharedFiles: ['src/styles.css'],
		dismissed: ['old-flow'],
		resolved: ['["flow","/legacy"]'],
	});
	assert.deepEqual(bundle.recipes, sampleBook().screens);
	assert.deepEqual(bundle.designLinks, sampleDesign().links);
});

test('nothing private is in it', () => {
	const project = { ...sampleProject(), token: 'private-token' };
	const list = sampleList();
	const withToken = { ...list.flows[0], token: 'private-token' };
	const bundle = buildBundle({
		project,
		list: { ...list, flows: [withToken, ...list.flows.slice(1)] },
		book: sampleBook(),
		design: sampleDesign(),
		now,
	});
	const text = JSON.stringify(bundle);

	for (const value of [
		'private-origin.example.com',
		'/Users/jane/private-app',
		'/Users/jane/private-e2e',
		'/Users/jane/private-shots',
		'private-conflict-reason',
		'2026-11-29T08:00:00.000Z',
		'private-review-summary',
		'private-token',
	]) {
		assert.ok(!text.includes(value), value);
	}
	for (const key of [
		'session',
		'appRepo',
		'e2eRepo',
		'screenshotFolder',
		'allowFormSubmit',
		'conflicts',
		'scannedAt',
		'reviews',
		'token',
	]) {
		assert.ok(!text.includes(`"${key}"`), key);
	}
});
