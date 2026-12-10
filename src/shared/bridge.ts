import type {
	AppInfo,
	AppSettings,
	ApplyShareResult,
	ApplyUpdateResult,
	CaptureEvent,
	CaptureRecord,
	CaptureScope,
	ConflictChoice,
	CopyShareResult,
	DesignLink,
	DesignReviewEvent,
	DesignReviewView,
	DifferencesResult,
	FigmaFrames,
	FlowEdit,
	FlowList,
	ImageKind,
	ImportMode,
	ImportResult,
	InstallResult,
	LinkDesignResult,
	LoginEvent,
	OutdatedReport,
	PreviewResult,
	Project,
	ProjectInput,
	ProjectList,
	RecipeBook,
	RunAnswer,
	SaveFlowsResult,
	SaveResult,
	SaveSettingsResult,
	ScanEvent,
	ScreenRef,
	SessionStatus,
	SetupItem,
	ShareChoice,
	ShareTextResult,
	UpdateStatus,
	UsageLive,
	UsageReport,
	UsageWarning,
	Variants,
} from './types.ts';

/** The IPC channel behind each bridge function. */
export const channels = {
	appInfo: 'app:info',
	checkSetup: 'setup:check',
	checkFigma: 'setup:figma',
	checkForUpdate: 'update:check',
	applyUpdate: 'update:apply',
	listProjects: 'projects:list',
	saveProject: 'projects:save',
	deleteProject: 'projects:delete',
	pickFolder: 'dialog:pick-folder',
	startLogin: 'login:start',
	confirmLogin: 'login:confirm',
	cancelLogin: 'login:cancel',
	logout: 'login:logout',
	checkSession: 'session:check',
	installBrowser: 'browser:install',
	getFlows: 'flows:get',
	saveFlows: 'flows:save',
	resolveConflict: 'flows:resolve-conflict',
	startScan: 'scan:start',
	cancelScan: 'scan:cancel',
	onScanState: 'scan:state',
	onLoginState: 'login:state',
	startCapture: 'capture:start',
	cancelCapture: 'capture:cancel',
	pauseCapture: 'capture:pause',
	answerCapture: 'capture:answer',
	onCaptureState: 'capture:state',
	getCaptures: 'captures:get',
	getCaptureImage: 'captures:image',
	getOutdated: 'captures:outdated',
	getRecipes: 'recipes:get',
	clearRecipe: 'recipes:clear',
	setAllowFormSubmit: 'projects:allow-form-submit',
	getDesignLinks: 'design:links',
	linkDesign: 'design:link',
	unlinkDesign: 'design:unlink',
	getDesignReview: 'design:review',
	startDesignReview: 'design:start',
	cancelDesignReview: 'design:cancel',
	getRunningDesignReview: 'design:running',
	onDesignReviewState: 'design:state',
	copyShareCode: 'share:copy',
	exportShareFile: 'share:export',
	readClipboardShare: 'share:read-clipboard',
	pickShareFile: 'share:pick-file',
	previewShare: 'share:preview',
	importShare: 'share:import',
	getShareDifferences: 'share:differences',
	applyShareChoices: 'share:apply',
	getSettings: 'settings:get',
	saveSettings: 'settings:save',
	getUsage: 'usage:get',
	onUsageState: 'usage:state',
	onUsageWarning: 'usage:warning',
	getFigmaFrames: 'figma:frames',
	openFigmaFrame: 'figma:open-frame',
	openFigmaPage: 'figma:open-page',
	cancelFigmaPlacement: 'figma:cancel',
	compareLinked: 'design:compare-linked',
} as const satisfies Record<keyof FlowBridge, string>;

/** The window's only way to the Mac: the functions `dist/preload.cjs` (from `src/preload/preload.ts`) exposes as `window.flow`. */
export interface FlowBridge {
	appInfo: () => Promise<AppInfo>;
	checkSetup: () => Promise<SetupItem[]>;
	/** The optional hint that Figma is connected to Claude. Apart from `checkSetup` because it can take many seconds. */
	checkFigma: () => Promise<SetupItem>;
	checkForUpdate: () => Promise<UpdateStatus>;
	applyUpdate: () => Promise<ApplyUpdateResult>;
	listProjects: () => Promise<ProjectList>;
	saveProject: (input: ProjectInput) => Promise<SaveResult>;
	deleteProject: (id: string) => Promise<void>;
	pickFolder: () => Promise<string | null>;
	startLogin: (id: string) => Promise<void>;
	confirmLogin: () => Promise<void>;
	cancelLogin: () => Promise<void>;
	logout: (id: string) => Promise<Project>;
	checkSession: (id: string) => Promise<SessionStatus>;
	installBrowser: () => Promise<InstallResult>;
	onLoginState: (callback: (event: LoginEvent) => void) => () => void;
	getFlows: (id: string) => Promise<FlowList>;
	saveFlows: (id: string, edits: FlowEdit[]) => Promise<SaveFlowsResult>;
	resolveConflict: (id: string, conflictId: string, choice: ConflictChoice) => Promise<FlowList>;
	startScan: (id: string) => Promise<void>;
	cancelScan: () => Promise<void>;
	onScanState: (callback: (event: ScanEvent) => void) => () => void;
	/** `explain`: whether Claude explains the changes afterwards. */
	startCapture: (projectId: string, scope: CaptureScope, variants: Variants, explain: boolean) => Promise<void>;
	cancelCapture: () => Promise<void>;
	pauseCapture: () => Promise<void>;
	/** Null when taken; else the sentence to show. */
	answerCapture: (answer: RunAnswer) => Promise<string | null>;
	onCaptureState: (callback: (event: CaptureEvent) => void) => () => void;
	getCaptures: (projectId: string) => Promise<CaptureRecord>;
	/** The screenshot's PNG bytes, or null when there is none. */
	getCaptureImage: (
		projectId: string,
		flowId: string,
		screenId: string,
		variant: string,
		which: ImageKind
	) => Promise<Uint8Array | null>;
	/** Which screenshots no longer match the code. Fetches the app repo first. */
	getOutdated: (projectId: string) => Promise<OutdatedReport>;
	getRecipes: (projectId: string) => Promise<RecipeBook>;
	clearRecipe: (projectId: string, flowId: string, screenId: string) => Promise<RecipeBook>;
	setAllowFormSubmit: (projectId: string, allowed: boolean) => Promise<Project>;
	/** The project's design links, by screen key. */
	getDesignLinks: (projectId: string) => Promise<Record<string, DesignLink>>;
	/** Links a screen to the Figma frame a pasted link points to; `{ ok: false, error }` says why not. */
	linkDesign: (projectId: string, flowId: string, screenId: string, url: string) => Promise<LinkDesignResult>;
	/** Removes the screen's link and its last comparison. */
	unlinkDesign: (projectId: string, flowId: string, screenId: string) => Promise<void>;
	/** The screen's link, last comparison and picture. Never runs Claude. */
	getDesignReview: (projectId: string, flowId: string, screenId: string) => Promise<DesignReviewView>;
	/** Asks Claude to compare the screen with its frame; progress comes through `onDesignReviewState`. */
	startDesignReview: (projectId: string, flowId: string, screenId: string) => Promise<void>;
	cancelDesignReview: () => Promise<void>;
	/** The screen being compared for the project right now, or null: for a window opened after the run began. */
	getRunningDesignReview: (projectId: string) => Promise<ScreenRef | null>;
	onDesignReviewState: (callback: (event: DesignReviewEvent) => void) => () => void;
	/** Puts the project's share code on the clipboard; the window only asks. */
	copyShareCode: (projectId: string) => Promise<CopyShareResult>;
	/** Saves the project's share as a JSON file; the saved path, or null when the save dialog was cancelled. */
	exportShareFile: (projectId: string) => Promise<string | null>;
	/** The clipboard's text, only when it looks like a share. */
	readClipboardShare: () => Promise<ShareTextResult>;
	/** A chosen share file's text; null when the open dialog was cancelled. */
	pickShareFile: () => Promise<ShareTextResult | null>;
	/** What a share holds, before anything is saved. Main reads and checks it; the window never parses it. */
	previewShare: (text: string) => Promise<PreviewResult>;
	importShare: (text: string, mode: ImportMode) => Promise<ImportResult>;
	/** Update mine: what the share would change in the project. */
	getShareDifferences: (projectId: string, text: string) => Promise<DifferencesResult>;
	applyShareChoices: (
		projectId: string,
		text: string,
		choices: Record<string, ShareChoice>
	) => Promise<ApplyShareResult>;
	/** The app's settings: the Claude model per job and the usage limits. For every project on this Mac. */
	getSettings: () => Promise<AppSettings>;
	/** Saves the settings; `{ ok: false, errors }` has a message per refused field. */
	saveSettings: (input: AppSettings) => Promise<SaveSettingsResult>;
	/** The usage page: the last 7 or 30 days of Claude runs, and the latest plan values. */
	getUsage: (days: 7 | 30) => Promise<UsageReport>;
	/** A running job's tokens and plan share so far, about once a second; the last one has `done: true`. */
	onUsageState: (callback: (event: UsageLive) => void) => () => void;
	/** A notice that a run or the plan uses a lot. */
	onUsageWarning: (callback: (event: UsageWarning) => void) => () => void;
	/** The variants of each screen that have a frame in the project's Figma file, by screen key. */
	getFigmaFrames: (projectId: string) => Promise<FigmaFrames>;
	/**
	 * Opens the screen's frame in Figma; main builds the address from what it stored. `variant: null` is the variant
	 * a comparison uses. False when there is no such frame.
	 */
	openFigmaFrame: (projectId: string, flowId: string, screenId: string, variant: string | null) => Promise<boolean>;
	/** Opens the project's Figma page; false when the project has none. */
	openFigmaPage: (projectId: string) => Promise<boolean>;
	/** Stops placing the project's screenshots in Figma; the screenshots stay. */
	cancelFigmaPlacement: (projectId: string) => Promise<void>;
	/** Compares each of these linked screens with its frame, one after another; progress comes through `onDesignReviewState`. */
	compareLinked: (projectId: string, screens: ScreenRef[]) => Promise<void>;
}
