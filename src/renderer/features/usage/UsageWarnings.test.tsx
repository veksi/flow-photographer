import { act, screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { UsageLive, UsageWarning } from '../../../shared/types.ts';
import { renderWithApp } from '../../test/render.tsx';
import { UsageWarnings } from './UsageWarnings.tsx';

const runWarning = (overrides: Partial<UsageWarning> = {}): UsageWarning => ({
	id: 'run-1:run',
	kind: 'run',
	job: 'capture',
	projectId: 'alpha',
	text: 'Screenshots for Alpha has used 10% of your 5-hour limit.',
	...overrides,
});

const planWarning: UsageWarning = {
	id: 'plan:five:2026-12-03T17:00:00.000Z',
	kind: 'plan',
	job: null,
	projectId: null,
	text: 'Your Claude 5-hour limit is 80% used.',
};

const done = (job: UsageLive['job'], projectId = 'alpha'): UsageLive => ({
	runId: 'run-1',
	job,
	projectId,
	tokens: 1000,
	share: 10,
	plan: null,
	done: true,
});

const item = async (text: string) => within((await screen.findByText(text)).closest('li') as HTMLElement);

test('shows nothing without a warning', () => {
	renderWithApp(<UsageWarnings />);

	expect(screen.queryByRole('list')).not.toBeInTheDocument();
});

test('Cancel on a run warning cancels the capture', async () => {
	const { bridge, user } = renderWithApp(<UsageWarnings />);

	await act(async () => bridge.emitUsageWarning(runWarning()));
	await user.click(
		(await item('Screenshots for Alpha has used 10% of your 5-hour limit.')).getByRole('button', { name: 'Cancel' })
	);

	expect(bridge.cancelCapture).toHaveBeenCalledOnce();
	expect(bridge.cancelScan).not.toHaveBeenCalled();
	expect(bridge.cancelDesignReview).not.toHaveBeenCalled();
});

test('Cancel cancels the scan or the comparison the warning is about', async () => {
	const { bridge, user } = renderWithApp(<UsageWarnings />);

	await act(async () => bridge.emitUsageWarning(runWarning({ id: 'run-2:run', job: 'scan', text: 'Scan warning.' })));
	await act(async () =>
		bridge.emitUsageWarning(runWarning({ id: 'run-3:run', job: 'review', text: 'Comparison warning.' }))
	);
	await user.click((await item('Scan warning.')).getByRole('button', { name: 'Cancel' }));

	expect(bridge.cancelScan).toHaveBeenCalledOnce();
	expect(bridge.cancelDesignReview).not.toHaveBeenCalled();

	await user.click((await item('Comparison warning.')).getByRole('button', { name: 'Cancel' }));

	expect(bridge.cancelDesignReview).toHaveBeenCalledOnce();
	expect(bridge.cancelCapture).not.toHaveBeenCalled();
});

test('Dismiss removes it', async () => {
	const { bridge, user } = renderWithApp(<UsageWarnings />);

	await act(async () => bridge.emitUsageWarning(runWarning()));
	await act(async () => bridge.emitUsageWarning(planWarning));
	await user.click((await item('Your Claude 5-hour limit is 80% used.')).getByRole('button', { name: 'Dismiss' }));

	await waitFor(() => expect(screen.queryByText('Your Claude 5-hour limit is 80% used.')).not.toBeInTheDocument());
	expect(screen.getByText('Screenshots for Alpha has used 10% of your 5-hour limit.')).toBeInTheDocument();
});

test('only a run warning has Cancel', async () => {
	const { bridge } = renderWithApp(<UsageWarnings />);
	const stopped = runWarning({ id: 'run-1:stopped', kind: 'stopped', text: 'Stopped.' });

	await act(async () => bridge.emitUsageWarning(planWarning));
	await act(async () => bridge.emitUsageWarning(stopped));

	expect(await screen.findAllByRole('button', { name: 'Dismiss' })).toHaveLength(2);
	expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
});

test('a warning that comes twice is listed once', async () => {
	const { bridge } = renderWithApp(<UsageWarnings />);

	await act(async () => bridge.emitUsageWarning(planWarning));
	await act(async () => bridge.emitUsageWarning(planWarning));
	await act(async () => bridge.emitUsageWarning(runWarning()));

	await screen.findByText('Screenshots for Alpha has used 10% of your 5-hour limit.');
	expect(screen.getAllByRole('status')).toHaveLength(2);
});

test("a run's warning goes when the run ends, so its Cancel can't cancel a later run; the stop notice stays", async () => {
	const { bridge } = renderWithApp(<UsageWarnings />);
	const stopped = runWarning({ id: 'run-1:stopped', kind: 'stopped', text: 'Stopped.' });

	await act(async () => bridge.emitUsageWarning(runWarning()));
	await act(async () =>
		bridge.emitUsageWarning(runWarning({ id: 'run-9:run', projectId: 'beta', text: 'Beta warning.' }))
	);
	await act(async () => bridge.emitUsageWarning(stopped));
	await act(async () => bridge.emitUsage(done('scan')));

	expect(await screen.findByText('Stopped.')).toBeInTheDocument();
	expect(screen.getByText('Screenshots for Alpha has used 10% of your 5-hour limit.')).toBeInTheDocument();

	await act(async () => bridge.emitUsage(done('capture')));

	await waitFor(() =>
		expect(screen.queryByText('Screenshots for Alpha has used 10% of your 5-hour limit.')).not.toBeInTheDocument()
	);
	expect(screen.getByText('Beta warning.')).toBeInTheDocument();
	expect(screen.getByText('Stopped.')).toBeInTheDocument();
});

test('Cancel on a Figma warning stops the placement of its project, not the capture', async () => {
	const { bridge, user } = renderWithApp(<UsageWarnings />);

	await act(async () => bridge.emitUsageWarning(runWarning({ id: 'run-4:run', job: 'figma', text: 'Figma warning.' })));
	await user.click((await item('Figma warning.')).getByRole('button', { name: 'Cancel' }));

	expect(bridge.cancelFigmaPlacement).toHaveBeenCalledExactlyOnceWith('alpha');
	expect(bridge.cancelCapture).not.toHaveBeenCalled();
});
