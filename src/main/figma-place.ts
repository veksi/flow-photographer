import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isRecord } from '../shared/is-record.ts';
import type { AppSettings, CaptureScope, FigmaPlacementResult, Flow, Project, RunEnding } from '../shared/types.ts';
import type { CaptureStore } from './captures.ts';
import { claudeFailure, runClaude as defaultRunClaude } from './claude.ts';
import type { RunClaude } from './claude.ts';
import type { DesignStore } from './design-store.ts';
import { returnedFile } from './figma-hook.ts';
import { deniedMessage, hookPlanFile } from './figma-hook-plan.ts';
import type { HookPlan } from './figma-hook-plan.ts';
import { placeArgs, placePrompt } from './figma-place-claude.ts';
import { checkedResult } from './figma-script.ts';
import type { ScriptResult } from './figma-script.ts';
import type { FigmaStore } from './figma-store.ts';
import { bareTool, toolResults, toolUses } from './figma-stream.ts';
import type { ToolResult } from './figma-stream.ts';
import { figmaPlaceTools, prefixesFromDenials, toolPrefix, userAllowRules } from './figma-tools.ts';
import type { FigmaTools } from './figma-tools.ts';
import { isUploadAddress, maxImageBytes, postPng, uploadTargets } from './figma-uploads.ts';
import type { PostPng } from './figma-uploads.ts';
import { placementWork } from './figma-work.ts';
import type { Batch, PlacementWork, PlannedPicture } from './figma-work.ts';
import type { RunResult } from './run.ts';
import { stoppedEnd } from './usage.ts';
import type { HubRun, UsageHub } from './usage.ts';

/**
 * Places a capture run's screenshots in the designer's Figma file with one headless `claude -p` run. Claude only
 * calls the connector's three tools, and a hook holds each call to the app's plan. The pictures never pass through
 * Claude: the app posts them itself to the addresses `upload_assets` hands back.
 *
 * A placement never throws and never fails the capture run: every way it can end is a `FigmaPlacementResult`.
 */

const timeoutMs = 10 * 60_000;
/** The connector can still be starting when the run does: one more try after this long. */
const connectorRetryMs = 3000;

const skipReason = 'Not placed in Figma: connect Figma to Claude (claude.ai, Settings, Connectors).';
const prepareFailure = "Couldn't prepare the Figma placement.";
const mismatchFailure = "Figma's answer didn't match what the app asked for.";
const notReadyFailure = "The Figma connector wasn't ready. The next capture run places these.";
const unexpectedFailure = "Couldn't place the screenshots in Figma.";

const noAddress = 'Figma gave no upload address';
const tooBig = 'a screenshot is over 10 MB';
const fileGone = 'a screenshot file is missing';
const postFailed = 'the upload failed';
const notSaved = "the frames couldn't be saved";
const notRecorded = "the placement couldn't be recorded";
const unreached = 'Claude ended before placing the rest';

export type FigmaPlacer = ReturnType<typeof createFigmaPlacer>;

/** What a placement has placed so far; kept outside the run, so a failure can still say how far it got. */
interface Tally {
	placed: PlannedPicture[];
	total: number;
}

/** A batch whose frames the script made: its pictures by the frame they belong in. */
interface Made {
	batch: Batch;
	pictures: Map<string, PlannedPicture>;
	/** Settled once the frames are in the store; a picture is only recorded after that. */
	saved: Promise<void>;
	uploaded: boolean;
}

type Connector = 'absent' | 'not-ready' | 'ready';

/**
 * What a run's `system`/`init` line says of the Figma connector. The connector is a server the line lists with
 * `source: 'claudeai'` and a tool prefix the run was offered (`prefixes`); any other server, a plugin's included, never
 * counts. `ready` when it is `connected` and has all three place tools. `not-ready`, worth one more try, only when it
 * is still `pending` or is connected without its tools, and also when the line lists no servers at all. `absent` for
 * everything else: no such server, or one that needs sign-in, failed or is in any other state, which a second try
 * would not change. Null for any other line.
 */
export function connectorState(line: string, prefixes: string[]): Connector | null {
	if (!line.includes('"init"')) return null;

	let parsed: unknown;

	try {
		parsed = JSON.parse(line);
	} catch {
		return null;
	}

	if (!isRecord(parsed) || parsed.type !== 'system' || parsed.subtype !== 'init') return null;
	if (!Array.isArray(parsed.mcp_servers)) return 'not-ready';

	const tools = Array.isArray(parsed.tools) ? parsed.tools : [];
	const ours = parsed.mcp_servers.flatMap((server: unknown) =>
		isRecord(server) &&
		server.source === 'claudeai' &&
		typeof server.name === 'string' &&
		prefixes.includes(toolPrefix(server.name))
			? [{ prefix: toolPrefix(server.name), status: server.status }]
			: []
	);
	const hasTools = (prefix: string) => figmaPlaceTools.every((tool) => tools.includes(prefix + tool));

	if (ours.some(({ prefix, status }) => status === 'connected' && hasTools(prefix))) return 'ready';

	return ours.some(({ prefix, status }) => status === 'pending' || (status === 'connected' && !hasTools(prefix)))
		? 'not-ready'
		: 'absent';
}

/** An error's text shortened to its first sentence, at most 120 characters, without a Figma debug id after it. */
function firstSentence(text: string): string {
	const first =
		text
			.replace(/\s*Figma Debug UUID[\s\S]*$/, '')
			.trim()
			.split(/(?<=[.!?])\s|\n/)[0] ?? '';

	return first.slice(0, 120) || "Figma couldn't open the file.";
}

/** Resolves after `ms`, or at once when `signal` aborts. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) return resolve();

		const done = () => {
			clearTimeout(timer);
			signal.removeEventListener('abort', done);
			resolve();
		};
		const timer = setTimeout(done, ms);

		signal.addEventListener('abort', done, { once: true });
	});
}

export function createFigmaPlacer({
	captures,
	design,
	store,
	figma,
	dataDir,
	execPath,
	settings,
	usage,
	runClaude = defaultRunClaude,
	post = postPng(),
	allowRules = userAllowRules,
	now = () => new Date(),
	retryDelayMs = connectorRetryMs,
}: {
	captures: CaptureStore;
	design: DesignStore;
	store: FigmaStore;
	figma: FigmaTools;
	/** The app's own data folder: each run's folder is made inside `runs/`. */
	dataDir: string;
	/** The runtime the hook runs on: `process.execPath` in the app. */
	execPath: string;
	settings: () => Promise<AppSettings>;
	usage: UsageHub;
	runClaude?: RunClaude;
	post?: PostPng;
	/** The allow rules of the designer's own Claude settings. */
	allowRules?: () => Promise<string[]>;
	now?: () => Date;
	/** How long to wait before the second try when the Figma connector wasn't ready. */
	retryDelayMs?: number;
}) {
	const result = (state: FigmaPlacementResult['state'], tally: Tally, reason: string | null): FigmaPlacementResult => ({
		state,
		placed: tally.placed.length,
		total: tally.total,
		reason,
		linked: tally.placed.filter((picture) => picture.linked).map((picture) => picture.ref),
	});

	/**
	 * How a failure ends: everything placed is `placed` (nothing is left out), some is `partial` with the failure as its
	 * reason, none is `failed`.
	 */
	const failedResult = (tally: Tally, reason: string): FigmaPlacementResult => {
		if (tally.total > 0 && tally.placed.length >= tally.total) return result('placed', tally, null);

		return result(tally.placed.length > 0 ? 'partial' : 'failed', tally, reason);
	};

	/** How a result is logged on the Usage page: placed or partial is a run that did its work. */
	const endingOf = (state: FigmaPlacementResult['state']): RunEnding =>
		state === 'placed' || state === 'partial' ? 'done' : state === 'cancelled' ? 'cancelled' : 'failed';

	async function placeWork(
		work: PlacementWork,
		{
			project,
			signal,
			progress,
		}: {
			project: Project;
			signal: AbortSignal;
			progress: (placed: number, total: number) => void;
		},
		tally: Tally
	): Promise<FigmaPlacementResult> {
		const runDir = path.join(dataDir, 'runs', randomUUID());
		const controller = new AbortController();
		const onAbort = () => controller.abort();
		const leftOut = new Map<PlannedPicture, string>();
		let failure = null as string | null;
		let hubRun: HubRun | null = null;
		let ending: RunEnding = 'failed';

		if (signal.aborted) controller.abort();
		else signal.addEventListener('abort', onAbort, { once: true });

		/** Ends the whole placement: Claude is stopped and nothing more is placed. */
		const fail = (reason: string) => {
			failure ??= reason;
			controller.abort();
		};
		const leave = (pictures: Iterable<PlannedPicture>, reason: string) => {
			for (const picture of pictures) if (!leftOut.has(picture)) leftOut.set(picture, reason);
		};

		try {
			await mkdir(runDir, { recursive: true, mode: 0o700 });

			const offered = await figma.allowed(figmaPlaceTools, { list: false });
			const prefixes = [...new Set(offered.map((name) => name.slice(0, name.length - bareTool(name).length)))];
			const plan: HookPlan = {
				fileKey: work.fileKey,
				tools: Object.fromEntries(
					figmaPlaceTools.map((tool) => [tool, offered.filter((name) => bareTool(name) === tool)])
				) as HookPlan['tools'],
				batches: work.batches.map(({ name, code, data }) => ({ name, code, data })),
			};

			await writeFile(path.join(runDir, hookPlanFile), JSON.stringify(plan), { mode: 0o600 });

			const args = placeArgs({
				prompt: placePrompt({
					fileKey: work.fileKey,
					batches: work.batches.map(({ name, pictures }) => ({ name, count: pictures.length })),
				}),
				runDir,
				execPath,
				tools: offered,
				prefixes,
				allowRules: await allowRules(),
				model: (await settings()).models.figma,
			});

			// Both tries are one usage run.
			const followed = await usage.start({
				job: 'figma',
				projectId: project.id,
				projectName: project.name,
				cancel: () => controller.abort(),
			});

			hubRun = followed;

			const tracked = followed.wrap(runClaude);

			/** One `claude` process. `stoppedFor` when it was stopped because its init line showed no connector, or one not ready. */
			async function attempt(): Promise<{ run: RunResult; stoppedFor: Connector | null }> {
				const own = new AbortController();
				const stop = () => own.abort();
				const uses = new Map<string, { tool: string; input: Record<string, unknown> }>();
				const made = new Map<Batch, Made>();
				const uploads: Promise<void>[] = [];
				let stoppedFor: Connector | null = null;

				if (controller.signal.aborted) stop();
				else controller.signal.addEventListener('abort', stop, { once: true });

				const madeHolding = (nodeIds: unknown[]) =>
					[...made.values()].find((entry) => nodeIds.some((id) => typeof id === 'string' && entry.pictures.has(id)));

				/** `use_figma` answered: check it, and keep the frames at once. */
				function framesMade(input: Record<string, unknown>, text: string) {
					const batch = work.batches.find((candidate) => candidate.name === input.code);
					let checked: ScriptResult | null = null;

					try {
						checked = batch ? checkedResult(batch.data, JSON.parse(text)) : null;
					} catch {
						checked = null;
					}

					if (!batch || !checked) return fail(mismatchFailure);
					const nodeIds = new Map(
						checked.frames.map((frame) => [JSON.stringify([frame.flowId, frame.screenId, frame.variant]), frame.nodeId])
					);
					const pictures = new Map<string, PlannedPicture>();

					for (const picture of batch.pictures) {
						const nodeId = nodeIds.get(JSON.stringify([picture.ref.flowId, picture.ref.screenId, picture.variant]));

						if (nodeId) pictures.set(nodeId, picture);
					}

					const saved = store.saveFrames(
						project.id,
						work.fileKey,
						checked.frames.map(({ flowId, screenId, variant, nodeId }) => ({
							ref: { flowId, screenId },
							variant,
							nodeId,
						})),
						checked.sections.map(({ flowId, nodeId }) => ({ flowId, nodeId })),
						now().toISOString()
					);

					// Awaited by the upload; until then nobody has to handle its failure.
					saved.catch(() => undefined);
					// The latest answer for a batch replaces an earlier one: the hook allows uploads to the latest ids only.
					made.set(batch, { batch, pictures, saved, uploaded: false });
				}

				/** Posts one picture to its address, and records the bytes posted. */
				async function placeOne(picture: PlannedPicture, url: string | undefined) {
					// A retry may place what an earlier try left out.
					leftOut.delete(picture);

					if (!url || !isUploadAddress(url)) return leave([picture], noAddress);

					const png = await captures.image(
						project.id,
						picture.ref,
						picture.variant,
						'current',
						project.screenshotFolder
					);

					if (!png) return leave([picture], fileGone);
					if (png.length > maxImageBytes) return leave([picture], tooBig);

					// Of the bytes posted, not of the capture: the file may have changed since.
					const sha256 = createHash('sha256').update(png).digest('hex');

					if (!(await post(url, png, controller.signal))) return leave([picture], postFailed);

					await store.markPlaced(project.id, picture.ref, picture.variant, sha256, now().toISOString());
					if (!tally.placed.includes(picture)) tally.placed.push(picture);
					progress(tally.placed.length, work.total);
				}

				/** `upload_assets` answered: post each picture of the batch to its address, as the answer arrives. */
				async function upload(input: Record<string, unknown>, answer: ToolResult) {
					const targets = answer.isError ? [] : (uploadTargets(answer.text) ?? []);
					const entry = madeHolding(targets.length ? targets.map((target) => target.nodeId) : arrayOf(input.nodeIds));

					if (!entry || entry.uploaded) return;

					// An answer without addresses names a reason but doesn't end the batch: Claude may try again.
					if (!targets.length) return leave(entry.pictures.values(), noAddress);

					entry.uploaded = true;

					const addresses = new Map(targets.map((target) => [target.nodeId, target.url]));

					try {
						await entry.saved;
					} catch {
						return leave(entry.pictures.values(), notSaved);
					}

					for (const [nodeId, picture] of entry.pictures) {
						// Stop on a cancel, or when a newer script answer replaced this batch's frames.
						if (controller.signal.aborted || made.get(entry.batch) !== entry) return;

						try {
							await placeOne(picture, addresses.get(nodeId));
						} catch {
							leave([picture], notRecorded);
						}
					}
				}

				function answered(answer: ToolResult) {
					// The hook's refusal, as the stream shows it whichever way the hook gave it.
					if (answer.isError && answer.text.includes(deniedMessage)) return fail(deniedMessage);

					const use = uses.get(answer.toolUseId);

					if (!use) return;
					if (use.tool === 'create_session') return answer.isError ? fail(firstSentence(answer.text)) : undefined;

					if (use.tool === 'use_figma') {
						if (!answer.isError) return framesMade(use.input, answer.text);

						const batch = work.batches.find((candidate) => candidate.name === use.input.code);

						return batch ? leave(batch.pictures, firstSentence(answer.text)) : undefined;
					}

					// An address counts only from the connector's own answer to its own `upload_assets` call.
					if (use.tool === 'upload_assets') {
						uploads.push(upload(use.input, answer).catch(() => undefined));
					}
				}

				function onLine(line: string) {
					if (controller.signal.aborted || own.signal.aborted) return;

					const state = stoppedFor ? null : connectorState(line, prefixes);

					if (state === 'absent' || state === 'not-ready') {
						stoppedFor = state;

						return stop();
					}

					for (const use of toolUses(line)) {
						if (offered.includes(use.name)) uses.set(use.id, { tool: bareTool(use.name), input: use.input });
					}
					for (const answer of toolResults(line)) answered(answer);
				}

				try {
					const run = await tracked(args, { cwd: runDir, signal: own.signal, timeoutMs, onLine });

					await Promise.all(uploads);
					// A denied tool under a name not tried yet is remembered for the next run.
					await figma.learn(prefixesFromDenials(run.stdout), offered);

					return { run, stoppedFor };
				} catch (error) {
					// The run erred: stop the uploads under way, and wait for them, so nothing is placed after this returns.
					controller.abort();
					await Promise.allSettled(uploads);

					throw error;
				} finally {
					controller.signal.removeEventListener('abort', stop);
				}
			}

			let last: RunResult | null = null;
			/** The run's init line showed no Figma connector: nothing to place with, not a failure. */
			let missing = false;

			for (let tries = 0; tries < 2; tries += 1) {
				if (tries > 0) {
					await wait(retryDelayMs, controller.signal);

					if (controller.signal.aborted) break;

					// What the first try's hook left must not reach the second.
					await rm(path.join(runDir, returnedFile), { force: true });
				}

				const done = await attempt();

				last = done.run;

				if (done.stoppedFor === 'absent') {
					missing = true;

					break;
				}
				if (!done.stoppedFor) break;
				if (tries === 1) failure ??= notReadyFailure;
			}

			// A run that never had the connector is no run: nothing to log.
			if (missing && !failure) followed.discard();

			if (tally.placed.length > 0) await figma.markWorked(now().toISOString()).catch(() => undefined);

			const stopped = stoppedEnd(followed);
			let ended: FigmaPlacementResult;

			const failed = (reason: string) => failedResult(tally, reason);

			if (failure) ended = failed(failure);
			else if (missing) ended = result('skipped', tally, skipReason);
			else if (stopped)
				ended = stopped.state === 'failed' ? failed(stopped.message) : result(stopped.state, tally, stopped.message);
			else if (controller.signal.aborted) ended = result('cancelled', tally, null);
			else if (last && !last.ok) ended = failed(claudeFailure(last, 'place the screenshots in Figma'));
			else {
				const placed = new Set(tally.placed);

				// Pictures nobody reached: the run ended before their batch was done.
				leave(
					work.batches.flatMap((batch) => batch.pictures).filter((picture) => !placed.has(picture)),
					unreached
				);

				const reason = [...leftOut.values()][0] ?? unreached;

				if (tally.placed.length === work.total) ended = result('placed', tally, null);
				else ended = result(tally.placed.length > 0 ? 'partial' : 'failed', tally, reason);
			}

			ending = endingOf(ended.state);

			return ended;
		} catch {
			// The summary and the Usage row come from the same result, also after an error.
			const ended = failedResult(tally, unexpectedFailure);

			ending = endingOf(ended.state);

			return ended;
		} finally {
			signal.removeEventListener('abort', onAbort);
			// The folder first: a run that can't be logged must not leave its plan behind.
			await rm(runDir, { recursive: true, force: true }).catch(() => undefined);
			await hubRun?.finish(ending);
		}
	}

	return {
		/** Null when there is nothing to place. Never throws: every failure is a result. */
		async place(input: {
			project: Project;
			flows: Flow[];
			scope: CaptureScope;
			signal: AbortSignal;
			progress: (placed: number, total: number) => void;
		}): Promise<FigmaPlacementResult | null> {
			const { project, flows, scope } = input;
			const tally: Tally = { placed: [], total: 0 };

			try {
				let work: PlacementWork | null;

				try {
					const [record, placed, file] = await Promise.all([
						captures.get(project.id),
						store.get(project.id),
						design.get(project.id),
					]);

					work = placementWork({ project, flows, scope, captures: record.screens, placed, links: file.links });
				} catch {
					// A screen too big for a batch of its own, or a record that can't be read.
					return result('failed', tally, prepareFailure);
				}

				if (!work) return null;

				tally.total = work.total;
				// The total is known now: the window can show it before the first picture is placed (and when it is skipped).
				input.progress(0, work.total);

				return await placeWork(work, input, tally);
			} catch {
				return failedResult(tally, unexpectedFailure);
			}
		},
	};
}

const arrayOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
