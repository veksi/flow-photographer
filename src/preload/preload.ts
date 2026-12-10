// The only bridge between the window and the Mac. Built to `dist/preload.cjs`: sandboxed preloads must be CommonJS.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { channels, type FlowBridge } from '../shared/bridge.ts';

/** Listens to a pushed event; the returned function stops listening. */
function subscribe<Event>(channel: string, callback: (event: Event) => void): () => void {
	const listener = (_event: IpcRendererEvent, event: Event) => callback(event);

	ipcRenderer.on(channel, listener);

	return () => {
		ipcRenderer.removeListener(channel, listener);
	};
}

const bridge: FlowBridge = {
	appInfo: () => ipcRenderer.invoke(channels.appInfo),
	checkSetup: () => ipcRenderer.invoke(channels.checkSetup),
	checkFigma: () => ipcRenderer.invoke(channels.checkFigma),
	checkForUpdate: () => ipcRenderer.invoke(channels.checkForUpdate),
	applyUpdate: () => ipcRenderer.invoke(channels.applyUpdate),
	listProjects: () => ipcRenderer.invoke(channels.listProjects),
	saveProject: (input) => ipcRenderer.invoke(channels.saveProject, input),
	deleteProject: (id) => ipcRenderer.invoke(channels.deleteProject, id),
	pickFolder: () => ipcRenderer.invoke(channels.pickFolder),
	startLogin: (id) => ipcRenderer.invoke(channels.startLogin, id),
	confirmLogin: () => ipcRenderer.invoke(channels.confirmLogin),
	cancelLogin: () => ipcRenderer.invoke(channels.cancelLogin),
	logout: (id) => ipcRenderer.invoke(channels.logout, id),
	checkSession: (id) => ipcRenderer.invoke(channels.checkSession, id),
	installBrowser: () => ipcRenderer.invoke(channels.installBrowser),
	getFlows: (id) => ipcRenderer.invoke(channels.getFlows, id),
	saveFlows: (id, edits) => ipcRenderer.invoke(channels.saveFlows, id, edits),
	resolveConflict: (id, conflictId, choice) => ipcRenderer.invoke(channels.resolveConflict, id, conflictId, choice),
	startScan: (id) => ipcRenderer.invoke(channels.startScan, id),
	cancelScan: () => ipcRenderer.invoke(channels.cancelScan),
	onScanState: (callback) => subscribe(channels.onScanState, callback),
	onLoginState: (callback) => subscribe(channels.onLoginState, callback),
	startCapture: (projectId, scope, variants, explain) =>
		ipcRenderer.invoke(channels.startCapture, projectId, scope, variants, explain),
	cancelCapture: () => ipcRenderer.invoke(channels.cancelCapture),
	pauseCapture: () => ipcRenderer.invoke(channels.pauseCapture),
	answerCapture: (answer) => ipcRenderer.invoke(channels.answerCapture, answer),
	onCaptureState: (callback) => subscribe(channels.onCaptureState, callback),
	getCaptures: (projectId) => ipcRenderer.invoke(channels.getCaptures, projectId),
	getCaptureImage: (projectId, flowId, screenId, variant, which) =>
		ipcRenderer.invoke(channels.getCaptureImage, projectId, flowId, screenId, variant, which),
	getOutdated: (projectId) => ipcRenderer.invoke(channels.getOutdated, projectId),
	getRecipes: (projectId) => ipcRenderer.invoke(channels.getRecipes, projectId),
	clearRecipe: (projectId, flowId, screenId) => ipcRenderer.invoke(channels.clearRecipe, projectId, flowId, screenId),
	setAllowFormSubmit: (projectId, allowed) => ipcRenderer.invoke(channels.setAllowFormSubmit, projectId, allowed),
	getDesignLinks: (projectId) => ipcRenderer.invoke(channels.getDesignLinks, projectId),
	linkDesign: (projectId, flowId, screenId, url) =>
		ipcRenderer.invoke(channels.linkDesign, projectId, flowId, screenId, url),
	unlinkDesign: (projectId, flowId, screenId) => ipcRenderer.invoke(channels.unlinkDesign, projectId, flowId, screenId),
	getDesignReview: (projectId, flowId, screenId) =>
		ipcRenderer.invoke(channels.getDesignReview, projectId, flowId, screenId),
	startDesignReview: (projectId, flowId, screenId) =>
		ipcRenderer.invoke(channels.startDesignReview, projectId, flowId, screenId),
	cancelDesignReview: () => ipcRenderer.invoke(channels.cancelDesignReview),
	getRunningDesignReview: (projectId) => ipcRenderer.invoke(channels.getRunningDesignReview, projectId),
	onDesignReviewState: (callback) => subscribe(channels.onDesignReviewState, callback),
	copyShareCode: (projectId) => ipcRenderer.invoke(channels.copyShareCode, projectId),
	exportShareFile: (projectId) => ipcRenderer.invoke(channels.exportShareFile, projectId),
	readClipboardShare: () => ipcRenderer.invoke(channels.readClipboardShare),
	pickShareFile: () => ipcRenderer.invoke(channels.pickShareFile),
	previewShare: (text) => ipcRenderer.invoke(channels.previewShare, text),
	importShare: (text, mode) => ipcRenderer.invoke(channels.importShare, text, mode),
	getShareDifferences: (projectId, text) => ipcRenderer.invoke(channels.getShareDifferences, projectId, text),
	applyShareChoices: (projectId, text, choices) =>
		ipcRenderer.invoke(channels.applyShareChoices, projectId, text, choices),
	getSettings: () => ipcRenderer.invoke(channels.getSettings),
	saveSettings: (input) => ipcRenderer.invoke(channels.saveSettings, input),
	getUsage: (days) => ipcRenderer.invoke(channels.getUsage, days),
	onUsageState: (callback) => subscribe(channels.onUsageState, callback),
	onUsageWarning: (callback) => subscribe(channels.onUsageWarning, callback),
	getFigmaFrames: (projectId) => ipcRenderer.invoke(channels.getFigmaFrames, projectId),
	openFigmaFrame: (projectId, flowId, screenId, variant) =>
		ipcRenderer.invoke(channels.openFigmaFrame, projectId, flowId, screenId, variant),
	openFigmaPage: (projectId) => ipcRenderer.invoke(channels.openFigmaPage, projectId),
	cancelFigmaPlacement: (projectId) => ipcRenderer.invoke(channels.cancelFigmaPlacement, projectId),
	compareLinked: (projectId, screens) => ipcRenderer.invoke(channels.compareLinked, projectId, screens),
};

contextBridge.exposeInMainWorld('flow', bridge);
