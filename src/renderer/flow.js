/**
 * The window's only way to the Mac: the functions `src/main/preload.cjs` exposes as `window.flow`.
 */

/** @typedef {import('../main/setup-check.js').SetupItem} SetupItem */
/** @typedef {import('../main/updater.js').UpdateStatus} UpdateStatus */
/** @typedef {import('../main/projects.js').Project} Project */
/** @typedef {import('../main/projects.js').ProjectInput} ProjectInput */
/** @typedef {import('../main/projects.js').SaveResult} SaveResult */
/** @typedef {import('../main/login.js').LoginEvent} LoginEvent */
/** @typedef {import('../main/login.js').SessionStatus} SessionStatus */
/** @typedef {import('../main/flows.js').FlowList} FlowList */
/** @typedef {import('../main/flows.js').Flow} Flow */
/** @typedef {import('../main/flows.js').ScannedFlow} FlowEdit */
/** @typedef {import('../main/flows.js').Access} Access */
/** @typedef {import('../main/scan.js').ScanEvent} ScanEvent */

/**
 * @type {{
 *   appInfo: () => Promise<{ name: string, version: string, commit: string, branch: string }>,
 *   checkSetup: () => Promise<SetupItem[]>,
 *   checkForUpdate: () => Promise<UpdateStatus>,
 *   applyUpdate: () => Promise<{ ok: boolean, updated: boolean, message?: string }>,
 *   listProjects: () => Promise<{ projects: Project[], notice: string | null }>,
 *   saveProject: (input: ProjectInput) => Promise<SaveResult>,
 *   deleteProject: (id: string) => Promise<void>,
 *   pickFolder: () => Promise<string | null>,
 *   startLogin: (id: string) => Promise<void>,
 *   confirmLogin: () => Promise<void>,
 *   cancelLogin: () => Promise<void>,
 *   logout: (id: string) => Promise<Project>,
 *   checkSession: (id: string) => Promise<SessionStatus>,
 *   installBrowser: () => Promise<{ ok: boolean, message?: string }>,
 *   onLoginState: (callback: (event: LoginEvent) => void) => void,
 *   getFlows: (id: string) => Promise<FlowList>,
 *   saveFlows: (id: string, edits: FlowEdit[]) => Promise<{ ok: true, list: FlowList } | { ok: false, errors: Record<string, string> }>,
 *   startScan: (id: string) => Promise<void>,
 *   cancelScan: () => Promise<void>,
 *   onScanState: (callback: (event: ScanEvent) => void) => void,
 * }}
 */
// @ts-expect-error Added by the preload script.
export const flow = window.flow;
