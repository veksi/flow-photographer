import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { checkSetup } from './setup-check.js';
import { loadShellPath } from './shell-path.js';
import { applyUpdate, checkForUpdate, gitInfo } from './updater.js';

const appName = 'Flow Photographer';

app.setName(appName);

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
	void window.loadFile(path.join(import.meta.dirname, '..', 'renderer', 'index.html'));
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
	createWindow();
}

// Not awaited: Electron fires `ready` only after this module has finished loading, so a
// top-level `await app.whenReady()` would wait forever.
void start();
