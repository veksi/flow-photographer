import { accessValues, screenKinds } from '../shared/types.ts';
import type { Access, AppSettings, FlowList, ModelChoice, Project, ScanEvent, Stack } from '../shared/types.ts';
import { isSameHost } from './address.ts';
import { claudeFailure, readOnlyArgs, runClaude as defaultRunClaude } from './claude.ts';
import type { RunClaude } from './claude.ts';
import type { FlowStore } from './flows.ts';
import { isStartPath, maxFiles } from './flow-limits.ts';
import { parseScanResult } from './flows.ts';
import { createProber } from './probe.ts';
import type { Prober, ProbeResult } from './probe.ts';
import type { ScanSummary } from './merge-scan.ts';
import { maxStoredFlows, maxStoredScreens, normalizedPath, parseKey } from './merge-scan.ts';
import type { ProjectStore } from './projects.ts';
import type { RunResult } from './run.ts';
import { defaultSettings, effortFor } from './settings.ts';
import { detectStacks } from './stack.ts';
import { noUsage, stoppedMessage } from './usage.ts';
import type { HubRun, UsageHub } from './usage.ts';

/**
 * "Scan project": Claude reads the app repo once and suggests its flows and screens, then the app
 * checks which flows start behind the login.
 *
 * Claude runs headless (`claude -p`) on the designer's own Claude login, with read-only tools, in
 * the app repo. It may never read `.env` files or keys: the settings deny them, and the prompt says
 * so too. The repo's own Claude settings and hooks are not loaded. The app never sends Claude a
 * password, a session or a cookie.
 */

export type ScanManager = ReturnType<typeof createScanManager>;

/** The hidden item a new flow or screen looks like. Optional on the item; both parts are required when given. */
const similarTo = {
	type: 'object',
	properties: { id: { type: 'string' }, reason: { type: 'string' } },
	required: ['id', 'reason'],
};

/** Up to `maxFiles` repo-relative paths. */
const filePaths = { type: 'array', items: { type: 'string' }, maxItems: maxFiles };

const schema = {
	type: 'object',
	properties: {
		flows: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					id: { type: 'string' },
					name: { type: 'string' },
					start: { type: 'string' },
					access: { enum: accessValues },
					similarTo,
					files: filePaths,
					screens: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								id: { type: 'string' },
								name: { type: 'string' },
								kind: { enum: screenKinds },
								similarTo,
							},
							required: ['id', 'name', 'kind'],
						},
					},
				},
				required: ['id', 'name', 'start', 'access', 'files', 'screens'],
			},
		},
		sharedFiles: filePaths,
	},
	required: ['flows', 'sharedFiles'],
};

/** Where each stack keeps its routes and guards, so Claude knows where to look. */
const stackHints: Record<Stack, string> = {
	next: 'This project uses Next. Routes are the folders and files under `app/` and `pages/`; `middleware.ts` holds the guards.',
	nuxt: 'This project uses Nuxt. Routes are the files under `pages/`; guards are in `middleware/` and `definePageMeta`.',
	react:
		'This project uses React. Routes are in the `react-router` route config (`createBrowserRouter`, `<Route>`); guards are wrapper components.',
	angular:
		'This project uses Angular. Routes are `Routes` arrays (`RouterModule.forRoot` and `forChild`, `provideRouter`), with `canActivate` guards and lazy `loadChildren`.',
	vue: 'This project uses Vue. Routes are the `vue-router` `routes` array; guards are `beforeEach` hooks.',
};

/** The refused items and the ones waiting for a decision, by id and start path or name, so a rescan can name them the same. */
function rememberedItems(list: FlowList): string {
	const parsed = (keys: string[]) => keys.map(parseKey).filter((item) => item !== null);

	return JSON.stringify({
		refused: parsed(list.resolved),
		pending: parsed(list.conflicts.map((conflict) => conflict.id)),
	});
}

function prompt(list: FlowList, stacks: Stack[]): string {
	const existing = list.flows.map((flow) => ({
		id: flow.id,
		name: flow.name,
		start: flow.start,
		state: flow.state,
		screens: flow.screens.map((screen) => ({ id: screen.id, name: screen.name, deleted: screen.deleted })),
	}));

	const remembered =
		list.resolved.length || list.conflicts.length
			? `\n\nThe designer refused some new items, and others wait for their decision. When you find one of these again, return it with exactly the id listed below, so the app knows it.\nRemembered items (JSON):\n${rememberedItems(list)}`
			: '';

	return `You are helping a designer list the screens of the web app in this repository, so they can take screenshots of them later.

Read the code (routes, pages, navigation, route guards) and return the app's user flows. A flow is a task a user does, such as "Log in" or "Create an offer". For each flow give:
- id: reuse the id from the existing list below when it is the same flow; otherwise a short kebab-case id.
- name: short, in the words of the UI.
- start: the URL path where the flow starts, such as /offers/new. Use example values for path parameters.
- access: "logged-in" when the start page is behind the login (a route guard, auth middleware, a protected layout), "logged-out" when it is public, "unknown" when you can't tell.
- files: up to ${maxFiles} paths, relative to this repository, of the source files this flow's screens come from: its pages, the components they use, the route config and the guards.
- screens: in the order a user sees them. Include each page, and the states worth a screenshot: an empty list, a validation error, an open modal, a filled-in form, a success message. Give each an id (reuse existing ones), a name a designer would recognise, and kind "page" or "state".

Also return sharedFiles: up to ${maxFiles} paths of files a change to which changes every screen, such as global styles, the theme, translation files, the main layout and package.json.

Rules: only read files. Never open .env files, keys or credentials. Return at most ${maxStoredFlows} flows and ${maxStoredScreens} screens per flow. Leave out debug and error pages unless they belong to a flow.${stacks.map((stack) => `\n\n${stackHints[stack]}`).join('')}

Existing list (JSON):
${JSON.stringify(existing)}

Do not return flows whose state is ignored or deleted, nor screens marked deleted: the designer hid them.

Compare each flow and screen that is NOT in the existing list with the hidden ones: the ignored or deleted flows, and the deleted screens of the flow it belongs to. When a new one looks like the same thing as a hidden one (the same purpose, the same page, a renamed route), return it anyway and set its similarTo to the hidden item's id and a one-line reason, such as {"id": "sign", "reason": "The same signing page under a new route."}. Leave similarTo out when it is not alike. Never set similarTo to an id that is not hidden.

Do not return these flow ids, which the designer deleted earlier: ${JSON.stringify(list.dismissed)}${remembered}`;
}

/**
 * The `claude` arguments for a scan.
 *
 * `list` is the current list, so Claude can reuse its ids. `stacks` tell it where the routes live.
 */
export function scanArgs(list: FlowList, stacks: Stack[], denyFolders: string[], model: ModelChoice): string[] {
	return readOnlyArgs({ prompt: prompt(list, stacks), schema, denyFolders, model, effort: effortFor('scan') });
}

/**
 * What a look at a flow's start page without a session says about its access. A redirect to a
 * login page means the flow is behind the login; a login page that loads as itself is a flow for
 * logged-out users (the login itself).
 */
export function accessFromProbe(requestedUrl: string, result: ProbeResult): Access {
	if (!result.ok) return 'unknown';
	if (!result.loginPage) return 'logged-out';

	const requested = new URL(requestedUrl);
	const landed = new URL(result.url);
	// As everywhere else, the host decides, not the scheme or a leading `www.`; a trailing slash is no change.
	const redirected =
		!isSameHost(requestedUrl, result.url) || normalizedPath(requested.pathname) !== normalizedPath(landed.pathname);

	return redirected ? 'logged-in' : 'logged-out';
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** What the scan found, for the designer. */
export function doneMessage(summary: ScanSummary, firstScan: boolean): string {
	const found = firstScan
		? [plural(summary.flows, 'flow')]
		: [
				summary.flows && plural(summary.flows, 'new flow'),
				summary.screens && plural(summary.screens, 'new screen'),
			].filter(Boolean);
	const sentences = [found.length ? `Found ${found.join(' and ')}.` : 'Nothing new.'];

	if (summary.leftOut) {
		sentences.push(
			`The list is full, so ${plural(summary.leftOut, 'flow')} ${summary.leftOut === 1 ? 'was' : 'were'} left out.`
		);
	}
	if (summary.conflicts) sentences.push(`${plural(summary.conflicts, 'possible duplicate')} to review.`);

	return sentences.join(' ');
}

/** Claude's or the command's own words, for the designer. */
function failure(result: RunResult): string {
	const parsed = parseScanResult(result.stdout);

	return !parsed.ok && result.stdout ? parsed.message : claudeFailure(result, 'scan the repo');
}

/**
 * One scan at a time.
 */
export function createScanManager({
	projects,
	flows,
	emit,
	runClaude = defaultRunClaude,
	createProber: openProber = createProber,
	detect = detectStacks,
	dataDir,
	settings = async () => defaultSettings,
	usage = noUsage,
}: {
	projects: ProjectStore;
	flows: FlowStore;
	emit: (event: ScanEvent) => void;
	runClaude?: RunClaude;
	createProber?: () => Prober;
	detect?: (appRepo: string) => Promise<Stack[]>;
	/** The app's own data folder, which Claude may not read. */
	dataDir: string;
	/** The app's settings, read once when a scan starts. */
	settings?: () => Promise<AppSettings>;
	/** Follows what the scan uses of the designer's Claude plan, and can stop it. */
	usage?: UsageHub;
}) {
	let running: { projectId: string; controller: AbortController } | null = null;

	/**
	 * Checks flows whose access is still unknown by opening their start page without a session, all
	 * in one browser. Cancelling closes the browser, which ends the look in progress.
	 */
	async function checkAccess(project: Project, list: FlowList, signal: AbortSignal): Promise<Map<string, Access>> {
		const checked = new Map<string, Access>();
		const prober = openProber();
		const closeOnCancel = () => void prober.close();

		signal.addEventListener('abort', closeOnCancel);

		try {
			for (const flow of list.flows) {
				if (signal.aborted) break;
				if (flow.state !== 'active' || flow.access !== 'unknown' || flow.accessFrom === 'designer' || flow.missing)
					continue;
				// A stored start from before the check, or from an edit: never open a page on another host.
				if (!isStartPath(flow.start)) continue;

				const url = new URL(flow.start, project.testAddress).href;
				const access = accessFromProbe(
					url,
					await prober.probe({ url, testAddress: project.testAddress, storageStatePath: null })
				);

				if (access !== 'unknown') checked.set(flow.id, access);
			}
		} finally {
			signal.removeEventListener('abort', closeOnCancel);
			await prober.close();
		}

		return checked;
	}

	async function start(projectId: string): Promise<void> {
		if (running) {
			emit({ projectId, state: 'failed', message: 'A scan is already running. Wait for it or cancel it.' });

			return;
		}

		const controller = new AbortController();
		const { signal } = controller;
		let run: HubRun | null = null;
		/** How the scan ended, for the usage log: the state of its last event. */
		let outcome: 'done' | 'failed' | 'cancelled' = 'failed';
		const send = (event: ScanEvent) => {
			if (event.state === 'done' || event.state === 'failed' || event.state === 'cancelled') outcome = event.state;
			emit(event);
		};
		/** The scan's signal fired: the designer cancelled, or the app stopped the run for what it used. */
		const stopped = (): ScanEvent => {
			const message = run && stoppedMessage(run);

			return message ? { projectId, state: 'failed', message } : { projectId, state: 'cancelled' };
		};

		running = { projectId, controller };

		try {
			const project = await projects.get(projectId);

			if (!project) return send({ projectId, state: 'failed', message: 'This project no longer exists.' });
			if (!project.appRepo) {
				return send({ projectId, state: 'failed', message: 'Add the app repo to the project first (Edit).' });
			}

			send({ projectId, state: 'detecting', message: 'Checking the stack…' });

			// A failed check means no stack: the scan still works without the hints.
			const stacks = await detect(project.appRepo).catch((): Stack[] => []);

			await projects.setStacks(projectId, stacks);
			if (signal.aborted) return send({ projectId, state: 'cancelled' });

			const before = await flows.get(projectId);
			const { models } = await settings();

			// Cancelled while the project was being read.
			if (signal.aborted) return send({ projectId, state: 'cancelled' });

			send({ projectId, state: 'scanning', message: 'Claude is reading the app repo. This can take a few minutes.' });

			run = await usage.start({
				job: 'scan',
				projectId,
				projectName: project.name,
				cancel: () => controller.abort(),
			});

			const result = await run.wrap(runClaude)(scanArgs(before, stacks, [dataDir], models.scan), {
				cwd: project.appRepo,
				signal,
			});

			if (signal.aborted) return send(stopped());

			const parsed = result.ok ? parseScanResult(result.stdout) : null;

			if (!parsed?.ok) {
				return send({ projectId, state: 'failed', message: parsed?.message ?? failure(result) });
			}

			const { list, summary } = await flows.applyScan(
				projectId,
				parsed.flows,
				new Date().toISOString(),
				parsed.sharedFiles
			);

			send({ projectId, state: 'checking', message: 'Checking which flows need a login…' });
			await flows.setCheckedAccess(projectId, await checkAccess(project, list, signal));
			if (signal.aborted) return send({ projectId, state: 'cancelled' });
			send({ projectId, state: 'done', message: doneMessage(summary, before.scannedAt === null) });
		} catch (error) {
			send({ projectId, state: 'failed', message: error instanceof Error ? error.message : String(error) });
		} finally {
			running = null;
			await run?.finish(outcome);
		}
	}

	return {
		start,

		cancel() {
			running?.controller.abort();
		},

		runningProjectId() {
			return running?.projectId ?? null;
		},
	};
}
