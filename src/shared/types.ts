/** Values the window and the main process pass to each other. */

export const accessValues = ['logged-in', 'logged-out', 'unknown'] as const;
export type Access = (typeof accessValues)[number];

/** A page of its own, or a state of a page (a modal, an error, an empty list). */
export const screenKinds = ['page', 'state'] as const;
export type ScreenKind = (typeof screenKinds)[number];

/** The frontend stacks the app can tell apart. */
export const stacks = ['next', 'nuxt', 'react', 'angular', 'vue'] as const;
export type Stack = (typeof stacks)[number];

/** What a flow is to the designer: in the list, left out of it for now, or deleted. Neither of the last two is thrown away. */
export const flowStates = ['active', 'ignored', 'deleted'] as const;
export type FlowState = (typeof flowStates)[number];

export interface Screen {
	/** Unique within its flow. */
	id: string;
	name: string;
	kind: ScreenKind;
	origin: 'scan' | 'designer';
	/** The designer changed it, so a rescan leaves it alone. */
	edited: boolean;
	/** The last scan no longer found it. */
	missing: boolean;
	/** The designer deleted it. It stays in the list, so a scan doesn't add it back. */
	deleted: boolean;
}

export interface Flow {
	/** Unique within the project. */
	id: string;
	name: string;
	/** URL path where the flow starts. */
	start: string;
	/** Whether the flow starts behind the login. */
	access: Access;
	/** Who decided `access`. */
	accessFrom: 'scan' | 'check' | 'designer';
	origin: 'scan' | 'designer';
	edited: boolean;
	missing: boolean;
	state: FlowState;
	/** ISO time the flow left `active`; null while it is active. */
	hiddenAt: string | null;
	/** ISO time of the scan that added the flow; null when the designer added it or it is older than this field. */
	addedAt: string | null;
	/** Source files behind the flow's screens, relative to the app repo. `[]` when unknown. */
	files: string[];
	/** What the designer wrote for Claude about this flow; `''` when nothing. A scan never changes it. */
	notes: string;
	screens: Screen[];
}

export interface FlowList {
	scannedAt: string | null;
	/** Ids of flows deleted before deleted flows stayed in the list; rescans don't add them back. */
	dismissed: string[];
	flows: Flow[];
	/** New items a scan found that look like hidden ones, held back until the designer decides. */
	conflicts: Conflict[];
	/** Keys of the held-back items the designer chose to drop; a scan drops them again without asking. */
	resolved: string[];
	/** Files a change to which changes every screen (global styles, theme, `package.json`), relative to the app repo. */
	sharedFiles: string[];
}

/** The hidden item a scanned one may duplicate, as Claude sees it. */
export interface Similar {
	id: string;
	reason: string;
}

/** What a scan suggests. `id` is missing for new items. */
export interface ScannedScreen {
	id?: string;
	name: string;
	kind: ScreenKind;
	similarTo?: Similar;
}

export interface ScannedFlow {
	id?: string;
	name: string;
	start: string;
	access: Access;
	/** Source files behind the flow, relative to the app repo; missing or empty when the scan did not say. */
	files?: string[];
	screens: ScannedScreen[];
	similarTo?: Similar;
}

/**
 * A scanned item held back because it looks like a hidden one. `id` is the item's key (see `flowKey`
 * and `screenKey` in `merge-scan.ts`); `item` carries the id the merge gave it and no `similarTo`.
 * `from` says who spotted it: Claude's `similarTo` or the app's own check.
 */
export type Conflict =
	| { id: string; kind: 'flow'; item: ScannedFlow; hiddenId: string; reason: string; from: 'claude' | 'app' }
	| {
			id: string;
			kind: 'screen';
			flowId: string;
			item: ScannedScreen;
			hiddenId: string;
			reason: string;
			from: 'claude' | 'app';
	  };

/** What the designer does with a held-back item: add the new one, or keep the old one and drop the new. */
export const conflictChoices = ['new', 'old'] as const;
export type ConflictChoice = (typeof conflictChoices)[number];

/** What the editor sends for a screen. `id` is missing for a new one. A screen left out of a save is kept as it is. */
export interface ScreenEdit {
	id?: string;
	name: string;
	kind: ScreenKind;
	deleted: boolean;
}

/** What the editor sends for a flow. `id` is missing for a new one. A flow left out of a save is kept as it is. */
export interface FlowEdit {
	id?: string;
	name: string;
	start: string;
	/** Left out when the designer did not touch it: a save then keeps the stored setting. A new flow must carry it. */
	access?: Access;
	state: FlowState;
	/** Left out: a save keeps the stored notes. */
	notes?: string;
	screens: ScreenEdit[];
}

export interface Session {
	/** ISO time. */
	savedAt: string;
	/** The page origin seen when the login completed. */
	origin: string;
}

/** The widths a screenshot can be taken at, in the order they are named and taken. */
export const captureWidths = [1440, 1024, 768, 390] as const;
export type CaptureWidth = (typeof captureWidths)[number];

export const captureThemes = ['light', 'dark'] as const;
export type CaptureTheme = (typeof captureThemes)[number];

/** What a project takes each screen as. An empty list of languages means the app's default. */
export interface Variants {
	widths: CaptureWidth[];
	themes: CaptureTheme[];
	languages: string[];
}

/** One width, theme and language to take a screen in. `name` is what its file is called. */
export interface Variant {
	name: string;
	width: CaptureWidth;
	theme: CaptureTheme;
	/** A browser locale as the designer typed it; null is the app's default. */
	language: string | null;
}

/**
 * How a recipe step finds an element: a test id, a role with its accessible name, or its visible
 * text, and `nth` (from 0) when several elements match.
 */
export type Target = ({ testId: string } | { role: string; name: string } | { text: string }) & { nth?: number };

/** What one step of a recipe does, and what it needs. */
export const stepKinds = ['open', 'click', 'fill', 'choose', 'press', 'wait', 'hand'] as const;
export type StepKind = (typeof stepKinds)[number];

/**
 * One step of a recipe. `open`: `value` is the path. `click`: `target`. `fill`: `target` and `value`.
 * `choose`: `target` and `value` (the option's label). `press`: `value` is Enter, Escape, Tab, ArrowUp,
 * ArrowDown, ArrowLeft or ArrowRight. `wait`: `value` (text to see) or `ms` (at most 5000). `hand`: `hand`
 * alone, a step only the designer can do. An `open` path may hold a marker (`{by-hand}`) for a part that
 * step brought in.
 */
export interface RecipeStep {
	do: StepKind;
	target?: Target;
	value?: string;
	ms?: number;
	hand?: HandStep;
}

/** What a step by hand keeps: Claude's line, the designer's own words, and where the page was after it. Never what was typed or opened. */
export interface HandStep {
	reason: string;
	note: string;
	end: { path: string; heading: string };
}

/** Where a recipe must end up for a screen to count as reached. */
export interface EndCheck {
	/** The page's path with ids replaced by `*`. */
	path: string;
	status: number;
	/** The first visible heading (else the page title), lower-cased, with digits as `#`. */
	heading: string;
	/**
	 * The screen is a login page, or a page with a password field (a flow's own Log in screen, or
	 * Change password). Left out by older recipes, which never ended on one.
	 */
	loginPage?: boolean;
}

/** The steps that reach a screen, and how to tell that they did. */
export interface Recipe {
	steps: RecipeStep[];
	end: EndCheck;
	/** The language the recipe was recorded in; null is the app's default. */
	language: string | null;
	/** ISO time. */
	savedAt: string;
	/** Why the last replay failed; null while it works. */
	broken: string | null;
}

/** A screen's recipes: one for every variant, and one for each language variant that needed its own. */
export interface ScreenRecipes {
	recipe: Recipe | null;
	byVariant: Record<string, Recipe>;
}

/** All recipes of a project, keyed by `screenStoreKey`. */
export interface RecipeBook {
	version: 1;
	screens: Record<string, ScreenRecipes>;
}

/** The kinds of personal data that are covered before a screenshot. */
export const detectors = ['email', 'iban', 'phone', 'card'] as const;
export type Detector = (typeof detectors)[number];

export interface Masking {
	detectors: Record<Detector, boolean>;
	/** CSS selectors of elements to cover. */
	selectors: string[];
}

/** A rectangle in page coordinates, in CSS pixels. */
export interface Area {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** What covering personal data did to a page before a screenshot. */
export interface MaskReport {
	/** How many pieces of text each detector covered; `secret` counts password fields. */
	counts: Record<Detector | 'secret', number>;
	/** How many elements each chosen selector matched. A selector that is not valid CSS is in `invalid` only. */
	selectors: Record<string, number>;
	invalid: string[];
	/** Where something was covered (at most 500), so the viewer can outline it. */
	areas: Area[];
}

/** What the designer chooses about taking screenshots, kept on the project. */
export interface CaptureSettings {
	variants: Variants;
	masking: Masking;
	/** Whether Claude may submit forms while taking screenshots. */
	allowFormSubmit: boolean;
	/** Paths (e.g. `/api/search`) where the app may write while taking screenshots. */
	allowedWritePaths: string[];
}

/** A write request the browser stopped while taking screenshots. `path` has no query. */
export interface BlockedWrite {
	method: string;
	path: string;
	count: number;
}

/** A screen of a flow. */
export interface ScreenRef {
	flowId: string;
	screenId: string;
}

/** One screenshot on disk and what it was made from. */
export interface CaptureInfo {
	/** Absolute path of the PNG in the project's screenshot folder. */
	file: string;
	/** ISO time. */
	takenAt: string;
	/**
	 * The commit of the app repo the run compared against (`@{upstream}`, else `HEAD`); null when git couldn't say (not a
	 * git repo, or its upstream can't be read).
	 */
	commit: string | null;
	sha256: string;
	width: number;
	height: number;
	masked: MaskReport;
}

export const compareResults = ['new', 'same', 'changed'] as const;
export type CompareResult = (typeof compareResults)[number];

/** How a capture compares with the one it replaced. */
export interface CaptureCompare {
	result: CompareResult;
	/** 0 for the same bytes; null for new, a size change or an unreadable previous image. */
	changedShare: number | null;
	sizeChanged: boolean;
	/** Only after Explain changes. */
	explanation: string | null;
}

/** The current screenshot of a variant, and the one it replaced. */
export interface CaptureEntry extends CaptureInfo {
	previous: CaptureInfo | null;
	/** Null only for captures saved before comparisons. */
	compare: CaptureCompare | null;
	/** Absolute path of the diff image; null unless the capture is Changed with a pixel diff. */
	diff: string | null;
}

export const screenOutcomes = ['taken', 'couldnt', 'recipe-fixed', 'recipe-broke'] as const;
export type ScreenOutcome = (typeof screenOutcomes)[number];

/** One thing Claude tried while reaching a screen. */
export interface TriedStep {
	tool: string;
	detail: string;
	/** The plain sentence the step was refused with; null when it went through. */
	refused: string | null;
}

/** What the last run did for a screen. */
export interface ScreenAttempt {
	/** ISO time. */
	at: string;
	outcome: ScreenOutcome;
	reason: string | null;
	/** The last 60 steps. */
	tried: TriedStep[];
	blockedWrites: boolean;
	/** The model Claude tried the screen on. Left out when Claude was not asked (a replay), and in attempts from before the app chose models. */
	model?: ModelChoice;
}

/** A screen's screenshots, keyed by variant name, and its last attempt. */
export interface ScreenCaptures {
	captures: Record<string, CaptureEntry>;
	last: ScreenAttempt | null;
}

/** What a run did, for the summary on the project page. */
export interface RunSummary {
	/** ISO time. */
	finishedAt: string;
	taken: number;
	couldnt: number;
	recipeBroke: number;
	images: number;
	/** The images of screens taken that the run couldn't take, as "Offer summary at 390-dark". */
	missedImages: string[];
	blocked: BlockedWrite[];
	/** Selectors that matched nothing, and on how many screens. */
	unmatched: { selector: string; screens: number }[];
	invalid: string[];
	loginExpired: boolean;
	cancelled: boolean;
	/** Screens taken in this run that changed, and those taken for the first time. */
	changed: number;
	newScreens: number;
	/** Whether Claude explained the changes: `off` when not asked, cancelled, or nothing changed. */
	explain: ExplainState;
	/** How placing the screenshots in Figma ended. Left out when there was nothing to place, or no Figma page. */
	figma?: FigmaPlacementResult;
	/** What the run used of Claude, over all its flows and the explanation. Left out when it needed no Claude, and in runs from before the app measured it. */
	usage?: RunUsage;
}

export const explainStates = ['off', 'done', 'failed'] as const;
export type ExplainState = (typeof explainStates)[number];

/** All captures of a project, keyed by `screenStoreKey`. */
export interface CaptureRecord {
	version: 1;
	screens: Record<string, ScreenCaptures>;
	lastRun: RunSummary | null;
}

/** Whether a screen's screenshot still matches the code, from the files changed since it was taken. */
export const outdatedStates = ['outdated', 'maybe-outdated', 'cant-tell', 'fresh'] as const;
export type OutdatedState = (typeof outdatedStates)[number];

export interface ScreenOutdated {
	state: OutdatedState;
	/** Why, for the tooltip; null when fresh. */
	reason: string | null;
}

/** Which screenshots no longer match the code. */
export interface OutdatedReport {
	/** The commit compared against. */
	commit: string | null;
	/** Said when the fetch failed; null otherwise. */
	notice: string | null;
	/** By `screenStoreKey`, in flow order. Screens with no mark are absent. */
	screens: Record<string, ScreenOutdated>;
}

export const imageKinds = ['current', 'previous', 'diff'] as const;
export type ImageKind = (typeof imageKinds)[number];

export interface Project extends CaptureSettings {
	id: string;
	name: string;
	testAddress: string;
	appRepo: string | null;
	e2eRepo: string | null;
	figmaPage: string | null;
	screenshotFolder: string;
	/** ISO time. */
	createdAt: string;
	session: Session | null;
	/** The stacks found in the app repo; null until it has been checked. */
	stacks: Stack[] | null;
}

/** The saved projects, newest first, and a notice when the list file had damaged entries. */
export interface ProjectList {
	projects: Project[];
	notice: string | null;
}

/** The fields of the project form, in its order. */
export const projectFields = ['name', 'testAddress', 'appRepo', 'e2eRepo', 'figmaPage', 'screenshotFolder'] as const;
export type ProjectField = (typeof projectFields)[number];

/** What the form sends. A missing or empty optional field means "none". */
export interface ProjectInput {
	/** Set when editing. */
	id?: string;
	name: string;
	testAddress: string;
	appRepo?: string | null;
	e2eRepo?: string | null;
	figmaPage?: string | null;
	screenshotFolder?: string | null;
	/** Left out: a save keeps the stored setting (or the default, for a new project). */
	variants?: Variants;
	masking?: Masking;
	allowFormSubmit?: boolean;
	allowedWritePaths?: string[];
}

export type SaveResult = { ok: true; project: Project } | { ok: false; errors: Record<string, string> };

export interface SessionStatus {
	state: 'logged-in' | 'expired' | 'none' | 'unreachable' | 'busy' | 'error';
	savedAt?: string;
	message?: string;
}

export interface LoginEvent {
	projectId: string;
	state: 'waiting' | 'logged-in' | 'not-logged-in' | 'timed-out' | 'error';
	message?: string;
}

export interface ScanEvent {
	projectId: string;
	state: 'detecting' | 'scanning' | 'checking' | 'done' | 'failed' | 'cancelled';
	message?: string;
}

/** What a run takes: every active flow, some flows, or some screens. */
export type CaptureScope =
	| { kind: 'project' }
	| { kind: 'flows'; flowIds: string[] }
	| { kind: 'screens'; screens: ScreenRef[] };

/** What a run is waiting for. `between`: a pause while no page is open. */
export interface RunWait {
	kind: 'asked' | 'paused' | 'between';
	flowId: string | null;
	flowName: string | null;
	/** The screen being reached, when known. */
	screenName: string | null;
	reason: string;
	lastNote: string | null;
	/** ISO; null when there is no limit. */
	deadline: string | null;
	inexact: boolean;
	/** Why the last Done was refused. */
	error: string | null;
}

export interface RunAnswer {
	how: 'done' | 'skip' | 'continue';
	note: string;
}

export interface CaptureEvent {
	projectId: string;
	/** `waiting`: Claude asked for the designer. `paused`: the designer paused the run. */
	state: 'starting' | 'running' | 'waiting' | 'paused' | 'placing' | 'done' | 'failed' | 'cancelled';
	message?: string;
	/** With `waiting` and `paused`. */
	wait?: RunWait;
	/** With `placing`: the screenshots put in Figma so far, once the count is known. */
	placing?: { placed: number; total: number };
	/** With `done`, and with `cancelled` or `failed` (a reached plan limit) once the browser started; a run ended before that has none. */
	summary?: RunSummary;
}

export interface SetupItem {
	id: string;
	/** What is checked, as the designer reads it. */
	name: string;
	ok: boolean;
	/** What was found, e.g. a version. */
	detail: string;
	/** What to do when it is not ok. */
	fix?: string;
	/** A button the window offers to fix it. */
	action?: 'install-browser';
	/** A hint, never something missing: it is not counted in the setup's lead or ring. */
	optional?: boolean;
}

export interface UpdateStatus {
	state: 'up-to-date' | 'available' | 'local-changes' | 'no-remote' | 'offline' | 'error';
	/** New commits on GitHub. */
	behind?: number;
	/** Why it can't update. */
	message?: string;
}

export interface AppInfo {
	version: string;
	/** The short commit this copy runs. */
	commit: string;
	/** The folder new projects' screenshot folders are made in. */
	screenshotsDir: string;
}

export type SaveFlowsResult = { ok: true; list: FlowList } | { ok: false; errors: Record<string, string> };

export interface InstallResult {
	ok: boolean;
	message?: string;
}

export interface ApplyUpdateResult {
	ok: boolean;
	updated: boolean;
	message?: string;
}

export interface DesignLink {
	fileKey: string;
	nodeId: string; // '1:2'
	/** The canonical https://www.figma.com/… ?node-id=1-2 address. */
	url: string;
}

export type LinkDesignResult = { ok: true; link: DesignLink } | { ok: false; error: string };

export const differenceKinds = ['layout', 'spacing', 'text', 'color', 'missing', 'extra', 'other'] as const;
export type DifferenceKind = (typeof differenceKinds)[number];

export interface DesignDifference {
	area: Area;
	kind: DifferenceKind;
	note: string;
}

/** What Claude found when it compared a screenshot with a Figma frame. */
export interface DesignReview {
	summary: string;
	differences: DesignDifference[];
	frame: { width: number; height: number } | null;
}

export interface StoredDesignReview {
	result: DesignReview;
	/** Of the PNG Claude saw. */
	sha256: string;
	variant: string;
	fileKey: string;
	nodeId: string;
	/** ISO time. */
	at: string;
}

export interface DesignFile {
	version: 1;
	/** What sharing carries. */
	links: Record<string, DesignLink>;
	/** Stays on this Mac. */
	reviews: Record<string, StoredDesignReview>;
}

/** A frame the app placed or found for one screen and variant. */
export interface PlacedFrame {
	fileKey: string;
	nodeId: string; // '123:456'
	/** Of the bytes last posted into it; null while the frame is known but its picture isn't placed. */
	sha256: string | null;
	/** ISO time of the last change. */
	at: string;
}

export interface FigmaPlacements {
	version: 1;
	/** By `screenStoreKey`, then variant name. */
	frames: Record<string, Record<string, PlacedFrame>>;
	/** By flow id. */
	sections: Record<string, { fileKey: string; nodeId: string }>;
}

/** How a placement in Figma ended. */
export const placementStates = ['placed', 'partial', 'failed', 'skipped', 'cancelled'] as const;

export interface FigmaPlacementResult {
	state: (typeof placementStates)[number];
	placed: number;
	total: number;
	/** Why some or all weren't placed; null when all were. */
	reason: string | null;
	/** Screens with a design link that this placement placed. */
	linked: ScreenRef[];
}

/** What the window may know: which variants of which screens have a frame in the current file. By `screenStoreKey`. */
export type FigmaFrames = Record<string, string[]>;

/** A screen's design link and its last comparison, as the window shows them. */
export interface DesignReviewView {
	link: DesignLink | null;
	review: StoredDesignReview | null;
	/** The review no longer describes the screen: another frame, another screenshot, or none. */
	stale: boolean;
	/** The capture a new comparison would use. */
	variant: string | null;
	/** The reviewed image when there is a review, else that capture. */
	image: Uint8Array | null;
}

export interface DesignReviewEvent {
	projectId: string;
	flowId: string;
	screenId: string;
	state: 'running' | 'done' | 'failed' | 'cancelled';
	message?: string;
}

/** The project settings that travel in a share. Never the session, the three folders or allowFormSubmit. */
export interface SharedProject {
	id: string;
	name: string;
	testAddress: string;
	figmaPage: string | null;
	stacks: Stack[] | null;
	variants: Variants;
	masking: Masking;
	allowedWritePaths: string[];
}
export type SharedSettings = Pick<
	SharedProject,
	'name' | 'testAddress' | 'figmaPage' | 'variants' | 'masking' | 'allowedWritePaths'
>;
/** A flow list without the pending conflicts and the scan time. */
export interface SharedFlowList {
	flows: Flow[];
	sharedFiles: string[];
	dismissed: string[];
	resolved: string[];
}
export interface ShareBundle {
	format: 'flow-photographer';
	version: 1;
	exportedAt: string;
	project: SharedProject;
	flows: SharedFlowList;
	/** Keyed by `screenStoreKey`. */
	recipes: Record<string, ScreenRecipes>;
	/** Keyed by `screenStoreKey`. */
	designLinks: Record<string, DesignLink>;
}
export interface SharePreview {
	projectId: string;
	name: string;
	host: string;
	flows: number;
	hiddenFlows: number;
	/** Live screens of active flows. */
	screens: number;
	/** The rest. */
	hiddenScreens: number;
	/** Screens with a recipe. */
	recipes: number;
	designLinks: number;
	/** The name of this Mac's project with the same id. */
	existing: string | null;
}
export type ShareTextResult = { ok: true; text: string } | { ok: false; error: string };
export type PreviewResult = { ok: true; preview: SharePreview } | { ok: false; error: string };
export const importModes = ['new', 'copy'] as const;
export type ImportMode = (typeof importModes)[number];
export type ImportResult = { ok: true; project: Project } | { ok: false; error: string };
export interface CopyShareResult {
	length: number;
	long: boolean;
}
export const shareGroups = ['project', 'flows', 'recipes'] as const;
export type ShareGroup = (typeof shareGroups)[number];
/** One side of a difference, as plain lines of text. */
export interface ShareSide {
	title: string;
	lines: string[];
}
export interface ShareDifference {
	id: string;
	group: ShareGroup;
	kind: 'changed' | 'new';
	/** E.g. "Test address", "Flow", "Screen", "Recipe", "Design link". */
	label: string;
	/** The flow (and screen) it belongs to, e.g. "Create an offer › Summary". */
	context: string | null;
	/** Null for a new item. */
	mine: ShareSide | null;
	theirs: ShareSide;
}
export type DifferencesResult = { ok: true; differences: ShareDifference[] } | { ok: false; error: string };
export const shareChoices = ['mine', 'theirs', 'add', 'skip'] as const;
export type ShareChoice = (typeof shareChoices)[number];
export type ApplyShareResult = { ok: true; project: Project; loggedOut: boolean } | { ok: false; error: string };

/** The Claude models a job can run on. Each alias points at the newest model of its kind. */
export const modelChoices = ['haiku', 'sonnet', 'opus'] as const;
export type ModelChoice = (typeof modelChoices)[number];

/** What the app asks Claude to do; each has its own model. */
export const claudeJobs = ['scan', 'capture', 'explain', 'review', 'figma'] as const;
export type ClaudeJob = (typeof claudeJobs)[number];

/** The app's settings (`<userData>/settings.json`): per Mac, for every project, never shared. */
export interface AppSettings {
	version: 1;
	models: Record<ClaudeJob, ModelChoice>;
	/** A screen the capture model couldn't reach is tried once more on Opus. */
	opusRetry: boolean;
	/** Warn when one run has used this much of the 5-hour limit. Whole percent, 1 to 100. */
	warnRunPercent: number;
	/** Warn when the 5-hour or the weekly limit is this much used. */
	warnPlanPercent: number;
	/** Stop a run that has used this much of the 5-hour limit. Above `warnRunPercent`. */
	stopRunPercent: number;
	stopEnabled: boolean;
}

/** The settings that are whole percentages. */
export const percentFields = ['warnRunPercent', 'warnPlanPercent', 'stopRunPercent'] as const;

/** `errors` holds a message per field name that was refused. */
export type SaveSettingsResult = { ok: true; settings: AppSettings } | { ok: false; errors: Record<string, string> };

/** One of the plan's usage windows, as Claude last reported it. */
export interface PlanWindow {
	/** How much of the window is used, from 0 to 1. */
	utilization: number;
	/** When the window resets, as an ISO time. */
	resetsAt: string;
}

/** The designer's plan usage, as a Claude run reported it at `at`. Any part Claude left out is null. */
export interface PlanUsage {
	fiveHour: PlanWindow | null;
	sevenDay: PlanWindow | null;
	/** Claude's own word for the plan's state, such as `allowed` or `rejected`. */
	status: string | null;
	at: string;
}

/** What a run used of one model. Cache reads are apart: they cost far less. */
export interface ModelTokens {
	input: number;
	output: number;
	cacheCreate: number;
	cacheRead: number;
	/** The price at API list rates: a comparison only, since the designer pays for a plan. */
	costUsd: number;
}

/** What the designer starts that runs Claude. Explaining changes runs inside a capture. */
export const runJobs = ['scan', 'capture', 'review', 'figma'] as const;
export type RunJob = (typeof runJobs)[number];

/** How a run ended: `stopped` by the app at the stop percent, `limit` when the plan's limit was reached. */
export const runOutcomes = ['done', 'failed', 'cancelled', 'stopped', 'limit'] as const;
export type RunOutcome = (typeof runOutcomes)[number];

/** How a run ends when the app has not stopped it: what the job's manager reports to the usage log. */
export const runEndings = ['done', 'failed', 'cancelled'] as const;
export type RunEnding = (typeof runEndings)[number];

/** Why the app stopped a run: `share` at the stop percent, `limit` when the plan's limit was reached. */
export type StopReason = 'share' | 'limit';

/** A running job's usage so far, pushed to the window about once a second. */
export interface UsageLive {
	runId: string;
	job: RunJob;
	projectId: string;
	/** Input, output and cache-creation tokens. */
	tokens: number;
	/** How much of the 5-hour limit the plan's use rose by during the run, in percentage points; null when Claude reports no plan numbers. */
	share: number | null;
	plan: PlanUsage | null;
	/** True on the run's last event. */
	done: boolean;
}

/**
 * A notice about Claude use. `run`: one run uses a lot; `plan`: a limit is nearly used; `claude`: Claude's own
 * warning; `stopped`: the app stopped a run at the stop percent; `limit`: the plan's limit was reached and the run
 * stopped. Only the first three are worth a notification.
 */
export interface UsageWarning {
	id: string;
	kind: 'run' | 'plan' | 'claude' | 'stopped' | 'limit';
	/** The run it is about; null for a notice about the plan. */
	job: RunJob | null;
	projectId: string | null;
	text: string;
}

/** What one run used, over all its Claude processes. */
export interface RunUsage {
	/** By model family: `haiku`, `sonnet`, `opus`, or `other`. */
	models: Record<string, ModelTokens>;
	turns: number;
	tokens: number;
	costUsd: number;
	share: number | null;
	/** Why the app stopped the run, if it did. */
	stopped: StopReason | null;
	/**
	 * Set when a Claude process ended without its result (killed by a cancel, a stop or a timeout). Its tokens are
	 * counted from its replies, but its turns and its price were never reported, so `turns` and `costUsd` are too low.
	 */
	partial?: true;
}

/** One finished run in the usage log (`<userData>/usage.jsonl`): numbers, names of models, and times. Never a prompt, an answer or a path. */
export interface UsageLine {
	/** When the run ended. */
	at: string;
	job: RunJob;
	projectId: string;
	models: Record<string, ModelTokens>;
	turns: number;
	durationMs: number;
	/** The first and the last plan values the run saw. */
	planStart: PlanUsage | null;
	planEnd: PlanUsage | null;
	/** The run's share of the 5-hour window as the tracker kept it, a 5-hour reset in the run included. Missing in older lines. */
	share?: number | null;
	outcome: RunOutcome;
}

export interface UsageTotals {
	runs: number;
	/** Input, output and cache-creation tokens. */
	tokens: number;
	costUsd: number;
}

/** The usage page: the last 7 or 30 days. */
export interface UsageReport {
	days: 7 | 30;
	/** The latest plan values any run reported, however old. */
	plan: PlanUsage | null;
	byJob: Record<RunJob, UsageTotals>;
	/** The project that used the most first. */
	byProject: { projectId: string; totals: UsageTotals }[];
	byModel: Record<string, UsageTotals>;
	/** Newest first, at most 200. `share`: how much of the 5-hour limit the run used, when its plan values tell. */
	runs: (UsageLine & { share: number | null })[];
}
