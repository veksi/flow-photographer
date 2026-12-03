import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { compareVariant, reviewIsStale } from '../shared/design.ts';
import { screenStoreKey } from '../shared/screen-key.ts';
import type {
	AppSettings,
	DesignLink,
	DesignReviewEvent,
	DesignReviewView,
	FlowList,
	ScreenRef,
	StoredDesignReview,
} from '../shared/types.ts';
import { variantList } from '../shared/variants.ts';
import type { CaptureStore } from './captures.ts';
import { pngSize } from './captures.ts';
import { claudeFailure, runClaude as defaultRunClaude } from './claude.ts';
import type { RunClaude } from './claude.ts';
import { parseReviewResult, reviewArgs, reviewPrompt, screenshotName, userAllowRules } from './design-review-claude.ts';
import type { ReviewAnswer } from './design-review-claude.ts';
import type { DesignStore } from './design-store.ts';
import { prefixesFromDenials } from './figma-tools.ts';
import type { FigmaTools } from './figma-tools.ts';
import type { FlowStore } from './flows.ts';
import type { ProjectStore } from './projects.ts';
import type { RunResult } from './run.ts';
import { defaultSettings } from './settings.ts';
import { noUsage, stoppedMessage } from './usage.ts';
import type { HubRun, UsageHub } from './usage.ts';

/**
 * "Compare with design": Claude looks at a screen's latest screenshot and its Figma frame, and lists where they
 * differ. One comparison runs at a time, app-wide, and only on a click.
 *
 * Claude gets a temporary folder that holds a copy of the screenshot and nothing else, may read only there, and
 * may call only the Figma connector's session and read tools. The review is kept with the hash of the bytes Claude saw, so a
 * screenshot taken while it ran makes it out of date.
 */

export type DesignReviewManager = ReturnType<typeof createDesignReviewManager>;

export const runningMessage = 'Claude is comparing with the design…';

const timeoutMs = 5 * 60_000;
const noCapture = 'Take a screenshot of this screen first.';

/** Whether the screen can be taken: in a flow that is not hidden, and not deleted. A missing screen still is. */
export function isLiveScreen(list: FlowList, ref: ScreenRef): boolean {
	const flow = list.flows.find((item) => item.id === ref.flowId && item.state === 'active');

	return Boolean(flow?.screens.some((screen) => screen.id === ref.screenId && !screen.deleted));
}

const own = <T>(record: Record<string, T> | undefined, key: string): T | undefined =>
	record && Object.hasOwn(record, key) ? record[key] : undefined;

/** The frame width a stored review learned, only while the screen is still linked to the frame it was made for. */
function frameWidthFor(
	review: StoredDesignReview | null | undefined,
	link: DesignLink | null | undefined
): number | null {
	const same = review && link && review.fileKey === link.fileKey && review.nodeId === link.nodeId;

	return same ? (review.result.frame?.width ?? null) : null;
}

export function createDesignReviewManager({
	projects,
	flows,
	captures,
	design,
	figma,
	emit,
	dataDir,
	runClaude = defaultRunClaude,
	allowRules = userAllowRules,
	now = () => new Date().toISOString(),
	settings = async () => defaultSettings,
	usage = noUsage,
}: {
	projects: ProjectStore;
	flows: FlowStore;
	captures: CaptureStore;
	design: DesignStore;
	figma: FigmaTools;
	emit: (event: DesignReviewEvent) => void;
	/** The app's own data folder, which Claude may not read, nor the project's app repo and screenshot folder. */
	dataDir: string;
	runClaude?: RunClaude;
	/** The allow rules of the designer's own Claude settings. */
	allowRules?: () => Promise<string[]>;
	now?: () => string;
	/** The app's settings, read once when a comparison starts. */
	settings?: () => Promise<AppSettings>;
	/** Follows what the comparison uses of the designer's Claude plan, and can stop it. */
	usage?: UsageHub;
}) {
	let current: { projectId: string; ref: ScreenRef; controller: AbortController } | null = null;

	async function start(projectId: string, ref: ScreenRef): Promise<void> {
		let run: HubRun | null = null;
		/** How the comparison ended, for the usage log: the state of its last event. */
		let outcome: 'done' | 'failed' | 'cancelled' = 'failed';
		const send = (state: DesignReviewEvent['state'], message?: string) => {
			if (state !== 'running') outcome = state;
			emit({ projectId, flowId: ref.flowId, screenId: ref.screenId, state, ...(message ? { message } : {}) });
		};
		/** The run's signal fired: someone cancelled, or the app stopped the run for what it used. */
		const stopped = () => {
			const message = run && stoppedMessage(run);

			return message ? send('failed', message) : send('cancelled');
		};

		if (current) return send('failed', 'A comparison is already running. Wait for it or cancel it.');

		const controller = new AbortController();
		const { signal } = controller;
		let folder: string | null = null;

		current = { projectId, ref, controller };

		try {
			const project = await projects.get(projectId);

			if (!project) return send('failed', 'This project no longer exists.');
			if (!isLiveScreen(await flows.get(projectId), ref))
				return send('failed', 'This screen is no longer in the flow.');

			const key = screenStoreKey(ref.flowId, ref.screenId);
			const file = await design.get(projectId);
			const link = own(file.links, key);

			if (!link) return send('failed', 'Link a design frame first.');

			const frameWidth = frameWidthFor(own(file.reviews, key), link);
			const record = await captures.get(projectId);
			const variant = compareVariant(variantList(project.variants), own(record.screens, key)?.captures, frameWidth);
			const png = variant && (await captures.image(projectId, ref, variant.name, 'current', project.screenshotFolder));

			if (!variant || !png) return send('failed', noCapture);
			if (signal.aborted) return send('cancelled');

			send('running', runningMessage);

			folder = await mkdtemp(path.join(tmpdir(), 'flow-design-'));

			// The real path: macOS's /var is /private/var, and the read rule must name the folder Claude reads.
			const cwd = await realpath(folder);

			await writeFile(path.join(cwd, screenshotName), png);

			// The bytes just written, never the screenshot folder's file, which a capture run may replace meanwhile.
			const sha256 = createHash('sha256').update(png).digest('hex');
			const size = pngSize(png);
			const prompt = reviewPrompt({ fileKey: link.fileKey, nodeId: link.nodeId, ...size });
			const { models } = await settings();
			let offered: string[] = [];

			// Both tries of a comparison are one run.
			const tracked = (run = await usage.start({
				job: 'review',
				projectId,
				projectName: project.name,
				cancel: () => controller.abort(),
			})).wrap(runClaude);

			const compare = async (): Promise<{ result: RunResult; answer: ReviewAnswer }> => {
				offered = await figma.allowed();

				const args = reviewArgs({
					prompt,
					folder: cwd,
					figmaTools: offered,
					allowRules: await allowRules(),
					denyFolders: [dataDir, ...(project.appRepo ? [project.appRepo] : []), project.screenshotFolder],
					model: models.review,
				});
				const result = await tracked(args, { cwd, signal, timeoutMs });

				return { result, answer: parseReviewResult(result.stdout, size) };
			};

			let { result, answer } = await compare();

			if (signal.aborted) return stopped();
			// A denied Figma tool under a name not tried yet: learn it and try once more.
			if (!answer.ok && (await figma.learn(prefixesFromDenials(result.stdout), offered))) {
				if (signal.aborted) return stopped();
				({ result, answer } = await compare());
				if (signal.aborted) return stopped();
			}
			if (!answer.ok) {
				return send('failed', answer.unreadable ? claudeFailure(result, 'compare with the design') : answer.message);
			}

			const kept = await design.saveReview(
				projectId,
				ref,
				{
					result: answer.review,
					sha256,
					variant: variant.name,
					fileKey: link.fileKey,
					nodeId: link.nodeId,
					at: now(),
				},
				png
			);

			if (!kept) return send('failed', "This screen's design link was removed.");
			await figma.markWorked(now());
			send('done');
		} catch (error) {
			send('failed', error instanceof Error ? error.message : String(error));
		} finally {
			// First: a folder that can't be removed must not block every later comparison.
			current = null;
			if (folder) await rm(folder, { recursive: true, force: true }).catch(() => undefined);
			await run?.finish(outcome);
		}
	}

	/** What the window shows for a screen. Never runs Claude, nor `claude mcp list`. */
	async function view(projectId: string, ref: ScreenRef): Promise<DesignReviewView> {
		const project = await projects.get(projectId);

		if (!project) return { link: null, review: null, stale: false, variant: null, image: null };

		const key = screenStoreKey(ref.flowId, ref.screenId);
		const [file, record] = await Promise.all([design.get(projectId), captures.get(projectId)]);
		const link = own(file.links, key) ?? null;
		const review = own(file.reviews, key) ?? null;
		const variants = variantList(project.variants);
		const screenCaptures = own(record.screens, key)?.captures;
		const variant = compareVariant(variants, screenCaptures, frameWidthFor(review, link));

		if (review) {
			// A variant the project no longer takes is never taken again, so its review must not look current.
			const current = variants.some((item) => item.name === review.variant);

			return {
				link,
				review,
				stale: reviewIsStale(review, link, current ? own(screenCaptures, review.variant) : undefined),
				variant: variant?.name ?? null,
				// The picture the areas were drawn on, or none: never the current capture under old areas.
				image: await design.reviewImage(projectId, review.sha256),
			};
		}

		return {
			link,
			review: null,
			stale: false,
			variant: variant?.name ?? null,
			image: variant ? await captures.image(projectId, ref, variant.name, 'current', project.screenshotFolder) : null,
		};
	}

	return {
		start,
		view,

		/** The screen being compared for this project, or null: what a window opened mid-run asks, as it saw no event. */
		running(projectId: string): ScreenRef | null {
			return current?.projectId === projectId ? current.ref : null;
		},

		cancel() {
			current?.controller.abort();
		},

		/** Stops the comparison when it is this screen's, as when the screen is unlinked. */
		cancelScreen(projectId: string, ref: ScreenRef) {
			if (
				current?.projectId === projectId &&
				current.ref.flowId === ref.flowId &&
				current.ref.screenId === ref.screenId
			) {
				current.controller.abort();
			}
		},

		/** Stops the comparison when it is one of this project's, as when the project is deleted. */
		cancelProject(projectId: string) {
			if (current?.projectId === projectId) current.controller.abort();
		},
	};
}
