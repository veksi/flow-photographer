// The only bridge between the window and the Mac. Built to `dist/preload.cjs`: sandboxed preloads must be CommonJS.
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('flow', {
	appInfo: () => ipcRenderer.invoke('app:info'),
	checkSetup: () => ipcRenderer.invoke('setup:check'),
	checkForUpdate: () => ipcRenderer.invoke('update:check'),
	applyUpdate: () => ipcRenderer.invoke('update:apply'),
	listProjects: () => ipcRenderer.invoke('projects:list'),
	saveProject: (input: unknown) => ipcRenderer.invoke('projects:save', input),
	deleteProject: (id: string) => ipcRenderer.invoke('projects:delete', id),
	pickFolder: () => ipcRenderer.invoke('dialog:pick-folder'),
	startLogin: (id: string) => ipcRenderer.invoke('login:start', id),
	confirmLogin: () => ipcRenderer.invoke('login:confirm'),
	cancelLogin: () => ipcRenderer.invoke('login:cancel'),
	logout: (id: string) => ipcRenderer.invoke('login:logout', id),
	checkSession: (id: string) => ipcRenderer.invoke('session:check', id),
	installBrowser: () => ipcRenderer.invoke('browser:install'),
	getFlows: (id: string) => ipcRenderer.invoke('flows:get', id),
	saveFlows: (id: string, edits: unknown) => ipcRenderer.invoke('flows:save', id, edits),
	startScan: (id: string) => ipcRenderer.invoke('scan:start', id),
	cancelScan: () => ipcRenderer.invoke('scan:cancel'),
	onScanState: (callback: (state: unknown) => void) => {
		ipcRenderer.on('scan:state', (_event, state) => callback(state));
	},
	onLoginState: (callback: (state: unknown) => void) => {
		ipcRenderer.on('login:state', (_event, state) => callback(state));
	},
});
