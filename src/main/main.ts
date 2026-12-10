import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Notification, shell } from 'electron';
import { channels } from '../shared/bridge.ts';
import { screenStoreKey } from '../shared/screen-key.ts';
import type { LinkDesignResult } from '../shared/types.ts';
import { installBrowser } from './browser.ts';
import { createCaptureManager } from './capture.ts';
import { createCaptureStore } from './captures.ts';
import { buildingPage, ensureBuilt, forgetBuild } from './build-check.ts';
import { figmaPageOf, parseDesignLink } from './design-link.ts';
import { createDesignReviewManager, isLiveScreen } from './design-review.ts';
import { createDesignStore } from './design-store.ts';
import { devUrl } from './dev-url.ts';
import { frameAddress, isProjectVariant, pageAddress } from './figma-link.ts';
import { createFigmaPlacer } from './figma-place.ts';
import { createFigmaStore } from './figma-store.ts';
import { createFigmaTools } from './figma-tools.ts';
import { createFlowStore } from './flows.ts';
import { git } from './git.ts';
import {
	appSettingsInput,
	captureScope,
	conflictChoice,
	conflictId,
	flag,
	flowEdits,
	imageKind,
	importMode,
	itemId,
	linkText,
	projectId,
	projectInput,
	runAnswer,
	screenRefs,
	shareChoiceMap,
	shareText,
	usageDays,
	variantName,
	variantsChoice,
} from './ipc-input.ts';
import { createLinkedCompare } from './linked-compare.ts';
import { createLoginManager } from './login.ts';
import { checkOutdated } from './outdated.ts';
import { createProjectStore } from './projects.ts';
import { createRecipeStore } from './recipes.ts';
import { run } from './run.ts';
import { createScanManager } from './scan.ts';
import { createSettingsStore } from './settings.ts';
import { checkSetup, figmaItem } from './setup-check.ts';
import { clipboardShare, copyResult, createShareManager } from './share.ts';
import { maxShareBytes, shareMessages } from './share-format.ts';
import { loadShellPath } from './shell-path.ts';
import { claimSingleInstance, showOrCreateWindow } from './single-instance.ts';
import { snapshotHash } from './snapshot-hash.ts';
import { removeStaleRuns } from './stale-runs.ts';
import { appRoot, createUpdater } from './updater.ts';
import { createUsageHub } from './usage.ts';
import { createUsageStore } from './usage-store.ts';

const appName = 'Flow Photographer';

const updater = createUpdater(appRoot);

app.setName(appName);
// For snapshots and tests: keep projects and sessions in a throwaway folder.
if (process.env.FLOW_USER_DATA) app.setPath('userData', process.env.FLOW_USER_DATA);

function sendToWindows(channel: string, event: unknown) {
	for (const window of BrowserWindow.getAllWindows()) window.webContents.send(channel, event);
}

/**
 * The window shows only the app's own files. It has no Node access: everything that touches the
 * Mac goes through the few functions in `src/preload/preload.ts` (built to `dist/preload.cjs`),
 * handled here.
 */
function createWindow(dev: string | null) {
	const window = new BrowserWindow({
		width: 1200,
		height: 800,
		minWidth: 900,
		minHeight: 600,
		title: appName,
		show: false,
		webPreferences: {
			preload: path.join(appRoot, 'dist', 'preload.cjs'),
			contextIsolation: true,
			sandbox: true,
			nodeIntegration: false,
		},
	});

	window.once('ready-to-show', () => window.show());

	if (process.env.FLOW_SNAPSHOT) window.webContents.once('did-finish-load', () => void snapshotAndQuit(window));
	// Links open in the default browser, and only https ones; the window never leaves the app.
	window.webContents.setWindowOpenHandler(({ url }) => {
		if (url.startsWith('https://')) void shell.openExternal(url);

		return { action: 'deny' };
	});
	// The window never leaves the app. In dev, Vite reloads the page with a navigation to its own address.
	window.webContents.on('will-navigate', (event, url) => {
		if (!dev || new URL(url).origin !== new URL(dev).origin) event.preventDefault();
	});
	// Dev: the Vite dev server (`pnpm dev`). Otherwise the built window, which the build check made sure is current.
	if (dev) void window.loadURL(dev);
	else {
		window
			.loadFile(path.join(appRoot, 'dist', 'renderer', 'index.html'), { hash: snapshotHash(process.env) })
			.catch(() => {
				// The window was closed or the app quit during the load: nothing is broken.
				if (!window.isDestroyed()) void showBrokenBuild(window);
			});
	}
}

/** The window's file would not load: forget the build, so the next start rebuilds, and say so in the build window. */
async function showBrokenBuild(window: BrowserWindow) {
	await forgetBuild(path.join(appRoot, 'dist')).catch(() => {});
	windowsAllowed = false;
	buildFailed = true;
	showInBuildWindow(
		buildingPage("The app's files are incomplete. Quit the app and open it again to rebuild them.", true)
	);
	if (!window.isDestroyed()) window.close();
}

/**
 * For checking the window from a script: `FLOW_SNAPSHOT=/tmp/window.png pnpm start` saves a
 * picture of the window once its checks have run, prints the window's text, and quits.
 */
async function snapshotAndQuit(window: BrowserWindow) {
	const settleMs = 6000;

	await new Promise((resolve) => setTimeout(resolve, settleMs));

	const image = await window.webContents.capturePage();
	const text = await window.webContents.executeJavaScript('document.body.innerText');

	await writeFile(String(process.env.FLOW_SNAPSHOT), image.toPNG());
	console.log(text);
	app.quit();
}

/** Waits until `done` is true, for at most `limitMs`. */
async function waitUntil(done: () => boolean, limitMs = 15_000) {
	const end = Date.now() + limitMs;

	while (!done() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 50));
}

/** Set once the capture manager exists: what quitting needs of a run that goes. */
let captureRun: { running: () => boolean; stop: () => Promise<void> } | null = null;
/** The most a quit waits for a run to end. */
const quitWaitMs = 5000;

/**
 * Projects, login and the browser install. Registered once the app is ready, since the store
 * needs the app's folders.
 */
function registerProjectHandlers() {
	const dataDir = app.getPath('userData');
	const store = createProjectStore({
		dataDir,
		picturesDir: app.getPath('pictures'),
		// The capture manager is made below; this is only asked once the window calls.
		sessionInUse: (id) => capture.runningProjectId() === id,
	});
	const login = createLoginManager({ store, emit: (event) => sendToWindows(channels.onLoginState, event) });
	const flows = createFlowStore({ dataDir });
	const recipes = createRecipeStore({ dataDir });
	const captures = createCaptureStore({ dataDir });
	const figma = createFigmaTools({ dataDir });
	const design = createDesignStore({ dataDir });
	const settings = createSettingsStore({ dataDir });
	// The window shows what a notification says itself; a notification is for when it is not in front.
	const notifyUnfocused = (text: string) => {
		if (!BrowserWindow.getFocusedWindow() && Notification.isSupported()) {
			new Notification({ title: appName, body: text }).show();
		}
	};
	const usageStore = createUsageStore({ dataDir, now: () => new Date().toISOString() });
	const usage = createUsageHub({
		settings: () => settings.get(),
		store: usageStore,
		emitLive: (event) => sendToWindows(channels.onUsageState, event),
		emitWarning: (warning) => sendToWindows(channels.onUsageWarning, warning),
		notify: notifyUnfocused,
		now: () => new Date().toISOString(),
	});
	const reviews = createDesignReviewManager({
		projects: store,
		flows,
		captures,
		design,
		figma,
		emit: (event) => sendToWindows(channels.onDesignReviewState, event),
		dataDir,
		settings: () => settings.get(),
		usage,
	});
	const linked = createLinkedCompare({ reviews });
	const figmaStore = createFigmaStore({ dataDir });
	const placer = createFigmaPlacer({
		captures,
		design,
		store: figmaStore,
		figma,
		dataDir,
		execPath: process.execPath,
		settings: () => settings.get(),
		usage,
	});
	const scan = createScanManager({
		projects: store,
		flows,
		dataDir,
		emit: (event) => sendToWindows(channels.onScanState, event),
		settings: () => settings.get(),
		usage,
	});
	const capture = createCaptureManager({
		projects: store,
		flows,
		recipes,
		captures,
		dataDir,
		emit: (event) => sendToWindows(channels.onCaptureState, event),
		busy: () =>
			scan.runningProjectId()
				? 'Wait for the scan to finish.'
				: login.activeProjectId()
					? 'Finish or cancel the login first.'
					: null,
		checkSession: (id) => login.check(id),
		settings: () => settings.get(),
		usage,
		place: (input) => placer.place(input),
		notify: notifyUnfocused,
	});

	captureRun = { running: () => capture.runningProjectId() !== null, stop: () => capture.stop() };

	const share = createShareManager({
		projects: store,
		flows,
		recipes,
		design,
		busy: (id) =>
			scan.runningProjectId() === id
				? 'Wait for the scan to finish.'
				: capture.runningProjectId() === id
					? 'Wait for the screenshots to finish.'
					: null,
	});

	ipcMain.handle(channels.appInfo, async () => ({
		version: app.getVersion(),
		commit: await updater.currentCommit(),
		screenshotsDir: store.screenshotsDir,
	}));
	ipcMain.handle(channels.checkFigma, () => figmaItem(figma));
	ipcMain.handle(channels.listProjects, () => store.list());
	ipcMain.handle(channels.saveProject, (_event, input) => store.save(projectInput(input)));
	ipcMain.handle(channels.deleteProject, async (_event, id) => {
		if (login.activeProjectId() === projectId(id)) await login.cancel();
		if (scan.runningProjectId() === projectId(id)) scan.cancel();
		// The batch first: the comparison it ends with must not be followed by the next.
		linked.cancelProject(projectId(id));
		reviews.cancelProject(projectId(id));
		if (capture.runningProjectId() === projectId(id)) {
			capture.cancel();
			// The run keeps what it has taken until it ends; its files must not come back after the delete.
			await waitUntil(() => capture.runningProjectId() !== projectId(id));
		}
		await store.remove(projectId(id));
		await flows.remove(projectId(id));
		await recipes.remove(projectId(id));
		await captures.remove(projectId(id));
		await design.remove(projectId(id));
		await figmaStore.remove(projectId(id));
	});
	ipcMain.handle(channels.pickFolder, async (event) => {
		const window = BrowserWindow.fromWebContents(event.sender);
		const options: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'] };
		const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);

		return result.canceled ? null : (result.filePaths[0] ?? null);
	});
	ipcMain.handle(channels.startLogin, (_event, id) => login.start(projectId(id)));
	ipcMain.handle(channels.confirmLogin, () => login.confirm());
	ipcMain.handle(channels.cancelLogin, () => login.cancel());
	ipcMain.handle(channels.logout, (_event, id) => store.logout(projectId(id)));
	ipcMain.handle(channels.checkSession, (_event, id) => login.check(projectId(id)));
	ipcMain.handle(channels.getFlows, (_event, id) => flows.get(projectId(id)));
	ipcMain.handle(channels.saveFlows, (_event, id, edits) => flows.saveEdits(projectId(id), flowEdits(edits)));
	ipcMain.handle(channels.resolveConflict, (_event, id, key, choice) =>
		flows.resolveConflict(projectId(id), conflictId(key), conflictChoice(choice))
	);
	// Not awaited: the scan reports its progress through scan:state events.
	ipcMain.handle(channels.startScan, (_event, id) => void scan.start(projectId(id)));
	ipcMain.handle(channels.cancelScan, () => scan.cancel());
	// Not awaited: the run reports its progress through capture:state events.
	ipcMain.handle(
		channels.startCapture,
		(_event, id, scope, variants, explain) =>
			void capture.start(projectId(id), captureScope(scope), variantsChoice(variants), flag(explain))
	);
	ipcMain.handle(channels.cancelCapture, () => capture.cancel());
	ipcMain.handle(channels.pauseCapture, () => capture.pause());
	ipcMain.handle(channels.answerCapture, (_event, answer) => capture.answer(runAnswer(answer)));
	ipcMain.handle(channels.getCaptures, (_event, id) => captures.get(projectId(id)));
	ipcMain.handle(channels.getCaptureImage, async (_event, id, flowId, screenId, variant, which) => {
		const project = await store.get(projectId(id));

		if (!project) return null;

		const bytes = await captures.image(
			project.id,
			{ flowId: itemId(flowId), screenId: itemId(screenId) },
			variantName(variant),
			imageKind(which),
			project.screenshotFolder
		);

		return bytes ? new Uint8Array(bytes) : null;
	});
	ipcMain.handle(channels.getOutdated, async (_event, id) => {
		const project = await store.get(projectId(id));

		if (!project) return { commit: null, notice: null, screens: {} };

		return checkOutdated({
			appRepo: project.appRepo,
			list: await flows.get(project.id),
			record: await captures.get(project.id),
			variants: project.variants,
		});
	});
	ipcMain.handle(channels.getRecipes, (_event, id) => recipes.get(projectId(id)));
	ipcMain.handle(channels.clearRecipe, async (_event, id, flowId, screenId) => {
		await recipes.clear(projectId(id), { flowId: itemId(flowId), screenId: itemId(screenId) });

		return recipes.get(projectId(id));
	});
	ipcMain.handle(channels.setAllowFormSubmit, (_event, id, allowed) =>
		store.setAllowFormSubmit(projectId(id), flag(allowed))
	);
	ipcMain.handle(channels.getDesignLinks, async (_event, id) => (await design.get(projectId(id))).links);
	ipcMain.handle(channels.linkDesign, async (_event, id, flowId, screenId, url): Promise<LinkDesignResult> => {
		const checkedId = projectId(id);
		const ref = { flowId: itemId(flowId), screenId: itemId(screenId) };
		const text = linkText(url);

		if (!(await store.get(checkedId))) return { ok: false, error: 'This project no longer exists.' };
		if (!isLiveScreen(await flows.get(checkedId), ref)) {
			return { ok: false, error: 'This screen is no longer in the flow.' };
		}

		const parsed = parseDesignLink(text);

		if (parsed.ok) await design.link(checkedId, ref, parsed.link);

		return parsed;
	});
	ipcMain.handle(channels.unlinkDesign, async (_event, id, flowId, screenId) => {
		const ref = { flowId: itemId(flowId), screenId: itemId(screenId) };

		// First: a comparison for this screen ends as cancelled, not as a result for a link that is gone.
		reviews.cancelScreen(projectId(id), ref);
		await design.unlink(projectId(id), ref);
	});
	ipcMain.handle(channels.getDesignReview, async (_event, id, flowId, screenId) => {
		const view = await reviews.view(projectId(id), { flowId: itemId(flowId), screenId: itemId(screenId) });

		return { ...view, image: view.image ? new Uint8Array(view.image) : null };
	});
	// Not awaited: the comparison reports its progress through design:state events.
	ipcMain.handle(
		channels.startDesignReview,
		(_event, id, flowId, screenId) =>
			void reviews.start(projectId(id), { flowId: itemId(flowId), screenId: itemId(screenId) })
	);
	ipcMain.handle(channels.cancelDesignReview, () => {
		linked.cancel();
		reviews.cancel();
	});
	ipcMain.handle(channels.getRunningDesignReview, (_event, id) => reviews.running(projectId(id)));
	// Not awaited: each comparison reports its progress through design:state events.
	ipcMain.handle(channels.compareLinked, async (_event, id, screens) => {
		const checkedId = projectId(id);

		if (!(await store.get(checkedId))) return;

		const list = await flows.get(checkedId);
		const count = list.flows.reduce((sum, flow) => sum + flow.screens.length, 0);
		const refs = screenRefs(screens, count);
		const links = (await design.get(checkedId)).links;

		for (const ref of refs) {
			if (!isLiveScreen(list, ref) || !Object.hasOwn(links, screenStoreKey(ref.flowId, ref.screenId))) {
				throw new Error('Not a linked screen.');
			}
		}

		void linked.start(checkedId, refs).catch(() => undefined);
	});
	ipcMain.handle(channels.getFigmaFrames, async (_event, id) => {
		const project = await store.get(projectId(id));
		const page = project?.figmaPage ? figmaPageOf(project.figmaPage) : null;

		return page ? figmaStore.frames(projectId(id), page.fileKey) : {};
	});
	ipcMain.handle(channels.openFigmaFrame, async (_event, id, flowId, screenId, variant) => {
		const project = await store.get(projectId(id));
		const ref = { flowId: itemId(flowId), screenId: itemId(screenId) };
		const name = variant === null ? null : variantName(variant);

		if (!project || !isLiveScreen(await flows.get(project.id), ref)) return false;
		if (name !== null && !isProjectVariant(project.variants, name)) return false;

		// `null` is the variant a comparison uses.
		const chosen = name ?? (await reviews.view(project.id, ref)).variant;
		const address = chosen && frameAddress(project.figmaPage, (await figmaStore.get(project.id)).frames, ref, chosen);

		if (!address) return false;
		await shell.openExternal(address);

		return true;
	});
	ipcMain.handle(channels.openFigmaPage, async (_event, id) => {
		const address = pageAddress((await store.get(projectId(id)))?.figmaPage ?? null);

		if (!address) return false;
		await shell.openExternal(address);

		return true;
	});
	ipcMain.handle(channels.cancelFigmaPlacement, (_event, id) => {
		if (capture.runningProjectId() === projectId(id)) capture.cancelPlacement();
	});
	ipcMain.handle(channels.copyShareCode, async (_event, id) => {
		const code = await share.code(projectId(id));

		await clipboard.writeText(code);

		return copyResult(code);
	});
	ipcMain.handle(channels.exportShareFile, async (event, id) => {
		const { fileName, text } = await share.file(projectId(id));
		const window = BrowserWindow.fromWebContents(event.sender);
		const options: Electron.SaveDialogOptions = {
			defaultPath: path.join(app.getPath('downloads'), fileName),
			filters: [{ name: 'Flow Photographer share', extensions: ['json'] }],
		};
		const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);

		if (result.canceled || !result.filePath) return null;
		await writeFile(result.filePath, text);

		return result.filePath;
	});
	// The clipboard's text reaches the window only when it looks like a share.
	ipcMain.handle(channels.readClipboardShare, async () => clipboardShare(await clipboard.readText()));
	ipcMain.handle(channels.pickShareFile, async (event) => {
		const window = BrowserWindow.fromWebContents(event.sender);
		const options: Electron.OpenDialogOptions = {
			properties: ['openFile'],
			filters: [{ name: 'Flow Photographer share', extensions: ['json'] }],
		};
		const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
		const file = result.canceled ? undefined : result.filePaths[0];

		if (!file) return null;
		// A file over the limit is never read.
		if ((await stat(file)).size > maxShareBytes) return { ok: false, error: shareMessages.tooBig };

		return { ok: true, text: await readFile(file, 'utf8') };
	});
	ipcMain.handle(channels.previewShare, (_event, text) => share.preview(shareText(text)));
	ipcMain.handle(channels.importShare, (_event, text, mode) => share.importShare(shareText(text), importMode(mode)));
	ipcMain.handle(channels.getShareDifferences, (_event, id, text) => share.differences(projectId(id), shareText(text)));
	ipcMain.handle(channels.applyShareChoices, (_event, id, text, choices) =>
		share.apply(projectId(id), shareText(text), shareChoiceMap(choices))
	);
	ipcMain.handle(channels.getSettings, () => settings.get());
	ipcMain.handle(channels.saveSettings, (_event, input) => settings.save(appSettingsInput(input)));
	ipcMain.handle(channels.getUsage, async (_event, days) => ({
		...(await usageStore.report(usageDays(days))),
		plan: await usage.latestPlan(),
	}));
	ipcMain.handle(channels.installBrowser, async () => {
		const result = await installBrowser();

		return result.ok
			? { ok: true }
			: { ok: false, message: result.stderr.split('\n').at(-1) || 'The download failed.' };
	});
}

ipcMain.handle(channels.checkSetup, () => checkSetup());
ipcMain.handle(channels.checkForUpdate, () => updater.checkForUpdate());
ipcMain.handle(channels.applyUpdate, async () => {
	const result = await updater.applyUpdate();

	if (result.ok && result.updated) {
		app.relaunch();
		app.exit(0);
	}

	return result;
});

/** False until the build is in place: the Dock icon must not open a window onto a missing or failed build. */
let windowsAllowed = false;

let quitting = false;

// A run that goes (Claude, its tool server and the visible browser) must not outlive the app: cancel it and give
// it a moment to end, then quit anyway.
app.on('before-quit', (event) => {
	if (quitting || !captureRun?.running()) return;

	quitting = true;
	event.preventDefault();
	void Promise.race([captureRun.stop(), new Promise((resolve) => setTimeout(resolve, quitWaitMs))])
		.catch(() => undefined)
		.then(() => app.quit());
});

app.on('window-all-closed', () => {
	if (process.platform !== 'darwin') app.quit();
});
/** Opening the app again: the Dock icon, or a second copy started from the launcher. */
function reopen() {
	showOrCreateWindow(BrowserWindow.getAllWindows(), windowsAllowed, () => createWindow(devUrl()));
}

app.on('activate', reopen);

/** The small window that shows "Updating the app…" while the build runs, or why it failed. */
function createBuildWindow() {
	const window = new BrowserWindow({
		width: 420,
		height: 200,
		title: appName,
		resizable: false,
		minimizable: false,
		maximizable: false,
		webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
	});

	window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	window.webContents.on('will-navigate', (event) => event.preventDefault());

	return window;
}

async function head() {
	const result = await git(appRoot, ['rev-parse', 'HEAD']);

	return result.ok && result.stdout !== '' ? result.stdout : null;
}

let buildWindow: BrowserWindow | null = null;
/** True once the build page shows a failure: closing it then quits the app, since a restart is the way to retry. */
let buildFailed = false;

/** Shows a page in the small build window, opening a new one if the designer closed the last. */
function showInBuildWindow(html: string) {
	if (!buildWindow || buildWindow.isDestroyed()) {
		const window = createBuildWindow();

		window.once('closed', () => {
			// A window that was replaced, or closed on purpose when the app window opened, doesn't end the app.
			if (buildWindow !== window) return;

			buildWindow = null;
			if (buildFailed) app.quit();
		});
		buildWindow = window;
	}

	// A load replaced by a newer one rejects; nothing to do about that.
	buildWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => {});
}

async function launch() {
	await app.whenReady();
	// Before anything runs a command: Finder and the Dock start apps with a minimal PATH.
	await loadShellPath();
	// This copy is the only one running, so a run folder left by a quit or a crash is stale.
	await removeStaleRuns(app.getPath('userData'));

	// In dev (`FLOW_DEV_URL`) the window comes from the Vite dev server, so there is nothing to build.
	const dev = devUrl();

	if (!dev) {
		const built = await ensureBuilt({
			appRoot,
			head,
			build: () => run('pnpm', ['build'], { cwd: appRoot, timeoutMs: 300_000 }),
			show: showInBuildWindow,
		});

		// A failed build leaves the error on screen and the app window unopened.
		if (!built.ok) {
			buildFailed = true;

			return;
		}
	}

	windowsAllowed = true;
	registerProjectHandlers();
	createWindow(dev);
	const finished = buildWindow;

	buildWindow = null;
	if (finished && !finished.isDestroyed()) finished.close();
}

async function start() {
	try {
		await launch();
	} catch (error) {
		// Anything that goes wrong before the app window opens is shown, not lost.
		windowsAllowed = false;
		buildFailed = true;
		showInBuildWindow(buildingPage(error instanceof Error ? error.message : String(error), true));
	}
}

// Not awaited: Electron fires `ready` only after this module has finished loading, so a
// top-level `await app.whenReady()` would wait forever.
if (claimSingleInstance(app, reopen)) void start();
