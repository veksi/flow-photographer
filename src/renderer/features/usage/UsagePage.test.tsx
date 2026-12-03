import { screen, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { ModelTokens, PlanUsage, UsageReport } from '../../../shared/types.ts';
import { emptyUsage, fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { UsagePage } from './UsagePage.tsx';

const minute = 60_000;
const hour = 60 * minute;
const from = (ms: number) => new Date(Date.now() + ms).toISOString();

const used = (input: number, output: number, costUsd: number): ModelTokens => ({
	input,
	output,
	cacheCreate: 0,
	cacheRead: 0,
	costUsd,
});

const plan = (): PlanUsage => ({
	fiveHour: { utilization: 0.62, resetsAt: from(3 * hour) },
	sevenDay: { utilization: 0.18, resetsAt: from(4 * 24 * hour) },
	status: 'allowed',
	at: from(-5 * minute),
});

/** A week with a capture on two models for Alpha and a stopped scan for a project that is gone. */
function report(days: 7 | 30 = 7): UsageReport {
	return {
		days,
		plan: plan(),
		byJob: {
			scan: { runs: 1, tokens: 12_400, costUsd: 0.05 },
			capture: { runs: 1, tokens: 1_200_000, costUsd: 0.84 },
			review: { runs: 0, tokens: 0, costUsd: 0 },
		},
		byProject: [
			{ projectId: 'alpha', totals: { runs: 1, tokens: 1_200_000, costUsd: 0.84 } },
			{ projectId: 'gone', totals: { runs: 1, tokens: 12_400, costUsd: 0.05 } },
		],
		byModel: {
			sonnet: { runs: 2, tokens: 1_012_400, costUsd: 0.6 },
			opus: { runs: 1, tokens: 200_000, costUsd: 0.29 },
		},
		runs: [
			{
				at: from(-10 * minute),
				job: 'capture',
				projectId: 'alpha',
				models: { opus: used(150_000, 50_000, 0.29), sonnet: used(900_000, 100_000, 0.55) },
				turns: 38,
				durationMs: 240_000,
				planStart: null,
				planEnd: null,
				outcome: 'done',
				share: 6.2,
			},
			{
				at: from(-3 * hour),
				job: 'scan',
				projectId: 'gone',
				models: { sonnet: used(12_000, 400, 0.05) },
				turns: 4,
				durationMs: 30_000,
				planStart: null,
				planEnd: null,
				outcome: 'stopped',
				share: null,
			},
		],
	};
}

const withUsage = (usage: (days: 7 | 30) => UsageReport) =>
	fakeBridge({
		getUsage: vi.fn(async (days: 7 | 30) => usage(days)),
		listProjects: vi.fn(async () => ({ projects: [projectFixture({ id: 'alpha', name: 'Alpha' })], notice: null })),
	});

const section = (name: string) => within(screen.getByRole('region', { name }));

describe('UsagePage', () => {
	test('shows the plan bars with their times', async () => {
		renderWithApp(<UsagePage />, { bridge: withUsage(report) });

		const five = await screen.findByRole('meter', { name: '5-hour limit' });
		const week = screen.getByRole('meter', { name: 'Weekly limit' });

		expect(screen.getByRole('heading', { level: 1, name: 'Usage' })).toBeInTheDocument();
		expect(five).toHaveAttribute('aria-valuenow', '62');
		expect(five).toHaveAccessibleDescription('as of 5 min ago · resets in 3 h');
		expect(five.firstElementChild).toHaveStyle({ width: '62%' });
		expect(week).toHaveAttribute('aria-valuenow', '18');
		expect(week).toHaveAccessibleDescription('as of 5 min ago · resets in 4 days');
		expect(screen.getByText('62%')).toBeInTheDocument();
		expect(screen.getByText('18%')).toBeInTheDocument();
		expect(screen.queryByText('No run has reported your plan usage yet.')).not.toBeInTheDocument();
	});

	test('a limit that has reset since it was reported shows no number', async () => {
		const stale = (): UsageReport => ({
			...report(),
			plan: { ...plan(), fiveHour: { utilization: 0.62, resetsAt: from(-2 * hour) }, at: from(-6 * hour) },
		});

		renderWithApp(<UsagePage />, { bridge: withUsage(stale) });

		const five = await screen.findByRole('meter', { name: '5-hour limit' });

		expect(five).toHaveAttribute('aria-valuenow', '0');
		expect(five).toHaveAccessibleDescription('as of 6 h ago · reset 2 h ago');
		expect(five.firstElementChild).toHaveStyle({ width: '0%' });
		expect(screen.queryByText('62%')).not.toBeInTheDocument();
		expect(screen.getByRole('meter', { name: 'Weekly limit' })).toHaveAttribute('aria-valuenow', '18');
	});

	test('shows the note when there is no plan', async () => {
		renderWithApp(<UsagePage />, { bridge: withUsage(emptyUsage) });

		expect(await screen.findByText('No run has reported your plan usage yet.')).toBeInTheDocument();
		expect(screen.queryByRole('meter')).not.toBeInTheDocument();
		expect(screen.getByText('No Claude runs in this period.')).toBeInTheDocument();
	});

	test('a plan with only one limit shows that one', async () => {
		renderWithApp(<UsagePage />, {
			bridge: withUsage(() => ({ ...report(), plan: { ...plan(), sevenDay: null } })),
		});

		expect(await screen.findByRole('meter', { name: '5-hour limit' })).toBeInTheDocument();
		expect(screen.queryByRole('meter', { name: 'Weekly limit' })).not.toBeInTheDocument();
	});

	test('switches to 30 days', async () => {
		const { user, bridge } = renderWithApp(<UsagePage />, {
			bridge: withUsage((days) => (days === 30 ? report(30) : emptyUsage(7))),
		});
		const period = within(await screen.findByRole('radiogroup', { name: 'Period' }));

		expect(period.getByRole('radio', { name: 'Last 7 days' })).toBeChecked();
		expect(bridge.getUsage).toHaveBeenCalledWith(7);

		await user.click(period.getByRole('radio', { name: 'Last 30 days' }));

		expect(await screen.findByRole('meter', { name: '5-hour limit' })).toBeInTheDocument();
		expect(bridge.getUsage).toHaveBeenLastCalledWith(30);
		expect(period.getByRole('radio', { name: 'Last 30 days' })).toBeChecked();
	});

	test('totals by job, by project and by model, with a deleted project named so', async () => {
		renderWithApp(<UsagePage />, { bridge: withUsage(report) });

		await screen.findAllByText('Alpha');

		const rows = (name: string) =>
			section(name)
				.getAllByRole('row')
				.map((row) => row.textContent);

		expect(rows('By job')).toEqual([
			'Scan1 run12.4k tokens≈ $0.05 at API prices',
			'Screenshots1 run1.2M tokens≈ $0.84 at API prices',
			'Comparison0 runs0 tokens≈ $0.00 at API prices',
		]);
		expect(rows('By project')).toEqual([
			'Alpha1 run1.2M tokens≈ $0.84 at API prices',
			'Deleted project1 run12.4k tokens≈ $0.05 at API prices',
		]);
		expect(rows('By model')).toEqual([
			'Sonnet2 runs1M tokens≈ $0.60 at API prices',
			'Opus1 run200k tokens≈ $0.29 at API prices',
		]);
	});

	test('lists runs with job, model, tokens, share and outcome', async () => {
		renderWithApp(<UsagePage />, { bridge: withUsage(report) });

		await screen.findAllByText('Alpha');

		const [head, capture, scan] = section('Runs').getAllByRole('row');
		const cells = (row: HTMLElement) =>
			within(row)
				.getAllByRole('cell')
				.map((cell) => cell.textContent);

		expect(
			within(head)
				.getAllByRole('columnheader')
				.map((cell) => cell.textContent)
		).toEqual(['When', 'Job', 'Project', 'Model', 'Tokens', '5-hour limit', 'Outcome']);
		expect(cells(capture)).toEqual(['10 min ago', 'Screenshots', 'Alpha', 'Sonnet + Opus', '1.2M', '6%', 'Done']);
		expect(cells(scan)).toEqual(['3 h ago', 'Scan', 'Deleted project', 'Sonnet', '12.4k', '—', 'Stopped']);
	});

	test('reads the usage again each time the page opens', async () => {
		const bridge = withUsage(report);
		const { unmount, client } = renderWithApp(<UsagePage />, { bridge });

		await screen.findByRole('meter', { name: '5-hour limit' });
		unmount();
		renderWithApp(<UsagePage />, { bridge, client });
		await screen.findByRole('meter', { name: '5-hour limit' });

		expect(bridge.getUsage).toHaveBeenCalledTimes(2);
	});
});
