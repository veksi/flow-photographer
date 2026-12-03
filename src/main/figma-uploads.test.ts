import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isUploadAddress, postPng, uploadHost, uploadTargets } from './figma-uploads.ts';
import { uploadsText } from './testing/streams.ts';

const address = (n: number) =>
	`https://${uploadHost}/mcp/upload/00000000-0000-4000-8000-00000000000${n}/submit?scaleMode=FILL`;

test('uploadTargets: reads each address with its node', () => {
	assert.deepEqual(
		uploadTargets(
			uploadsText([
				{ url: address(1), nodeId: '1:2' },
				{ url: address(2), nodeId: '3:4' },
			])
		),
		[
			{ url: address(1), nodeId: '1:2' },
			{ url: address(2), nodeId: '3:4' },
		]
	);
});

test('uploadTargets: an entry without its node or address is left out', () => {
	const text = JSON.stringify({
		uploads: [
			{ submitUrl: address(1) },
			{ targetNodeId: '1:2' },
			{ submitUrl: address(2), targetNodeId: 7 },
			'text',
			null,
			{ submitUrl: address(3), targetNodeId: '5:6' },
		],
	});

	assert.deepEqual(uploadTargets(text), [{ url: address(3), nodeId: '5:6' }]);
});

test('uploadTargets: anything but the uploads shape gives null', () => {
	for (const text of ['not json', '', '[]', '{}', '{"uploads":"x"}', 'null', 'Code executed with no return value.'])
		assert.equal(uploadTargets(text), null);
	assert.deepEqual(uploadTargets(uploadsText([])), []);
});

test('isUploadAddress: only https on the pinned host', () => {
	assert.equal(isUploadAddress(address(1)), true);
	for (const url of [
		'http://' + uploadHost + '/mcp/upload/x',
		'https://evil.example/mcp/upload/x',
		`https://${uploadHost}.evil.example/mcp/upload/x`,
		`https://u:p@${uploadHost}/mcp/upload/x`,
		`https://u@${uploadHost}/mcp/upload/x`,
		`https://${uploadHost}:8443/mcp/upload/x`,
		`https://${uploadHost}/other/path`,
		`https://${uploadHost}/mcp/uploads/x`,
		`https://${uploadHost}/`,
		'not a url',
		'',
	])
		assert.equal(isUploadAddress(url), false, url);
});

test('isUploadAddress: a right host with a wrong path is refused', () => {
	assert.equal(isUploadAddress(`https://${uploadHost}/x`), false);
	assert.equal(isUploadAddress(`https://${uploadHost}/mcp/upload`), false);
});

test('isUploadAddress: another host can be given', () => {
	assert.equal(isUploadAddress('https://upload.example/mcp/upload/a', 'upload.example'), true);
	assert.equal(isUploadAddress(address(1), 'upload.example'), false);
});

function fakeFetch(statuses: (number | Error)[]) {
	const calls: { url: string; init: RequestInit }[] = [];
	const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
		calls.push({ url: String(url), init: init ?? {} });
		const next = statuses[calls.length - 1] ?? 500;

		if (next instanceof Error) throw next;

		return new Response('{}', { status: next });
	}) as typeof fetch;

	return { fetchFn, calls };
}

const bytes = new Uint8Array([137, 80, 78, 71]);

test('postPng: posts the bytes as image/png and is true on 2xx', async () => {
	const { fetchFn, calls } = fakeFetch([200]);
	const signal = new AbortController().signal;

	assert.equal(await postPng(fetchFn)(address(1), bytes, signal), true);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, address(1));
	assert.equal(calls[0].init.method, 'POST');
	assert.deepEqual(calls[0].init.headers, { 'Content-Type': 'image/png' });
	assert.equal(calls[0].init.body, bytes);
	assert.equal(calls[0].init.signal, signal);
});

test('postPng: never follows a redirect, so the picture goes only to the address checked', async () => {
	const { fetchFn, calls } = fakeFetch([200]);

	await postPng(fetchFn)(address(1), bytes, new AbortController().signal);

	assert.equal(calls[0].init.redirect, 'error');
});

test('postPng: a failed POST is retried once', async () => {
	const { fetchFn, calls } = fakeFetch([500, 200]);

	assert.equal(await postPng(fetchFn)(address(1), bytes, new AbortController().signal), true);
	assert.equal(calls.length, 2);
});

test('postPng: a network error is retried once', async () => {
	const { fetchFn, calls } = fakeFetch([new Error('offline'), 201]);

	assert.equal(await postPng(fetchFn)(address(1), bytes, new AbortController().signal), true);
	assert.equal(calls.length, 2);
});

test('postPng: two failures give false', async () => {
	const { fetchFn, calls } = fakeFetch([500, new Error('offline'), 200]);

	assert.equal(await postPng(fetchFn)(address(1), bytes, new AbortController().signal), false);
	assert.equal(calls.length, 2);
});

test('postPng: no retry once the signal aborted', async () => {
	const { fetchFn, calls } = fakeFetch([500, 200]);
	const controller = new AbortController();
	const aborting = (async (url: string | URL | Request, init?: RequestInit) => {
		const response = await fetchFn(url, init);

		controller.abort();

		return response;
	}) as typeof fetch;

	assert.equal(await postPng(aborting)(address(1), bytes, controller.signal), false);
	assert.equal(calls.length, 1);

	const { fetchFn: second, calls: secondCalls } = fakeFetch([200]);
	assert.equal(await postPng(second)(address(1), bytes, controller.signal), false);
	assert.equal(secondCalls.length, 0);
});
