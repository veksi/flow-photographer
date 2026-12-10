import { randomUUID } from 'node:crypto';
import { access, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Browser } from 'playwright-core';
import { handWaitMs as defaultHandWaitMs } from '../shared/by-hand.ts';
import { guardSentences } from '../shared/guard-sentences.ts';
import { screenStoreKey } from '../shared/screen-key.ts';
import { detectors } from '../shared/types.ts';
import type {
	BlockedWrite,
	Flow,
	MaskReport,
	ModelChoice,
	Project,
	Recipe,
	RecipeBook,
	RecipeStep,
	Screen,
	ScreenAttempt,
	ScreenOutcome,
	ScreenRef,
	TriedStep,
	Variant,
} from '../shared/types.ts';
import { byLanguage, variantList } from '../shared/variants.ts';
import { isSameHost } from './address.ts';
import { captureArgs, capturePrompt, parseCaptureResult, writeMcpConfig } from './capture-claude.ts';
import { openFlowContext } from './capture-tools/context.ts';
import { maskedScreenshot } from './capture-tools/mask.ts';
import { hasHandStep, stepsPerScreen } from './capture-tools/recipe.ts';
import { replayRecipe, savedLoginGone } from './capture-tools/replay.ts';
import { capturedOtherPng, capturedPng, readRunOutput, writeRunSettings } from './capture-tools/run-dir.ts';
import type { LogLine } from './capture-tools/run-dir.ts';
import { toolServerEnv } from './capture-tools/server.ts';
import { guardRefusals } from './capture-tools/tools.ts';
import { captureFile } from './captures.ts';
import type { CaptureStore } from './captures.ts';
import { claudeFailure } from './claude.ts';
import type { RunClaude } from './claude.ts';
import type { FlowDesk } from './hand-desk.ts';
import { firstLine } from './probe.ts';
import type { RecipeStore } from './recipes.ts';
import type { RunResult } from './run.ts';

/**
 * One flow of a run. For the default variant, each wanted screen with a working recipe is replayed
 * without Claude; one `claude -p` then takes the rest. The screens it couldn't reach get one more try
 * on Opus (when that is on, and the first try was on a cheaper model). The other variants replay the
 * recipes of the screens taken, and only the screens whose replay fails there go to Claude, once per
 * variant, on the flow's own model.
 *
 * The flow's Claude runs have 10 minutes in all; the Opus retry has a time of its own, in proportion to
 * its screens. Replays don't count against them: each of their steps has its own wait. A replay can't
 * be told to stop, so Cancel stops one by closing its browser context.
 */

export interface FlowJob {
	project: Project;
	flow: Flow;
	/** The wanted screens, in flow order; `place` is 1-based among the flow's live screens. */
	screens: { screen: Screen; place: number }[];
	/** The first is the default. */
	variants: Variant[];
	usesSession: boolean;
	signal: AbortSignal;
}

export interface FlowDeps {
	browser: Browser;
	endpoint: string;
	dataDir: string;
	sessionPath: string | null;
	commit: string | null;
	recipes: RecipeStore;
	captures: CaptureStore;
	runClaude: RunClaude;
	/** The model Claude reaches the screens on. */
	model: ModelChoice;
	/** Whether the screens that model couldn't reach get one more try on Opus. */
	retryOnOpus: boolean;
	/** True once the app has stopped the run for what it used of the plan: nothing is retried then. */
	stopped: () => boolean;
	/** The run's own `login.check` wrapper; true when logged in. */
	checkSession: () => Promise<boolean>;
	/** For the progress line. */
	onScreen: (name: string) => void;
	/** 10 * 60_000. */
	flowTimeoutMs: number;
	now: () => string;
	/** What a Claude run waits on for the designer: its time is not the flow's. */
	desk: FlowDesk;
	/** How long a hand-over waits for the designer; a test shortens it. */
	handWaitMs?: number;
}

export interface FlowOutcome {
	/** Screens whose default variant was taken (`taken` or `recipe-fixed`). */
	taken: number;
	/** Screens that got an attempt and were not taken, `recipe-broke` included. */
	couldnt: number;
	/** Of those, the screens whose recipe broke. */
	recipeBroke: number;
	images: number;
	/** The images of screens taken that this run couldn't take, as "Offer summary at 390-dark". */
	missedImages: string[];
	blocked: BlockedWrite[];
	/** Per selector, one count per screen that got an image: what it matched in all of that screen's images. */
	selectorHits: Record<string, number[]>;
	invalid: string[];
	expired: boolean;
}

export const expiredReason = guardSentences.expired;
const reachedWithoutShot = 'Claude said it reached the screen but took no screenshot.';
const unanswered = "Claude didn't say how this screen went.";
const saveFailed = "Couldn't save the screenshot.";
const stepBudget = stepsPerScreen;
const progressEveryMs = 2000;
const clockEveryMs = 250;
/**
 * What the runner may let a Claude run last. The flow's own clock (Claude's time, without the time waited for the
 * designer) ends a run that takes too long, and a pause has no limit, so the runner's own timeout must never come first.
 */
export const claudeRunLimitMs = 24 * 60 * 60_000;

type Wanted = FlowJob['screens'][number];

/**
 * The time the Opus retry gets: the flow's time in proportion to the screens it retries, but never less
 * than three minutes (a single hard screen still needs room) and never more than the flow's own time.
 */
export function opusRetryBudgetMs(flowTimeoutMs: number, retried: number, total: number): number {
	const proportional = Math.round((flowTimeoutMs * retried) / Math.max(total, 1));

	return Math.min(flowTimeoutMs, Math.max(proportional, Math.min(flowTimeoutMs, 3 * 60_000)));
}

/** Whether a guardrail refused the step, rather than the step just not working (no such element, too many steps). */
const refusedByGuard = (step: TriedStep): boolean =>
	step.refused !== null && guardRefusals.some((sentence) => step.refused?.startsWith(sentence));

/**
 * A screen a replay left for Claude: with the recipe that failed (null when there was none), the recipe when it holds a
 * step by hand (never replayed alone: Claude plays it with the replay tool), and whether the replay blocked a write.
 */
type Left = { wanted: Wanted; failed: Recipe | null; hand: Recipe | null; blocked: boolean };

type Replayed =
	| { ok: true; png: Buffer; report: MaskReport; blocked: BlockedWrite[] }
	/** `shotFailed`: the replay reached the screen and only the screenshot failed, so the recipe is fine. */
	| { ok: false; reason: string; expired: boolean; shotFailed: boolean; blocked: BlockedWrite[] };

export async function takeFlow(job: FlowJob, deps: FlowDeps): Promise<FlowOutcome> {
	const { project, flow, usesSession } = job;
	const [defaultVariant, ...otherVariants] = job.variants;

	if (!defaultVariant) throw new Error('A flow needs at least one variant.');

	// Cancel stops every replay and Claude run; the time limit only Claude's runs, all of them together.
	const { signal } = job;
	let claudeMs = 0;
	const claudeTimeLeft = () => deps.flowTimeoutMs - claudeMs;
	const outcome: FlowOutcome = {
		taken: 0,
		couldnt: 0,
		recipeBroke: 0,
		images: 0,
		missedImages: [],
		blocked: [],
		selectorHits: {},
		invalid: [],
		expired: false,
	};
	/** Per screen id, what each selector matched in its images. */
	const hits = new Map<string, Record<string, number>>();
	/** Per screen id, the variants this run saved an image of. */
	const saved = new Map<string, Set<string>>();
	const refOf = (screen: Screen): ScreenRef => ({ flowId: flow.id, screenId: screen.id });

	type ClaudeRun = Awaited<ReturnType<typeof claudeRun>>;

	function addBlocked(blocked: BlockedWrite[]) {
		for (const write of blocked) {
			const same = outcome.blocked.find((seen) => seen.method === write.method && seen.path === write.path);

			if (same) same.count += write.count;
			else outcome.blocked.push({ ...write });
		}
	}

	async function saveImage(wanted: Wanted, variant: Variant, png: Buffer, masked: MaskReport, takenAt: string) {
		const { screen, place } = wanted;

		await deps.captures.saveImage(project.id, refOf(screen), variant.name, png, {
			file: captureFile(project.screenshotFolder, flow.id, place, screen.id, variant.name),
			folder: project.screenshotFolder,
			takenAt,
			commit: deps.commit,
			masked,
		});
		outcome.images += 1;
		saved.set(screen.id, (saved.get(screen.id) ?? new Set()).add(variant.name));

		const counts = hits.get(screen.id) ?? {};

		for (const [selector, count] of Object.entries(masked.selectors))
			counts[selector] = (counts[selector] ?? 0) + count;
		hits.set(screen.id, counts);
		for (const selector of masked.invalid) if (!outcome.invalid.includes(selector)) outcome.invalid.push(selector);
	}

	/** Saves one image; a failed save is that image's alone, so the rest of the run goes on. */
	async function trySave(...args: Parameters<typeof saveImage>): Promise<boolean> {
		try {
			await saveImage(...args);

			return true;
		} catch {
			return false;
		}
	}

	async function record(
		screen: Screen,
		result: ScreenOutcome,
		reason: string | null,
		tried: TriedStep[],
		blocked: boolean,
		/** The model Claude tried the screen on; none for a replay. */
		model?: ModelChoice
	) {
		const attempt: ScreenAttempt = {
			at: deps.now(),
			outcome: result,
			reason,
			tried,
			blockedWrites: blocked,
			...(model ? { model } : {}),
		};

		await deps.captures.recordAttempt(project.id, refOf(screen), attempt);
		if (result === 'taken' || result === 'recipe-fixed') outcome.taken += 1;
		else outcome.couldnt += 1;
		if (result === 'recipe-broke') outcome.recipeBroke += 1;
	}

	/** True when the saved session is gone; a check that fails says nothing about it. */
	async function sessionGone(): Promise<boolean> {
		return !(await deps.checkSession().catch(() => true));
	}

	/** Plays a recipe in a fresh context of the variant and, when it reaches the screen, takes the shot. */
	async function replay(variant: Variant, recipe: Recipe): Promise<Replayed> {
		const { context, page, guard, settle } = await openFlowContext(deps.browser, {
			variant,
			storageStatePath: usesSession ? deps.sessionPath : null,
			guard: {
				base: project.testAddress,
				allowFormSubmit: project.allowFormSubmit,
				allowedWritePaths: project.allowedWritePaths,
			},
		});
		// A replay has no way to be told to stop; a closed page ends it at its next step.
		const stop = () => void context.close().catch(() => undefined);

		signal.addEventListener('abort', stop, { once: true });
		if (signal.aborted) stop();

		// One session check per replay, shared by the replay and the checks around the shot.
		let asked = false;
		const askOnce = async () => (asked ? false : ((asked = true), sessionGone()));

		/**
		 * Null while the page stayed on the test host and the guard stopped nothing. Otherwise the replay
		 * fails: off host as expired when, in a session flow, the session check says the saved session is
		 * gone (a single sign-on), else as off host; anything else the guard stopped (a pop-up) for what
		 * it is, with no session check.
		 */
		const guardStopped = async (): Promise<Replayed | null> => {
			const refusal = guard.takeRefusal();
			const failed = (reason: string, expired: boolean): Replayed => ({
				ok: false,
				reason,
				expired,
				shotFailed: false,
				blocked: guard.blockedWrites(),
			});

			if (refusal === guardSentences.offHost || !isSameHost(page.url(), project.testAddress)) {
				const gone = usesSession && (await askOnce());

				return failed(gone ? savedLoginGone : guardSentences.offHost, gone);
			}

			return refusal ? failed(refusal, false) : null;
		};

		try {
			const result = await replayRecipe(page, recipe, {
				testAddress: project.testAddress,
				language: variant.language,
				guard,
				allowFormSubmit: project.allowFormSubmit,
				settle,
				...(usesSession ? { sessionGone: askOnce } : {}),
			});

			if (!result.ok) return { ...result, shotFailed: false, blocked: guard.blockedWrites() };

			// Once more right before the masking, so nothing arrives between it and the shot.
			await settle();

			// A page that went to another host or opened a pop-up since the replay's end check is never photographed.
			const before = await guardStopped();

			if (before) return before;

			const shot = await maskedScreenshot(page, project.masking).catch(() => null);

			// Nor one that did so during the shot: the picture may show the way there or back, so it is dropped.
			const during = await guardStopped();

			if (during) return during;

			if (shot) return { ok: true, ...shot, blocked: guard.blockedWrites() };

			return {
				ok: false,
				reason: "Couldn't take the screenshot.",
				expired: false,
				shotFailed: true,
				blocked: guard.blockedWrites(),
			};
		} finally {
			signal.removeEventListener('abort', stop);
			addBlocked(guard.blockedWrites());
			await context.close().catch(() => undefined);
		}
	}

	/**
	 * Replays each screen's recipe in the variant. Returns the screens taken and the ones left over,
	 * with the recipe that failed for each (null when there was none). Stops early on an expiry or
	 * when the flow is stopped.
	 */
	async function replayAll(variant: Variant, screens: Wanted[]) {
		const left: Left[] = [];
		const taken: Wanted[] = [];
		/** Leaves this screen and the rest untried; a recipe already broken stays so. */
		const stopAt = (index: number) =>
			left.push(
				...screens.slice(index).map((rest) => {
					const recipe = recipeFor(rest.screen, variant);

					return {
						wanted: rest,
						failed: recipe?.broken ? recipe : null,
						hand: recipe && hasHandStep(recipe) ? recipe : null,
						blocked: false,
					};
				})
			);

		for (const [index, wanted] of screens.entries()) {
			const recipe = recipeFor(wanted.screen, variant);

			if (recipe && hasHandStep(recipe)) {
				left.push({ wanted, failed: recipe.broken === null ? null : recipe, hand: recipe, blocked: false });
				continue;
			}
			if (!recipe || recipe.broken !== null) {
				left.push({ wanted, failed: recipe, hand: null, blocked: false });
				continue;
			}
			if (signal.aborted) {
				stopAt(index);
				break;
			}

			// A pause asked between screens holds the run here.
			await deps.desk.gate(signal);
			if (signal.aborted) {
				stopAt(index);
				break;
			}

			deps.onScreen(wanted.screen.name);

			const at = deps.now();
			const result = await replay(variant, recipe);

			if (result.ok) {
				if (await trySave(wanted, variant, result.png, result.report, at)) {
					taken.push(wanted);
					if (variant === defaultVariant) await record(wanted.screen, 'taken', null, [], result.blocked.length > 0);
				} else if (variant === defaultVariant) {
					await record(wanted.screen, 'couldnt', saveFailed, [], result.blocked.length > 0);
				}
				continue;
			}

			// Stopped from outside: the recipe is not to blame.
			if (signal.aborted) {
				stopAt(index);
				break;
			}
			if (result.expired) {
				outcome.expired = true;
				stopAt(index);
				break;
			}
			// The screen was reached; only its screenshot failed. The recipe is kept as it is.
			if (result.shotFailed) {
				if (variant === defaultVariant) {
					await record(wanted.screen, 'couldnt', result.reason, [], result.blocked.length > 0);
				}
				continue;
			}

			const kept = keptAs(wanted.screen, variant);

			// A recipe shared by all variants that fails in another one is still good for the default.
			if (kept !== undefined) await deps.recipes.markBroken(project.id, refOf(wanted.screen), kept, result.reason);
			left.push({
				wanted,
				failed: { ...recipe, broken: result.reason },
				hand: null,
				blocked: result.blocked.length > 0,
			});
		}

		return { taken, left };
	}

	let book: RecipeBook = await deps.recipes.get(project.id);
	const recipesOf = (screen: Screen) => book.screens[screenStoreKey(flow.id, screen.id)];
	// Only the project's first variant, not the run's first, reads and writes the shared recipe.
	const sharedName = variantList(project.variants)[0]?.name;
	const isShared = (variant: Variant) => variant.name === sharedName;
	const ownRecipe = (screen: Screen, variant: Variant): Recipe | undefined => {
		const own = recipesOf(screen)?.byVariant;

		return own && Object.hasOwn(own, variant.name) ? own[variant.name] : undefined;
	};
	/** The recipe a variant replays: the shared one for the first variant, else its own or the shared one. */
	const recipeFor = (screen: Screen, variant: Variant): Recipe | null =>
		(isShared(variant) ? null : ownRecipe(screen, variant)) ?? recipesOf(screen)?.recipe ?? null;
	/**
	 * What the recipe a variant replays is kept under: null for the shared one in the first variant, the
	 * variant's name for its own, undefined for the shared one replayed in another variant.
	 */
	const keptAs = (screen: Screen, variant: Variant): string | null | undefined =>
		isShared(variant) ? null : ownRecipe(screen, variant) ? variant.name : undefined;

	// 1. The run's first variant, by replay.
	const first = await replayAll(defaultVariant, job.screens);
	const taken = [...first.taken];
	// The variants of the run in each language: a pass with a step by hand takes all of one language's at once.
	const groups = byLanguage(job.variants);
	const firstGroup = groups[0] ?? [defaultVariant];
	/** The screens a Claude run took with a step by hand: never replayed alone, so their other variants came from that run. */
	const handTaken = new Set<string>();

	// 2. The default variant, by Claude: on the flow's model, then once more on Opus for the screens it couldn't reach.
	if (first.left.length) {
		const run =
			outcome.expired || signal.aborted ? null : await claudeRun(defaultVariant, first.left, { variants: firstGroup });

		for (const id of run?.handCaptured ?? []) handTaken.add(id);
		const unreached = await recordClaudeRun(run, first.left, deps.model, { holdUnreached: canRetry(run) });

		if (unreached.length) {
			const budget = opusRetryBudgetMs(deps.flowTimeoutMs, unreached.length, first.left.length);
			const retry = await claudeRun(defaultVariant, unreached, { budgetMs: budget, variants: firstGroup });

			for (const id of retry.handCaptured) handTaken.add(id);
			await recordClaudeRun(retry, unreached, 'opus');
		}
	}

	// 3. The other variants of the screens taken. A failure here never changes a screen's attempt.
	const inOrder = job.screens.filter((wanted) => taken.includes(wanted));

	for (const variant of otherVariants) {
		if (outcome.expired || signal.aborted || !inOrder.length) break;

		book = await deps.recipes.get(project.id);

		const group = groups.find((members) => members.includes(variant)) ?? [variant];
		// The first variant of another language is a pass of its own, with the screens taken by hand; for the rest of
		// a language those screens were taken in the pass.
		const leader = group[0] === variant;
		const screens = leader ? inOrder : inOrder.filter(({ screen }) => !handTaken.has(screen.id));

		if (!screens.length) continue;

		const { left } = await replayAll(variant, screens);

		if (left.length && !outcome.expired && !signal.aborted && claudeTimeLeft() > 0) {
			await claudeRun(variant, left, { variants: leader ? group : [variant] });
		}
	}

	// Each screen taken should have an image in every variant; a variant left out keeps its old one.
	if (!signal.aborted) {
		for (const { screen } of inOrder) {
			for (const variant of job.variants) {
				if (!saved.get(screen.id)?.has(variant.name)) outcome.missedImages.push(`${screen.name} at ${variant.name}`);
			}
		}
	}

	for (const selector of new Set([...hits.values()].flatMap((counts) => Object.keys(counts)))) {
		outcome.selectorHits[selector] = job.screens
			.filter(({ screen }) => hits.has(screen.id))
			.map(({ screen }) => hits.get(screen.id)?.[selector] ?? 0);
	}

	return outcome;

	/**
	 * Whether the screens a first try left get a try on Opus. Never after an expired login, a cancel or
	 * the app stopping the run for what it used (a plan limit included), and never when a guardrail
	 * refused any step of the run: the log doesn't say which screen a step was for, so none of the screens
	 * left is tried again. Nor after a run in which the designer was asked: a new session would ask for the same
	 * step again. A stronger model never gets to push past a guard. Any other refusal (a missing element, the step
	 * budget) is what the retry is for.
	 */
	function canRetry(run: ClaudeRun | null): boolean {
		return (
			run !== null &&
			deps.retryOnOpus &&
			deps.model !== 'opus' &&
			!outcome.expired &&
			!signal.aborted &&
			!deps.stopped() &&
			!run.guardRefused &&
			!run.asked
		);
	}

	/**
	 * Records what a Claude run did for each screen it was given, and adds the ones it took to `taken`.
	 * With `holdUnreached`, the screens it couldn't reach are not recorded but returned, for the retry:
	 * their attempt is recorded once, from the retry's result. That includes a screen whose recipe broke:
	 * `recipe-fixed` when the retry reaches it, `recipe-broke` when it doesn't.
	 */
	async function recordClaudeRun(
		run: ClaudeRun | null,
		items: Left[],
		model: ModelChoice,
		{ holdUnreached = false }: { holdUnreached?: boolean } = {}
	): Promise<Left[]> {
		const held: Left[] = [];
		// Only a screen Claude was asked about names a model.
		const asked = run ? model : undefined;

		for (const item of items) {
			const { wanted, failed, blocked } = item;
			const { screen } = wanted;
			const captured = run?.captured.get(screen.id);
			const unsaved = run?.unsaved.get(screen.id);
			const broke = failed !== null;

			if (unsaved) {
				await record(screen, 'couldnt', saveFailed, unsaved.tried, blocked || unsaved.blocked, asked);
				continue;
			}

			if (captured) {
				await record(
					screen,
					broke ? 'recipe-fixed' : 'taken',
					null,
					captured.tried,
					blocked || captured.blocked,
					asked
				);
				taken.push(wanted);
				continue;
			}

			const reason = notTakenReason(run, screen);

			// Cancel leaves the screens not reached as they were.
			if (reason === null) continue;
			if (holdUnreached) {
				held.push({ ...item, blocked: blocked || !!run?.blocked });
				continue;
			}

			await record(
				screen,
				broke ? 'recipe-broke' : 'couldnt',
				reason,
				run?.leftTried ?? [],
				blocked || !!run?.blocked,
				asked
			);
		}

		return held;
	}

	/** Why a screen a Claude run did not capture wasn't taken; null when the flow was cancelled. */
	function notTakenReason(run: ClaudeRun | null, screen: Screen): string | null {
		const answer = run?.answers.get(screen.id) ?? null;

		if (outcome.expired) return expiredReason;
		if (run?.timedOut && !signal.aborted) return guardSentences.tooManySteps;
		if (signal.aborted) return null;
		if (run && run.failure !== null) return run.failure;
		if (!answer) return unanswered;

		return answer.outcome === 'reached' ? reachedWithoutShot : answer.reason;
	}

	/**
	 * One `claude -p` for the screens left in a variant. What it captured is saved, also when the run
	 * failed or was stopped. Its recipes are kept for every variant (the default) or for this one.
	 *
	 * `budgetMs`: set for the retry on Opus, which gets a time budget of its own instead of what is left of the flow's.
	 * `variants`: the variants of one language to take in a single pass, the first being `variant`; a step by hand
	 * done in the pass is then taken in all of them.
	 *
	 * The time the designer was waited for is not the run's: it counts neither against the budget nor in `claudeMs`.
	 */
	async function claudeRun(
		variant: Variant,
		left: Left[],
		{ budgetMs: retryBudgetMs, variants = [variant] }: { budgetMs?: number; variants?: Variant[] } = {}
	) {
		const runDir = path.join(deps.dataDir, 'runs', randomUUID());
		const screens = left.map(({ wanted }) => wanted);
		let ticker: ReturnType<typeof setInterval> | undefined;
		let clock: ReturnType<typeof setInterval> | undefined;
		let stopWatching: (() => void) | undefined;
		/** Set when the run is over, so a check still in flight never reports a screen after it. */
		let runEnded = false;

		if (!project.appRepo) throw new Error('The project has no app repo.');

		const cwd = project.appRepo;

		try {
			await writeRunSettings(runDir, {
				flow: { id: flow.id, name: flow.name, start: flow.start, usesSession },
				screens: screens.map(({ screen }) => ({ id: screen.id, name: screen.name, kind: screen.kind })),
				variant,
				masking: project.masking,
				allowFormSubmit: project.allowFormSubmit,
				allowedWritePaths: project.allowedWritePaths,
				stepBudget,
				visible: left.some(({ hand }) => hand !== null),
				handWaitMs: deps.handWaitMs ?? defaultHandWaitMs,
				variants,
				recipes: Object.fromEntries(
					left.flatMap(({ wanted, failed, hand }): [string, Pick<Recipe, 'steps' | 'end'>][] => {
						const recipe = hand ?? failed;

						return recipe ? [[wanted.screen.id, { steps: recipe.steps, end: recipe.end }]] : [];
					})
				),
			});

			const mcpConfig = await writeMcpConfig(runDir, {
				[toolServerEnv.endpoint]: deps.endpoint,
				[toolServerEnv.runDir]: runDir,
				[toolServerEnv.base]: project.testAddress,
				[toolServerEnv.session]: usesSession ? (deps.sessionPath ?? '') : '',
			});
			const hints = new Map(
				left.flatMap(({ wanted, failed, hand }): [string, RecipeStep[]][] =>
					failed && !hand ? [[wanted.screen.id, failed.steps]] : []
				)
			);
			const prompt = capturePrompt({
				base: project.testAddress,
				flow,
				screens: screens.map(({ screen }) => screen),
				hints,
				stored: new Set(left.flatMap(({ wanted, hand }) => (hand ? [wanted.screen.id] : []))),
				variant,
				masking: detectors.filter((detector) => project.masking.detectors[detector]),
				allowFormSubmit: project.allowFormSubmit,
				stepBudget,
			});

			const progress = async () => {
				for (const [index, { screen }] of screens.entries()) {
					const there = await exists(capturedPng(runDir, index));

					if (runEnded) return;
					if (!there) return deps.onScreen(screen.name);
				}
			};

			void progress();
			ticker = setInterval(() => void progress(), progressEveryMs);

			stopWatching = deps.desk.watch(runDir, {
				id: flow.id,
				name: flow.name,
				screens: screens.map(({ screen }) => ({ id: screen.id, name: screen.name })),
			});

			const startedAt = Date.now();
			const budget = Math.max(retryBudgetMs ?? claudeTimeLeft(), 0);
			const timeout = new AbortController();
			const spent = () => Date.now() - startedAt - deps.desk.waitedMs();
			const check = () => {
				if (spent() >= budget) timeout.abort();
			};

			check();
			clock = setInterval(check, clockEveryMs);
			const args = captureArgs({
				prompt,
				mcpConfig,
				dataDir: deps.dataDir,
				model: retryBudgetMs === undefined ? deps.model : 'opus',
			});
			const result = await deps
				.runClaude(args, { cwd, signal: AbortSignal.any([signal, timeout.signal]), timeoutMs: claudeRunLimitMs })
				.catch((error: unknown): RunResult => ({ ok: false, code: null, stdout: '', stderr: firstLine(error) }));

			stopWatching();
			stopWatching = undefined;
			clearInterval(clock);

			// The retry's time is its own: the other variants still have what the first try left.
			if (retryBudgetMs === undefined) claudeMs += Math.max(spent(), 0);
			runEnded = true;
			clearInterval(ticker);

			// Screenshots already taken are kept, whatever happened to the run.
			const output = await readRunOutput(runDir);

			if (output.expired) outcome.expired = true;
			addBlocked(output.blocked);

			const parsed = result.ok ? parseCaptureResult(result.stdout) : null;
			const answers = new Map<string, { outcome: 'reached' | 'couldnt'; reason: string }>();

			if (parsed?.ok) {
				// Only the screens asked for, and each one's first answer.
				for (const answer of parsed.screens) {
					if (screens.some(({ screen }) => screen.id === answer.id) && !answers.has(answer.id)) {
						answers.set(answer.id, answer);
					}
				}
			}

			const captured = new Map<string, { tried: TriedStep[]; blocked: boolean }>();
			/** The screens taken with a step by hand. */
			const handCaptured = new Set<string>();
			/** The screens Claude reached whose screenshot could not be saved. */
			const unsaved = new Map<string, { tried: TriedStep[]; blocked: boolean }>();
			const order = [...output.captured].sort((a, b) => a.at.localeCompare(b.at));

			for (const [index, shot] of order.entries()) {
				const wanted = screens[shot.index];

				if (!wanted) continue;

				const reached = {
					tried: triedAfter(output.log, order[index - 1]?.screenId ?? null),
					blocked: output.blocked.length > 0,
				};

				// The recipe works whether or not the image could be saved, and its store is a separate file.
				const savedImage = await trySave(
					wanted,
					variant,
					await readFile(capturedPng(runDir, shot.index)),
					shot.report,
					shot.at
				);

				// A step by hand was done in this pass: the other widths and themes were taken on the same page.
				for (const [place, other] of shot.others.entries()) {
					const target = variants.find((candidate) => candidate.name === other.variant);
					const png = await readFile(capturedOtherPng(runDir, shot.index, place + 1)).catch(() => null);

					if (target && png) await trySave(wanted, target, png, other.report, shot.at);
				}
				if (savedImage && hasHandStep(shot.recipe)) handCaptured.add(wanted.screen.id);

				await deps.recipes.save(project.id, refOf(wanted.screen), isShared(variant) ? null : variant.name, shot.recipe);
				if (savedImage) captured.set(wanted.screen.id, reached);
				else unsaved.set(wanted.screen.id, reached);
			}

			return {
				captured,
				unsaved,
				handCaptured,
				answers,
				failure: parsed?.ok ? null : parsed ? parsed.message : claudeFailure(result, 'reach the screens'),
				leftTried: triedAfter(output.log, order.at(-1)?.screenId ?? null),
				/** A guardrail refused a step anywhere in the run, whichever screen it was for. */
				guardRefused: output.log.some(refusedByGuard),
				blocked: output.blocked.length > 0,
				/** The designer was asked for a step during the run, however it ended. */
				asked: deps.desk.asked(),
				/** The run was cut off by its time limit. */
				timedOut: timeout.signal.aborted,
			};
		} finally {
			runEnded = true;
			clearInterval(ticker);
			clearInterval(clock);
			stopWatching?.();
			await rm(runDir, { recursive: true, force: true });
		}
	}
}

/** The tool calls made after the screen captured before (null: from the start), as the record keeps them. */
function triedAfter(log: LogLine[], previous: string | null): TriedStep[] {
	return log
		.filter((line) => line.afterCapture === previous)
		.map(({ tool, detail, refused }) => ({ tool, detail, refused }));
}

const exists = (file: string) =>
	access(file).then(
		() => true,
		() => false
	);
