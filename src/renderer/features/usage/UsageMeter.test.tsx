import { act, screen, waitFor } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { UsageLive } from '../../../shared/types.ts';
import { renderWithApp } from '../../test/render.tsx';
import { UsageMeter } from './UsageMeter.tsx';

const live = (overrides: Partial<UsageLive> = {}): UsageLive => ({
	runId: 'run-1',
	job: 'capture',
	projectId: 'alpha',
	tokens: 1_200_000,
	share: 6.2,
	plan: null,
	done: false,
	...overrides,
});

test('shows tokens and share while running', async () => {
	const { bridge } = renderWithApp(<UsageMeter job="capture" projectId="alpha" />);

	expect(screen.queryByText(/tokens/)).not.toBeInTheDocument();

	await act(async () => bridge.emitUsage(live()));

	expect(await screen.findByText('1.2M tokens · 6% of 5-hour limit')).toBeInTheDocument();

	await act(async () => bridge.emitUsage(live({ tokens: 1_340_000, share: 7.6 })));

	expect(await screen.findByText('1.3M tokens · 8% of 5-hour limit')).toBeInTheDocument();
});

test('shows tokens only when Claude reports no plan numbers', async () => {
	const { bridge } = renderWithApp(<UsageMeter job="capture" projectId="alpha" />);

	await act(async () => bridge.emitUsage(live({ tokens: 12_400, share: null })));

	expect(await screen.findByText('12.4k tokens')).toBeInTheDocument();
});

test('hides when done', async () => {
	const { bridge } = renderWithApp(<UsageMeter job="capture" projectId="alpha" />);

	await act(async () => bridge.emitUsage(live()));
	await screen.findByText(/tokens/);
	await act(async () => bridge.emitUsage(live({ done: true })));

	await waitFor(() => expect(screen.queryByText(/tokens/)).not.toBeInTheDocument());
});

test("another job's or another project's run is not shown", async () => {
	const { bridge } = renderWithApp(<UsageMeter job="capture" projectId="alpha" />);

	await act(async () => bridge.emitUsage(live({ job: 'scan' })));
	await act(async () => bridge.emitUsage(live({ projectId: 'beta' })));
	await act(async () => bridge.emitUsage(live({ tokens: 950, share: null })));

	// Its own run's event has landed, so the two before it had their chance to show.
	expect(await screen.findByText('950 tokens')).toBeInTheDocument();
	expect(screen.getAllByText(/tokens/)).toHaveLength(1);
});
