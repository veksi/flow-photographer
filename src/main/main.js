import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { installBrowser } from './browser.ts';
import { createFlowStore } from './flows.ts';
import { createLoginManager } from './login.ts';
import { createProjectStore } from './projects.ts';
import { createScanManager } from './scan.ts';
import { checkSetup } from './setup-check.ts';
import { loadShellPath } from './shell-path.ts';
import { applyUpdate, checkForUpdate, gitInfo } from './updater.ts';

const appName = 'Flow Photographer';

app.setName(appName);
// For snapshots and tests: keep projects and sessions in a throwaway folder.
if (process.env.FLOW_USER_DATA) app.setPath('userData', process.env.FLOW_USER_DATA);

/** @typedef {import('../shared/types.ts').ProjectInput} ProjectInput */

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const projectFields = ['id', 'name', 'testAddress', 'appRepo', 'e2eRepo', 'figmaPage', 'screenshotFolder'];
const maxFieldLength = 2000;

/** @param {unknown} id */
function projectId(id) {
	if (typeof id !== 'string' || !uuidPattern.test(id)) throw new Error('Not a project id.');

	return id;
}

/**
 * The window is not trusted: only known fields, strings or null, of sane length.
 *
 * @param {unknown} input
 * @returns {ProjectInput}
 */
function projectInput(input) {
	if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('Not a project.');

	/** @type {Record<string, string | null>} */
	const fields = {};

	for (const [key, value] of Object.entries(input)) {
		if (!projectFields.includes(key)) throw new Error(`Unknown field: ${key}`);
		if (value !== null && (typeof value !== 'string' || value.length > maxFieldLength)) {
			throw new Error(`Invalid value for ${key}.`);
		}
		fields[key] = value;
	}
	if (fields.id !== undefined && fields.id !== null) projectId(fields.id);

	return {
		...fields,
		id: fields.id ?? undefined,
		name: fields.name ?? '',
		testAddress: fields.testAddress ?? '',
	};
}

/**
 * @param {string} channel
 * @param {unknown} event
 */
function sendToWindows(channel, event) {
	for (const window of BrowserWindow.getAllWindows()) window.webContents.send(channel, event);
}

const maxEditsLength = 200_000;

/**
 * The flow editor's list: an array of plain objects, of sane size. The store checks the fields.
 *
 * @param {unknown} edits
 * @returns {import('../shared/types.ts').ScannedFlow[]}
 */
function flowEdits(edits) {
	if (!Array.isArray(edits) || edits.some((flow) => typeof flow !== 'object' || flow === null)) {
		throw new Error('Not a list of flows.');
	}
	if (JSON.stringify(edits).length > maxEditsLength) throw new Error('The list of flows is too long.');

	return edits;
}

/**
 * The window shows only the app's own files. It has no Node access: everything that touches the
 * Mac goes through the few functions in `preload.cjs`, handled here.
 */
function createWindow() {
	const window = new BrowserWindow({
		width: 1200,
		height: 800,
		minWidth: 900,
		minHeight: 600,
		title: appName,
		show: false,
		webPreferences: {
			preload: path.join(import.meta.dirname, 'preload.cjs'),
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
	window.webContents.on('will-navigate', (event) => event.preventDefault());
	void window.loadFile(path.join(import.meta.dirname, '..', 'renderer-old', 'index.html'));
}

/**
 * For checking the window from a script: `FLOW_SNAPSHOT=/tmp/window.png pnpm start` saves a
 * picture of the window once its checks have run, prints the window's text, and quits.
 *
 * @param {BrowserWindow} window
 */
async function snapshotAndQuit(window) {
	const settleMs = 6000;

	await new Promise((resolve) => setTimeout(resolve, settleMs));

	const image = await window.webContents.capturePage();
	const text = await window.webContents.executeJavaScript('document.body.innerText');

	await writeFile(String(process.env.FLOW_SNAPSHOT), image.toPNG());
	console.log(text);
	app.quit();
}

/**
 * Projects, login and the browser install. Registered once the app is ready, since the store
 * needs the app's folders.
 */
function registerProjectHandlers() {
	const store = createProjectStore({ dataDir: app.getPath('userData'), picturesDir: app.getPath('pictures') });
	const login = createLoginManager({ store, emit: (event) => sendToWindows('login:state', event) });
	const flows = createFlowStore({ dataDir: app.getPath('userData') });
	const scan = createScanManager({ projects: store, flows, emit: (event) => sendToWindows('scan:state', event) });

	ipcMain.handle('projects:list', () => store.list());
	ipcMain.handle('projects:save', (_event, input) => store.save(projectInput(input)));
	ipcMain.handle('projects:delete', async (_event, id) => {
		if (login.activeProjectId() === projectId(id)) await login.cancel();
		if (scan.runningProjectId() === projectId(id)) scan.cancel();
		await store.remove(projectId(id));
		await flows.remove(projectId(id));
	});
	ipcMain.handle('dialog:pick-folder', async (event) => {
		const window = BrowserWindow.fromWebContents(event.sender);
		/** @type {Electron.OpenDialogOptions} */
		const options = { properties: ['openDirectory', 'createDirectory'] };
		const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);

		return result.canceled ? null : (result.filePaths[0] ?? null);
	});
	ipcMain.handle('login:start', (_event, id) => login.start(projectId(id)));
	ipcMain.handle('login:confirm', () => login.confirm());
	ipcMain.handle('login:cancel', () => login.cancel());
	ipcMain.handle('login:logout', (_event, id) => store.clearSession(projectId(id)));
	ipcMain.handle('session:check', (_event, id) => login.check(projectId(id)));
	ipcMain.handle('flows:get', (_event, id) => flows.get(projectId(id)));
	ipcMain.handle('flows:save', (_event, id, edits) => flows.saveEdits(projectId(id), flowEdits(edits)));
	// Not awaited: the scan reports its progress through scan:state events.
	ipcMain.handle('scan:start', (_event, id) => void scan.start(projectId(id)));
	ipcMain.handle('scan:cancel', () => scan.cancel());
	ipcMain.handle('browser:install', async () => {
		const result = await installBrowser();

		return result.ok
			? { ok: true }
			: { ok: false, message: result.stderr.split('\n').at(-1) || 'The download failed.' };
	});
}

ipcMain.handle('setup:check', () => checkSetup());
ipcMain.handle('app:info', async () => ({ name: appName, version: app.getVersion(), ...(await gitInfo()) }));
ipcMain.handle('update:check', () => checkForUpdate());
ipcMain.handle('update:apply', async () => {
	const result = await applyUpdate();

	if (result.ok && result.updated) {
		app.relaunch();
		app.exit(0);
	}

	return result;
});

app.on('window-all-closed', () => {
	if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
	if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

async function start() {
	await app.whenReady();
	// Before anything runs a command: Finder and the Dock start apps with a minimal PATH.
	await loadShellPath();
	registerProjectHandlers();
	createWindow();
}

// Not awaited: Electron fires `ready` only after this module has finished loading, so a
// top-level `await app.whenReady()` would wait forever.
void start();
