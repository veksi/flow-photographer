import type { Browser, BrowserServer } from 'playwright-core';
import { handSentences } from '../shared/by-hand.ts';
import { countChanges } from '../shared/changes.ts';
import { doneMessage } from '../shared/run-summary.ts';
import { screenStoreKey } from '../shared/screen-key.ts';
import type {
	AppSettings,
	BlockedWrite,
	CaptureEvent,
	CaptureScope,
	ExplainState,
	Flow,
	Project,
	RecipeBook,
	RunAnswer,
	RunSummary,
	RunWait,
	ScreenOutcome,
	SessionStatus,
	Variant,
	Variants,
} from '../shared/types.ts';
import { chosenVariants, isSubset, variantList } from '../shared/variants.ts';
import { connectBrowser, isBrowserInstalled, launchBrowserServer } from './browser.ts';
import { expiredReason, takeFlow } from './capture-flow.ts';
import { hasHandStep } from './capture-tools/recipe.ts';
import { screensInScope } from './capture-scope.ts';
import type { FlowJob, FlowOutcome } from './capture-flow.ts';
import type { CaptureStore } from './captures.ts';
import { runClaude as defaultRunClaude } from './claude.ts';
import type { RunClaude } from './claude.ts';
import { explainChanges, maxExplained } from './explain.ts';
import type { ExplainItem } from './explain.ts';
import type { FigmaPlacer } from './figma-place.ts';
import type { FlowStore } from './flows.ts';
import { comparedCommit } from './git.ts';
import { createHandDesk } from './hand-desk.ts';
import type { FlowDesk, HandDesk } from './hand-desk.ts';
import { firstLine } from './probe.ts';
import type { ProjectStore } from './projects.ts';
import type { RecipeStore } from './recipes.ts';
import { stoppedEnd } from './usage.ts';
import type { HubRun, UsageHub } from './usage.ts';

export { doneMessage };

/**
 * One run at a time: takes the screens a scope names, flow by flow in list order, in the variants the
 * designer chose. Each flow is `takeFlow`'s; this adds what spans flows: the refusals before anything
 * starts, the browser, the session, Claude's explanation of the changes when the designer asks for it,
 * and the summary.
 */

const flowTimeoutMs = 10 * 60_000;
const placingMessage = 'Placing in Figma…';
const unreachable = "The test address can't be reached. Check the address, and whether it needs VPN.";

/** What the progress line ends with once a wait is over and the browser window is still open. */
const leaveAloneSuffix = ' · Leave the browser window alone: it closes by itself.';

type Job = Omit<FlowJob, 'variants' | 'signal' | 'usesSession'>;
type TakeFlow = typeof takeFlow;

/** The flows and live screens a scope names, in list order, each screen once. `place` counts a flow's live screens. */
function jobsOf(project: Project, flows: Flow[], scope: CaptureScope): Job[] {
	return screensInScope(flows, scope).map(({ flow, screens }) => ({ project, flow, screens }));
}

/**
 * The jobs whose wanted screens include one with a step by hand (by the recipe of the project's first variant, the
 * shared one) first, in list order, then the rest in list order: the designer is there for the start of a run.
 */
function handFirst(jobs: Job[], book: RecipeBook): Job[] {
	const needsHand = ({ flow, screens }: Job) =>
		screens.some(({ screen }) => {
			const recipe = book.screens[screenStoreKey(flow.id, screen.id)]?.recipe;

			return !!recipe && hasHandStep(recipe);
		});

	return [...jobs.filter(needsHand), ...jobs.filter((job) => !needsHand(job))];
}

interface RunContext {
	project: Project;
	jobs: Job[];
	variants: Variant[];
	loggedIn: boolean;
	commit: string | null;
	browser: Browser;
	endpoint: string;
	/** Whether the designer asked Claude to explain the changes. */
	explain: boolean;
	/** The app's settings as they were when the run started. */
	settings: AppSettings;
	/** What the run uses of the designer's Claude plan: every `claude` of the run feeds it. */
	usage: HubRun;
	signal: AbortSignal;
	/** What the run's flows reach the designer through. */
	desk: FlowDesk;
	/** A line of progress, with the note to leave the browser window alone once that is true. */
	say: (message: string) => void;
	/** An error's message without the way into the browser. */
	plain: (error: unknown) => string;
}

export function createCaptureManager({
	projects,
	flows,
	recipes,
	captures,
	emit,
	dataDir,
	busy,
	checkSession,
	runClaude = defaultRunClaude,
	launchServer = launchBrowserServer,
	connect = connectBrowser,
	browserInstalled = isBrowserInstalled,
	take = takeFlow,
	commitOf = async (appRepo) => (await comparedCommit(appRepo)).commit,
	flowTimeoutMs: flowLimitMs = flowTimeoutMs,
	now = () => new Date().toISOString(),
	settings: readSettings,
	usage: usageHub,
	place,
	notify,
	deskPollMs,
}: {
	projects: ProjectStore;
	flows: FlowStore;
	recipes: RecipeStore;
	captures: CaptureStore;
	emit: (event: CaptureEvent) => void;
	dataDir: string;
	/** A refusal while a scan or a login window runs. */
	busy: () => string | null;
	checkSession: (projectId: string) => Promise<SessionStatus>;
	runClaude?: RunClaude;
	launchServer?: () => Promise<BrowserServer>;
	/** How main connects to the server's browser; tests have no real one to connect to. */
	connect?: (endpoint: string) => Promise<Browser>;
	browserInstalled?: () => Promise<boolean>;
	take?: TakeFlow;
	/** The commit the captures are filed under: the one outdated checks compare against. */
	commitOf?: (appRepo: string) => Promise<string | null>;
	flowTimeoutMs?: number;
	now?: () => string;
	/** The app's settings, read once when a run starts. */
	settings: () => Promise<AppSettings>;
	/** Follows what a run uses of the designer's Claude plan, and can stop it. */
	usage: UsageHub;
	/** Places the finished run's screenshots in Figma; without it nothing is placed. */
	place?: FigmaPlacer['place'];
	/** Tells the designer a run is waiting for them, when the window is not in front. */
	notify: (text: string) => void;
	/** How often the folder of a Claude run is looked at for a wait. */
	deskPollMs?: number;
}) {
	/** `placing` is the placement's own controller while the run places: a cancel then stops only that. */
	let running: {
		projectId: string;
		controller: AbortController;
		placing: AbortController | null;
		/** Resolves when the run has ended and `running` is cleared. */
		ended: Promise<void>;
	} | null = null;
	/** The desk of the run that goes, and what it needs to say about the run. */
	let hand: { desk: HandDesk; watching: () => boolean; waiting: () => boolean; emitPausing: () => void } | null = null;

	/**
	 * The default variant of each screen the run took at or after `startedAt` that changed. Its images are read only
	 * when Claude is asked about it.
	 */
	async function changedScreens(project: Project, jobs: Job[], startedAt: string): Promise<ExplainItem[]> {
		const variant = variantList(project.variants)[0]?.name ?? 'default';
		const record = await captures.get(project.id);
		const since = Date.parse(startedAt);
		const items: ExplainItem[] = [];

		for (const { flow, screens } of jobs) {
			for (const { screen } of screens) {
				const ref = { flowId: flow.id, screenId: screen.id };
				const saved = record.screens[screenStoreKey(ref.flowId, ref.screenId)]?.captures ?? {};
				const entry = Object.hasOwn(saved, variant) ? saved[variant] : undefined;

				if (!entry?.compare || entry.compare.result !== 'changed' || !(Date.parse(entry.takenAt) >= since)) continue;

				items.push({
					ref,
					variant,
					flowName: flow.name,
					screenName: screen.name,
					changedShare: entry.compare.changedShare,
					sizeChanged: entry.compare.sizeChanged,
					images: async () => {
						const before = await captures.image(project.id, ref, variant, 'previous', project.screenshotFolder);
						const after =
							before && (await captures.image(project.id, ref, variant, 'current', project.screenshotFolder));

						return before && after ? { before, after } : null;
					},
				});
			}
		}

		return items;
	}

	/**
	 * One Claude run over the changed screens, then a line on each. Claude may not read the app's data, the app repo or
	 * the screenshot folder: it sees only copies in a temporary folder. A cancel meanwhile stores nothing.
	 */
	async function explainRun(
		project: Project,
		jobs: Job[],
		startedAt: string,
		settings: AppSettings,
		claude: RunClaude,
		signal: AbortSignal
	): Promise<ExplainState> {
		const items = await changedScreens(project, jobs, startedAt);

		if (!items.length || signal.aborted) return 'off';

		const count = Math.min(items.length, maxExplained);

		emit({
			projectId: project.id,
			state: 'running',
			message: `Claude is explaining ${count} ${count === 1 ? 'change' : 'changes'}…`,
		});

		const result = await explainChanges({
			items,
			denyFolders: [dataDir, ...(project.appRepo ? [project.appRepo] : []), project.screenshotFolder],
			model: settings.models.explain,
			runClaude: claude,
			signal,
		});

		if (signal.aborted) return 'off';
		if (!result.ok) return 'failed';
		// No line at all: no changed screen's images could be read, so there was nothing to explain.
		if (!result.lines.length) return 'off';
		await captures.setExplanations(project.id, result.lines);

		return 'done';
	}

	/** Takes each flow in turn and adds up what they did. */
	async function runFlows({
		project,
		jobs,
		variants,
		loggedIn,
		commit,
		browser,
		endpoint,
		explain,
		settings,
		usage,
		signal,
		desk,
		say,
		plain,
	}: RunContext): Promise<RunSummary> {
		const projectId = project.id;
		// The flows, their retries and the explanation are one run to the usage hub.
		const claude = usage.wrap(runClaude);
		const startedAt = now();
		const total: RunSummary = {
			finishedAt: now(),
			taken: 0,
			couldnt: 0,
			recipeBroke: 0,
			images: 0,
			missedImages: [],
			blocked: [],
			unmatched: [],
			invalid: [],
			loginExpired: false,
			cancelled: false,
			changed: 0,
			newScreens: 0,
			explain: 'off',
		};
		const unmatched = new Map<string, number>();

		function add(outcome: FlowOutcome) {
			total.taken += outcome.taken;
			total.couldnt += outcome.couldnt;
			total.recipeBroke += outcome.recipeBroke;
			total.images += outcome.images;
			total.missedImages.push(...outcome.missedImages);
			mergeBlocked(total.blocked, outcome.blocked);
			for (const selector of outcome.invalid) if (!total.invalid.includes(selector)) total.invalid.push(selector);
			for (const [selector, counts] of Object.entries(outcome.selectorHits)) {
				const zeros = counts.filter((count) => count === 0).length;

				if (zeros) unmatched.set(selector, (unmatched.get(selector) ?? 0) + zeros);
			}
		}

		/** The flow's wanted screens that got no attempt from `takeFlow` (none in `done`) each get this one. */
		async function skip(job: Job, reason: string, done: ReadonlyMap<string, ScreenOutcome> = new Map()) {
			const left = job.screens.filter(({ screen }) => !done.has(screen.id));

			for (const { screen } of left) {
				await captures
					.recordAttempt(
						projectId,
						{ flowId: job.flow.id, screenId: screen.id },
						{
							at: now(),
							outcome: 'couldnt',
							reason,
							tried: [],
							blockedWrites: false,
						}
					)
					.catch(() => undefined);
			}
			total.couldnt += left.length;
		}

		for (const [index, job] of jobs.entries()) {
			if (signal.aborted) break;

			const usesSession = job.flow.access !== 'logged-out' && loggedIn;
			const progress = (what: string) => say(`Flow ${index + 1} of ${jobs.length} · ${what}`);

			// The login is gone for good: the flows that need it can't be taken, the others can.
			if (usesSession && total.loginExpired) {
				await skip(job, expiredReason);
				continue;
			}

			// A pause asked between flows holds the run here.
			await desk.gate(signal);
			if (signal.aborted) break;

			progress(`Taking '${job.flow.name}'…`);

			// What the flow has recorded so far: a flow that throws keeps it.
			const done = new Map<string, ScreenOutcome>();
			let images = 0;
			const flowCaptures: CaptureStore = {
				...captures,
				saveImage: async (...args) => {
					const saved = await captures.saveImage(...args);

					images += 1;

					return saved;
				},
				recordAttempt: async (id, ref, attempt) => {
					await captures.recordAttempt(id, ref, attempt);
					done.set(ref.screenId, attempt.outcome);
				},
			};

			try {
				const outcome = await take(
					{ ...job, variants, usesSession, signal },
					{
						browser,
						endpoint,
						dataDir,
						sessionPath: usesSession ? projects.sessionPath(project.id) : null,
						commit,
						recipes,
						captures: flowCaptures,
						runClaude: claude,
						model: settings.models.capture,
						retryOnOpus: settings.opusRetry,
						stopped: () => usage.stopped() !== null,
						// A check that can't tell says nothing about the login.
						checkSession: async () => {
							const { state } = await checkSession(projectId);

							return state !== 'expired' && state !== 'none';
						},
						onScreen: (name) => progress(`Reaching '${name}'…`),
						flowTimeoutMs: flowLimitMs,
						now,
						desk,
					}
				);

				add(outcome);
				if (outcome.expired) total.loginExpired = true;
			} catch (error) {
				// Cancel leaves the screens as they were; any other throw fails the rest of this flow only.
				if (signal.aborted) break;
				add(partialOutcome(done, images));
				await skip(job, `Something went wrong with this flow: ${firstLine(plain(error))}`, done);
			}
		}

		for (const [selector, screens] of unmatched) total.unmatched.push({ selector, screens });
		// A cancelled run explains nothing; an explanation that fails leaves the screens as they were.
		if (explain && !signal.aborted) {
			total.explain = await explainRun(project, jobs, startedAt, settings, claude, signal).catch(
				(): ExplainState => 'failed'
			);
		}

		const counts = countChanges(await captures.get(projectId), startedAt);

		total.changed = counts.changed;
		total.newScreens = counts.newScreens;
		total.cancelled = signal.aborted;
		total.finishedAt = now();

		const used = await usage.finish(signal.aborted ? 'cancelled' : 'done');

		// A run taken by replay alone used nothing of Claude: its summary says nothing about usage.
		if (Object.keys(used.models).length || used.stopped) total.usage = used;
		await captures.setLastRun(projectId, total);

		return total;
	}

	/**
	 * Places the run's screenshots in Figma, still under the run's lock. Its own cancel stops only the placement; what
	 * the placement did goes into the summary. A placement that goes wrong leaves the run as it was.
	 */
	async function placeScreenshots(
		placeIn: FigmaPlacer['place'],
		project: Project,
		flowList: Flow[],
		scope: CaptureScope,
		summary: RunSummary
	): Promise<RunSummary> {
		const projectId = project.id;
		const placing = new AbortController();

		if (running) running.placing = placing;

		emit({ projectId, state: 'placing', message: placingMessage });

		try {
			// What the designer saved since the run began (the Figma page, say) is what counts.
			const stored = (await projects.get(projectId)) ?? project;
			const figma = await placeIn({
				project: stored,
				flows: flowList,
				scope,
				signal: placing.signal,
				progress: (placed, total) =>
					emit({ projectId, state: 'placing', message: placingMessage, placing: { placed, total } }),
			});

			if (!figma) return summary;

			const placed = { ...summary, figma };

			await captures.setLastRun(projectId, placed);

			return placed;
		} catch {
			return summary;
		} finally {
			if (running) running.placing = null;
		}
	}

	/** Claude explains the changes only when `explain` is true: it costs the designer tokens. */
	async function start(projectId: string, scope: CaptureScope, choice: Variants, explain = false): Promise<void> {
		if (running) {
			emit({ projectId, state: 'failed', message: 'Screenshots are already being taken. Wait for them or cancel.' });

			return;
		}

		const controller = new AbortController();
		const { signal } = controller;
		/** What an error may not show: the way into the browser. */
		let endpoint = '';
		const plain = (error: unknown) => {
			const message = error instanceof Error ? error.message : String(error);

			return endpoint ? message.replaceAll(endpoint, '…') : message;
		};
		let usage: HubRun | null = null;

		let markEnded = (): void => {};

		running = {
			projectId,
			controller,
			placing: null,
			ended: new Promise<void>((resolve) => {
				markEnded = resolve;
			}),
		};

		let projectName = '';
		/** The last line of progress, without the note to leave the browser window alone. */
		let lastLine: string | null = null;
		let leaveAlone = false;
		let watching = false;
		let stopping = false;
		let current: RunWait | null = null;
		/** The line that says a pause was asked is on show, and no wait has replaced it. */
		let pausingShown = false;
		let stopWatch = (): void => {};
		const say = (message: string) => {
			lastLine = message;
			emit({ projectId, state: 'running', message: leaveAlone ? message + leaveAloneSuffix : message });
		};
		const desk = createHandDesk({
			pollMs: deskPollMs,
			onWait: (wait) => {
				const ended = current;

				current = wait;

				if (wait) {
					pausingShown = false;
					emit({
						projectId,
						state: wait.kind === 'asked' ? 'waiting' : 'paused',
						...(lastLine === null ? {} : { message: lastLine }),
						wait,
					});
				} else {
					// From the end of a wait, unless the watch is being stopped, the window is the designer's to leave alone.
					if (ended && ended.kind !== 'between' && !stopping) leaveAlone = true;
					if (lastLine !== null) say(lastLine);
				}
			},
			onAsked: (wait) => notify(`${projectName} is waiting for you: ${wait.reason}`),
		});
		const flowDesk: FlowDesk = {
			gate: (gateSignal) => desk.gate(gateSignal),
			waitedMs: () => desk.waitedMs(),
			asked: () => desk.asked(),
			watch: (runDir, flow) => {
				const stop = desk.watch(runDir, flow);

				const stopped = () => {
					// A wait that ends because the watch stops leaves no note on the line.
					stopping = true;
					leaveAlone = false;
					stop();
					stopping = false;
					watching = false;
					// The run ended without taking the pause: the line must not stay; the next gate holds it.
					if (pausingShown && lastLine !== null) say(lastLine);
					pausingShown = false;
				};

				watching = true;
				stopWatch = stopped;

				return stopped;
			},
		};

		hand = {
			desk,
			watching: () => watching,
			waiting: () => current !== null,
			emitPausing: () => {
				pausingShown = true;
				emit({ projectId, state: 'running', message: handSentences.pausing });
			},
		};

		try {
			const project = await projects.get(projectId);

			if (!project) return emit({ projectId, state: 'failed', message: 'This project no longer exists.' });

			projectName = project.name;
			if (!project.appRepo) {
				return emit({ projectId, state: 'failed', message: 'Add the app repo to the project first (Edit).' });
			}

			const refusal = busy();

			if (refusal) return emit({ projectId, state: 'failed', message: refusal });

			const variants = isSubset(choice, project.variants) ? chosenVariants(project.variants, choice) : [];

			if (!variants.length) {
				return emit({ projectId, state: 'failed', message: "Pick variants from the project's settings." });
			}

			const flowList = (await flows.get(projectId)).flows;
			const jobs = handFirst(jobsOf(project, flowList, scope), await recipes.get(projectId));

			if (!jobs.length) return emit({ projectId, state: 'failed', message: 'Nothing to take.' });
			if (!(await browserInstalled())) {
				return emit({
					projectId,
					state: 'failed',
					message: 'Install the browser for logging in first (see Setup).',
				});
			}

			// Flows that start logged out never need the session; the others use it when it is good.
			const session = jobs.some(({ flow }) => flow.access !== 'logged-out') ? await checkSession(projectId) : null;
			const loggedIn = session?.state === 'logged-in';

			if (!loggedIn && jobs.some(({ flow }) => flow.access === 'logged-in')) {
				// A site that can't be reached says nothing about the login.
				const cantTell = session?.state === 'unreachable' || session?.state === 'error';

				return emit({
					projectId,
					state: 'failed',
					message: cantTell
						? session.message || unreachable
						: 'Log in first: use the Log in card, then take the screenshots.',
				});
			}

			emit({ projectId, state: 'starting', message: 'Starting the browser…' });

			const settings = await readSettings();

			usage = await usageHub.start({
				job: 'capture',
				projectId,
				projectName: project.name,
				cancel: () => controller.abort(),
			});

			const commit = await commitOf(project.appRepo).catch(() => null);

			// Reading the commit fetches the app repo, which can take a while: a cancel meanwhile starts no browser.
			if (signal.aborted) return emit({ projectId, state: 'cancelled', message: 'Cancelled. No screens taken.' });

			const server = await launchServer();
			let summary: RunSummary;

			try {
				endpoint = server.wsEndpoint();

				const browser = await connect(endpoint);

				try {
					summary = await runFlows({
						project,
						jobs,
						variants,
						loggedIn,
						commit,
						browser,
						endpoint,
						explain,
						settings,
						usage,
						signal,
						desk: flowDesk,
						say,
						plain,
					});
				} finally {
					await browser.close().catch(() => undefined);
				}
			} finally {
				await server.close().catch(() => undefined);
			}

			// Stopped by the app for what it used, not by the designer: the message says so, and a reached limit is a failure.
			const end = stoppedEnd(usage);

			if (signal.aborted) {
				return emit({
					projectId,
					state: end?.state ?? 'cancelled',
					message: `${end?.message ?? 'Cancelled.'} ${doneMessage(summary)}`,
					summary,
				});
			}

			// A run the app stopped places nothing either.
			if (place && !end) summary = await placeScreenshots(place, project, flowList, scope, summary);

			emit({ projectId, state: 'done', message: doneMessage(summary), summary });
		} catch (error) {
			// A browser launch error carries its whole call log; the first line says what happened.
			emit({ projectId, state: 'failed', message: firstLine(plain(error)) });
		} finally {
			stopWatch();
			hand = null;
			running = null;
			markEnded();
			// A run that ended before its summary: `finish` does nothing when the summary already ended it.
			await usage?.finish(signal.aborted ? 'cancelled' : 'failed');
		}
	}

	return {
		start,

		/** Stops the run; while it places, only the placement: the screenshots are taken and stay. */
		cancel() {
			if (running?.placing) running.placing.abort();
			else running?.controller.abort();
		},

		/** Stops whatever goes, placement included, and resolves once the run has ended. */
		async stop() {
			const run = running;

			if (!run) return;

			run.placing?.abort();
			run.controller.abort();
			await run.ended;
		},

		/** Stops the placement and nothing else. */
		cancelPlacement() {
			running?.placing?.abort();
		},

		/** Asks the run to stop at Claude's next step, or before the next flow when no Claude run goes. */
		async pause() {
			if (!hand) return;

			const { desk, watching, waiting, emitPausing } = hand;

			await desk.pause();
			if (watching() && !waiting()) emitPausing();
		},

		/** Null when taken; else the sentence to show. */
		async answer(answer: RunAnswer): Promise<string | null> {
			return hand ? hand.desk.answer(answer) : 'Nothing is waiting.';
		},

		runningProjectId() {
			return running?.projectId ?? null;
		},
	};
}

/** What a flow that threw had done: its recorded attempts and saved images. */
function partialOutcome(done: ReadonlyMap<string, ScreenOutcome>, images: number): FlowOutcome {
	const outcomes = [...done.values()];
	const taken = outcomes.filter((outcome) => outcome === 'taken' || outcome === 'recipe-fixed').length;

	return {
		taken,
		couldnt: outcomes.length - taken,
		recipeBroke: outcomes.filter((outcome) => outcome === 'recipe-broke').length,
		images,
		missedImages: [],
		blocked: [],
		selectorHits: {},
		invalid: [],
		expired: false,
	};
}

/** Adds writes to a list, one entry per method and path. */
function mergeBlocked(into: BlockedWrite[], blocked: BlockedWrite[]) {
	for (const write of blocked) {
		const same = into.find((seen) => seen.method === write.method && seen.path === write.path);

		if (same) same.count += write.count;
		else into.push({ ...write });
	}
}
