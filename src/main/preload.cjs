// The only bridge between the window and the Mac. Sandboxed preloads must be CommonJS.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('flow', {
	appInfo: () => ipcRenderer.invoke('app:info'),
	checkSetup: () => ipcRenderer.invoke('setup:check'),
	checkForUpdate: () => ipcRenderer.invoke('update:check'),
	applyUpdate: () => ipcRenderer.invoke('update:apply'),
});
