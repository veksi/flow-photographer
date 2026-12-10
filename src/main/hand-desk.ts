import { designerTextProblem, handSentences } from '../shared/by-hand.ts';
import type { RunAnswer, RunWait } from '../shared/types.ts';
import { readWait, requestPause, writeAnswer } from './capture-tools/wait-files.ts';
import type { WaitFile } from './capture-tools/wait-files.ts';

/**
 * The app's side of a wait: it follows a Claude run's folder for the wait file its tool process writes,
 * reports it to the window, and writes the designer's answer. It also holds a run between screens when
 * the designer paused while no Claude run was going. It passes on only what the wait file holds: never
 * anything about the page.
 */

export interface HandDesk {
	/** Follows one Claude run's folder until the returned function is called. */
	watch(runDir: string, flow: { id: string; name: string; screens: { id: string; name: string }[] }): () => void;
	/** Resolves at once, unless a pause was asked for while no folder is watched: then when the designer continues, or on abort. */
	gate(signal: AbortSignal): Promise<void>;
	pause(): Promise<void>;
	/** Null when taken; else the sentence to show. */
	answer(answer: RunAnswer): Promise<string | null>;
	/** How long the watched run has waited for the designer so far, in ms. */
	waitedMs(): number;
	/** Whether the designer was asked (a wait of kind `asked` appeared) in the run watched last. */
	asked(): boolean;
}

/** What a flow's run needs of the desk. */
export type FlowDesk = Pick<HandDesk, 'watch' | 'gate' | 'waitedMs' | 'asked'>;

const nothingWaiting = 'Nothing is waiting.';

interface Watched {
	runDir: string;
	flow: { id: string; name: string; screens: { id: string; name: string }[] };
	/** The wait file as last read. */
	wait: WaitFile | null;
	/** The wait file as last read, as text: its refusal count changes it even when the window's view does not. */
	text: string | null;
	/** The wait ids an answer was written for. */
	answered: Set<string>;
	/** A pause was asked of this run and no pause wait has shown yet: the run may not have taken it. */
	pauseAsked: boolean;
	since: number;
	stopped: boolean;
	timer: NodeJS.Timeout | null;
}

export function createHandDesk({
	onWait,
	onAsked,
	pollMs = 300,
	now = Date.now,
}: {
	onWait: (wait: RunWait | null) => void;
	/** Called once per wait of kind `asked`. */
	onAsked: (wait: RunWait) => void;
	pollMs?: number;
	now?: () => number;
}): HandDesk {
	let watched: Watched | null = null;
	/** The waits of the watched run that are over, in ms. */
	let waited = 0;
	/** A pause asked while no folder was watched. */
	let holding = false;
	/** An asked wait appeared in the run watched last. */
	let askedInRun = false;
	/** The gates waiting for the designer. */
	let held: { release: () => void }[] = [];

	const between = (): RunWait => ({
		kind: 'between',
		flowId: null,
		flowName: null,
		screenName: null,
		reason: handSentences.between,
		lastNote: null,
		deadline: null,
		inexact: false,
		error: null,
	});

	function viewOf(watch: Watched, wait: WaitFile): RunWait {
		return {
			kind: wait.kind,
			flowId: watch.flow.id,
			flowName: watch.flow.name,
			screenName: watch.flow.screens.find((screen) => screen.id === wait.screenId)?.name ?? null,
			reason: wait.reason,
			lastNote: wait.lastNote,
			deadline: wait.deadline,
			inexact: wait.inexact,
			error: wait.error,
		};
	}

	/** Takes the current wait into account: the time it lasted, and the report that it is gone. */
	function endWait(watch: Watched, report = true) {
		if (!watch.wait) return;
		waited += Math.max(0, now() - watch.since);
		watch.wait = null;
		watch.text = null;
		if (report) onWait(null);
	}

	async function poll(watch: Watched) {
		const wait = await readWait(watch.runDir);

		if (watch.stopped) return;

		if (!wait) return endWait(watch);

		// The run took the pause: nothing is left to hold.
		if (wait.kind === 'paused') watch.pauseAsked = false;

		const view = viewOf(watch, wait);
		const text = JSON.stringify(wait);

		if (watch.wait?.id !== wait.id) {
			// One wait replaced by another is not a gap in between.
			endWait(watch, false);
			watch.since = now();
			watch.wait = wait;
			watch.text = text;
			onWait(view);
			if (wait.kind === 'asked') {
				askedInRun = true;
				onAsked(view);
			}

			return;
		}

		watch.wait = wait;
		if (text !== watch.text) {
			// The tool changed the wait under the same id (a refused Done adds its error and counts up): it can be answered again.
			watch.answered.delete(wait.id);
			watch.text = text;
			onWait(view);
		}
	}

	function schedule(watch: Watched) {
		if (watch.stopped) return;
		watch.timer = setTimeout(() => {
			void poll(watch)
				.catch(() => undefined)
				.then(() => schedule(watch));
		}, pollMs);
		watch.timer.unref();
	}

	/** Stops following a run; a pause it never took is held for the next gate. */
	function stopWatch(watch: Watched) {
		if (watch.stopped) return;

		if (watch.timer) clearTimeout(watch.timer);
		endWait(watch);
		watch.stopped = true;
		if (watch.pauseAsked) holding = true;
		if (watched === watch) watched = null;
	}

	function release() {
		const waiting = held;

		held = [];
		holding = false;
		onWait(null);
		for (const gate of waiting) gate.release();
	}

	return {
		watch(runDir, flow) {
			if (watched) stopWatch(watched);

			const watch: Watched = {
				runDir,
				flow,
				wait: null,
				text: null,
				answered: new Set(),
				pauseAsked: false,
				since: now(),
				stopped: false,
				timer: null,
			};

			waited = 0;
			askedInRun = false;
			watched = watch;
			// A pause asked while no run was watched takes hold at this run's next step.
			if (holding) {
				holding = false;
				watch.pauseAsked = true;
				requestPause(runDir).catch(() => {
					// Not written: keep it for the next gate instead.
					watch.pauseAsked = false;
					holding = true;
				});
			}
			void poll(watch)
				.catch(() => undefined)
				.then(() => schedule(watch));

			return () => stopWatch(watch);
		},

		gate(signal) {
			if (!holding || signal.aborted) return Promise.resolve();

			return new Promise<void>((resolve) => {
				const gate = {
					release: () => {
						signal.removeEventListener('abort', onAbort);
						resolve();
					},
				};
				const onAbort = () => {
					held = held.filter((other) => other !== gate);
					if (!held.length && holding) {
						holding = false;
						onWait(null);
					}
					gate.release();
				};

				signal.addEventListener('abort', onAbort, { once: true });
				if (!held.length) onWait(between());
				held.push(gate);
			});
		},

		async pause() {
			if (watched) {
				const watch = watched;

				if (!watch.wait) {
					watch.pauseAsked = true;
					await requestPause(watch.runDir);
				}

				return;
			}

			holding = true;
		},

		async answer({ how, note }) {
			const problem = designerTextProblem(note, 'note');

			if (problem) return problem;

			if (!watched) {
				if (!held.length) return nothingWaiting;
				if (how === 'skip') return "Skip isn't possible here.";
				release();

				return null;
			}

			const watch = watched;
			const current = watch.wait;

			if (!current || watch.answered.has(current.id)) return nothingWaiting;
			if (how === 'skip' && current.kind !== 'asked') return "Skip isn't possible here.";
			if (how === 'continue' && current.kind === 'asked') return 'Click Done, or Skip.';

			// The tool may have given up on this wait since the last look.
			const still = await readWait(watch.runDir);

			if (watch.stopped || watch.wait?.id !== current.id || still?.id !== current.id) return nothingWaiting;
			if (watch.answered.has(current.id)) return nothingWaiting;
			// Marked before the write so two answers at once write once; a write that fails can be tried again.
			watch.answered.add(current.id);
			try {
				await writeAnswer(watch.runDir, { id: current.id, how, note });
			} catch (error) {
				watch.answered.delete(current.id);
				throw error;
			}

			return null;
		},

		asked() {
			return askedInRun;
		},

		waitedMs() {
			return waited + (watched?.wait ? Math.max(0, now() - watched.since) : 0);
		},
	};
}
