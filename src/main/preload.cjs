// The only bridge between the window and the Mac. Sandboxed preloads must be CommonJS.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('flow', {
	appInfo: () => ipcRenderer.invoke('app:info'),
	checkSetup: () => ipcRenderer.invoke('setup:check'),
	checkForUpdate: () => ipcRenderer.invoke('update:check'),
	applyUpdate: () => ipcRenderer.invoke('update:apply'),
	listProjects: () => ipcRenderer.invoke('projects:list'),
	saveProject: (/** @type {unknown} */ input) => ipcRenderer.invoke('projects:save', input),
	deleteProject: (/** @type {string} */ id) => ipcRenderer.invoke('projects:delete', id),
	pickFolder: () => ipcRenderer.invoke('dialog:pick-folder'),
	startLogin: (/** @type {string} */ id) => ipcRenderer.invoke('login:start', id),
	confirmLogin: () => ipcRenderer.invoke('login:confirm'),
	cancelLogin: () => ipcRenderer.invoke('login:cancel'),
	logout: (/** @type {string} */ id) => ipcRenderer.invoke('login:logout', id),
	checkSession: (/** @type {string} */ id) => ipcRenderer.invoke('session:check', id),
	installBrowser: () => ipcRenderer.invoke('browser:install'),
	getFlows: (/** @type {string} */ id) => ipcRenderer.invoke('flows:get', id),
	saveFlows: (/** @type {string} */ id, /** @type {unknown} */ edits) => ipcRenderer.invoke('flows:save', id, edits),
	startScan: (/** @type {string} */ id) => ipcRenderer.invoke('scan:start', id),
	cancelScan: () => ipcRenderer.invoke('scan:cancel'),
	onScanState: (/** @type {(state: unknown) => void} */ callback) => {
		ipcRenderer.on('scan:state', (_event, state) => callback(state));
	},
	onLoginState: (/** @type {(state: unknown) => void} */ callback) => {
		ipcRenderer.on('login:state', (_event, state) => callback(state));
	},
});
