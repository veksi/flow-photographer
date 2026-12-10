import type { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import type { CaptureEntry, CaptureRecord, Flow, FlowList, Project, Screen } from '../../../shared/types.ts';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import { createQueryClient, keys, projectQueryKeys } from '../../lib/queries.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { emptyFilter, type FlowFilter } from './flowFilter.ts';
import { useFlowsView } from './useFlowsView.ts';

const screenOf = (id: string): Screen => ({
	id,
	name: id,
	kind: 'page',
	origin: 'scan',
	edited: false,
	missing: false,
	deleted: false,
});

const flowOf = (id: string, screens: string[]): Flow => ({
	id,
	name: id,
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
	screens: screens.map(screenOf),
});

const list: FlowList = {
	scannedAt: null,
	dismissed: [],
	conflicts: [],
	resolved: [],
	sharedFiles: [],
	flows: [flowOf('a', ['a0', 'a1']), flowOf('b', ['b0', 'b1'])],
};

const entry = { compare: { result: 'same' } } as CaptureEntry;

const captured = (...keysCaptured: string[]): CaptureRecord => ({
	version: 1,
	lastRun: null,
	screens: Object.fromEntries(keysCaptured.map((key) => [key, { captures: { default: entry }, last: null }])),
});

const oneCaptured = captured(screenStoreKey('a', 'a0'));

function Probe({ project, filters = [] }: { project: Project; filters?: Partial<FlowFilter>[] }) {
	const view = useFlowsView(project);

	return (
		<div>
			<p>refs {view.refs.length}</p>
			<p>matches {view.matches.length}</p>
			<p>total {view.total}</p>
			<p>figma [{view.filter.figma.join()}]</p>
			<p>kind [{view.filter.kind.join()}]</p>
			<p>{view.filtering ? 'filtering' : 'not filtering'}</p>
			{filters.map((filter) => (
				<button key={JSON.stringify(filter)} onClick={() => view.setFilter({ ...emptyFilter, ...filter })}>
					Set {JSON.stringify(filter)}
				</button>
			))}
		</div>
	);
}

const bridge = () =>
	fakeBridge({
		getFlows: vi.fn(async () => list),
		getCaptures: vi.fn(async () => oneCaptured),
	});

const alpha = projectFixture({ id: 'alpha', figmaPage: 'Page 1' });

function renderProbe(client: QueryClient, project: Project, filters?: Partial<FlowFilter>[]) {
	return renderWithApp(<Probe project={project} filters={filters} />, { client, bridge: bridge() });
}

test('useFlowsView: the filter is kept per project in the query cache', async () => {
	const client = createQueryClient();
	const state = { kind: ['state' as const] };
	const first = renderProbe(client, alpha, [state]);

	await first.user.click(screen.getByRole('button', { name: /Set/ }));
	expect(screen.getByText('kind [state]')).toBeInTheDocument();
	first.unmount();

	const beta = renderProbe(client, projectFixture({ id: 'beta' }));

	expect(screen.getByText('not filtering')).toBeInTheDocument();
	beta.unmount();

	renderProbe(client, alpha);

	expect(screen.getByText('kind [state]')).toBeInTheDocument();
	expect(screen.getByText('filtering')).toBeInTheDocument();
});

test('useFlowsView: deleting the project drops its filter', async () => {
	const client = createQueryClient();
	const { user } = renderProbe(client, alpha, [{ kind: ['state'] }]);

	await user.click(screen.getByRole('button', { name: /Set/ }));

	expect(client.getQueryData(keys.flowsFilter('alpha'))).toMatchObject({ kind: ['state'] });
	expect(projectQueryKeys('alpha')).toContainEqual(keys.flowsFilter('alpha'));
});

test('useFlowsView: a Figma choice is dropped when the project has no Figma page', async () => {
	const client = createQueryClient();
	const first = renderProbe(client, alpha, [{ figma: ['placed'] }]);

	await first.user.click(screen.getByRole('button', { name: /Set/ }));
	expect(screen.getByText('figma [placed]')).toBeInTheDocument();
	first.unmount();

	renderProbe(client, projectFixture({ id: 'alpha', figmaPage: null }));

	await waitFor(() => expect(screen.getByText('matches 2')).toBeInTheDocument());
	expect(screen.getByText('figma []')).toBeInTheDocument();
	expect(screen.getByText('not filtering')).toBeInTheDocument();
	expect(screen.getByText('refs 4')).toBeInTheDocument();
});

test('useFlowsView: refs and total follow the records', async () => {
	const client = createQueryClient();
	const { user } = renderProbe(client, alpha, [{ shots: ['none'] }]);

	await user.click(screen.getByRole('button', { name: /Set/ }));

	await waitFor(() => expect(screen.getByText('refs 3')).toBeInTheDocument());
	expect(screen.getByText('matches 2')).toBeInTheDocument();
	expect(screen.getByText('total 2')).toBeInTheDocument();

	act(() => {
		client.setQueryData(
			keys.captures('alpha'),
			captured(
				screenStoreKey('a', 'a0'),
				screenStoreKey('a', 'a1'),
				screenStoreKey('b', 'b0'),
				screenStoreKey('b', 'b1')
			)
		);
	});

	await waitFor(() => expect(screen.getByText('refs 0')).toBeInTheDocument());
});
