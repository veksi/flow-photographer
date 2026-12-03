import { useId, useState, type ReactNode } from 'react';
import type { PlanUsage, PlanWindow, RunOutcome, UsageReport, UsageTotals } from '../../../shared/types.ts';
import { runJobs } from '../../../shared/types.ts';
import { jobLabels, tokensOfModels } from '../../../shared/usage-numbers.ts';
import { useProjects, useUsage } from '../../lib/queries.ts';
import { errorText, timeAgo, timeUntil } from '../../lib/text.ts';
import { Caption } from '../../ui/Caption.tsx';
import { Card } from '../../ui/Card.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { PageTitle } from '../../ui/PageTitle.tsx';
import { Pill, type PillTone } from '../../ui/Pill.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { modelLabel, modelsText, outcomeLabels, percentText, priceText, sortModels, tokensText } from './usageText.ts';

type Days = 7 | 30;

const periods: { value: `${Days}`; label: string }[] = [
	{ value: '7', label: 'Last 7 days' },
	{ value: '30', label: 'Last 30 days' },
];

const outcomeTones: Record<RunOutcome, PillTone> = {
	done: 'ok',
	failed: 'bad',
	cancelled: 'neutral',
	stopped: 'warn',
	limit: 'bad',
};

/**
 * The Claude usage page: how much of the plan's limits is used, as the last run reported it, and what the app's runs
 * used in the last 7 or 30 days.
 */
export function UsagePage() {
	const [days, setDays] = useState<Days>(7);
	const { data: report, error } = useUsage(days);

	return (
		<div className="grid max-w-[920px] gap-[18px]">
			<PageTitle>Usage</PageTitle>
			{error && <Notice>{errorText(error)}</Notice>}
			{report && (
				<>
					<PlanCard plan={report.plan} />
					<div className="w-[300px] max-w-full">
						<Segmented
							label="Period"
							options={periods}
							value={`${days}`}
							onChange={(value) => setDays(value === '30' ? 30 : 7)}
						/>
					</div>
					<Totals report={report} />
					<Runs runs={report.runs} />
				</>
			)}
		</div>
	);
}

/** A project's name by its id. A project that is gone is "Deleted project"; nothing is named until the projects are read. */
function useProjectName() {
	const { data } = useProjects();

	return (id: string) => (data ? (data.projects.find((project) => project.id === id)?.name ?? 'Deleted project') : '');
}

/** A captioned panel, named by its caption for screen readers. */
function Section({ caption, padding, children }: { caption: string; padding?: 'list'; children: ReactNode }) {
	const id = useId();

	return (
		<Card aria-labelledby={id} padding={padding} className="grid min-w-0 content-start gap-3.5">
			<Caption id={id}>{caption}</Caption>
			{children}
		</Card>
	);
}

function PlanCard({ plan }: { plan: PlanUsage | null }) {
	if (!plan || (!plan.fiveHour && !plan.sevenDay)) {
		return (
			<Card>
				<p className="m-0 text-muted">No run has reported your plan usage yet.</p>
			</Card>
		);
	}

	return (
		<Card className="grid gap-5">
			{plan.fiveHour && <PlanBar label="5-hour limit" window={plan.fiveHour} at={plan.at} />}
			{plan.sevenDay && <PlanBar label="Weekly limit" window={plan.sevenDay} at={plan.at} />}
		</Card>
	);
}

/**
 * One of the plan's limits as a bar. Once its reset time has passed, the number it was reported with is about a period
 * that is over, so the bar is empty and says when it reset.
 */
function PlanBar({ label, window, at }: { label: string; window: PlanWindow; at: string }) {
	const id = useId();
	const over = Date.parse(window.resetsAt) <= Date.now();
	const percent = over ? 0 : Math.round(Math.min(1, Math.max(0, window.utilization)) * 100);

	return (
		<div className="grid gap-2">
			<div className="flex items-baseline justify-between gap-3">
				<span id={`${id}-label`} className="text-[14px] font-medium">
					{label}
				</span>
				<span className="text-[14px] font-medium">{over ? '—' : `${percent}%`}</span>
			</div>
			<div
				role="meter"
				aria-labelledby={`${id}-label`}
				aria-describedby={`${id}-times`}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent}
				className="h-2 overflow-hidden rounded-full bg-track"
			>
				<div className="h-full rounded-full bg-info-dot" style={{ width: `${percent}%` }} />
			</div>
			<p id={`${id}-times`} className="m-0 text-xs text-muted">
				as of {timeAgo(at)} · {over ? `reset ${timeAgo(window.resetsAt)}` : `resets ${timeUntil(window.resetsAt)}`}
			</p>
		</div>
	);
}

function Totals({ report }: { report: UsageReport }) {
	const projectName = useProjectName();

	return (
		<>
			<Section caption="By job">
				<TotalsTable rows={runJobs.map((job) => ({ key: job, name: jobLabels[job], totals: report.byJob[job] }))} />
			</Section>
			{report.byProject.length > 0 && (
				<Section caption="By project">
					<TotalsTable
						rows={report.byProject.map(({ projectId, totals }) => ({
							key: projectId,
							name: projectName(projectId),
							totals,
						}))}
					/>
				</Section>
			)}
			{Object.keys(report.byModel).length > 0 && (
				<Section caption="By model">
					<TotalsTable
						rows={sortModels(Object.keys(report.byModel)).map((model) => ({
							key: model,
							name: modelLabel(model),
							totals: report.byModel[model],
						}))}
					/>
				</Section>
			)}
		</>
	);
}

function TotalsTable({ rows }: { rows: { key: string; name: string; totals: UsageTotals }[] }) {
	return (
		<table className="w-full border-collapse text-[14px]">
			<tbody>
				{rows.map(({ key, name, totals }) => (
					<tr key={key} className="border-t border-row-line first:border-t-0">
						<th scope="row" className="py-2 pr-4 text-left font-medium">
							{name}
						</th>
						<td className="w-[90px] py-2 pr-4 text-right whitespace-nowrap text-muted">
							{totals.runs} {totals.runs === 1 ? 'run' : 'runs'}
						</td>
						<td className="w-[130px] py-2 pr-4 text-right whitespace-nowrap">{tokensText(totals.tokens)} tokens</td>
						<td className="w-[190px] py-2 text-right whitespace-nowrap text-muted">{priceText(totals.costUsd)}</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}

const columns = ['When', 'Job', 'Project', 'Model', 'Tokens', '5-hour limit', 'Outcome'];

function Runs({ runs }: { runs: UsageReport['runs'] }) {
	const projectName = useProjectName();

	return (
		<Section caption="Runs" padding="list">
			{runs.length === 0 ? (
				<p className="m-0 pb-1.5 text-muted">No Claude runs in this period.</p>
			) : (
				<div className="overflow-x-auto">
					<table className="w-full border-collapse text-[14px]">
						<thead>
							<tr>
								{columns.map((column) => (
									<th key={column} scope="col" className="py-2 pr-4 text-left last:pr-0">
										<Caption as="span">{column}</Caption>
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{runs.map((run) => (
								<tr key={`${run.at}:${run.job}:${run.projectId}`} className="border-t border-row-line">
									<td className="py-2 pr-4 whitespace-nowrap text-muted">{timeAgo(run.at)}</td>
									<td className="py-2 pr-4 whitespace-nowrap">{jobLabels[run.job]}</td>
									<td className="py-2 pr-4">{projectName(run.projectId)}</td>
									<td className="py-2 pr-4 whitespace-nowrap">{modelsText(Object.keys(run.models))}</td>
									<td className="py-2 pr-4 whitespace-nowrap">{tokensText(tokensOfModels(run.models))}</td>
									<td className="py-2 pr-4 whitespace-nowrap">{percentText(run.share)}</td>
									<td className="py-2 whitespace-nowrap">
										<Pill tone={outcomeTones[run.outcome]}>{outcomeLabels[run.outcome]}</Pill>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</Section>
	);
}
