import { vi } from 'vitest';
import { defaultCaptureSettings } from '../../shared/capture-defaults.ts';
import { defaultSettings } from '../../shared/settings-defaults.ts';
import type { FlowBridge } from '../../shared/bridge.ts';
import type {
	AppSettings,
	CaptureEvent,
	DesignLink,
	DesignReviewEvent,
	FlowList,
	LoginEvent,
	Project,
	ScanEvent,
	SharePreview,
	UsageLive,
	UsageReport,
	UsageWarning,
} from '../../shared/types.ts';

/** A project for tests. Values are made up. */
export function projectFixture(overrides: Partial<Project> = {}): Project {
	return {
		id: 'alpha',
		name: 'Alpha',
		testAddress: 'https://alpha.example.com',
		appRepo: null,
		e2eRepo: null,
		figmaPage: null,
		screenshotFolder: '/tmp/alpha',
		createdAt: '2026-11-01T10:00:00.000Z',
		session: null,
		stacks: null,
		...defaultCaptureSettings(),
		...overrides,
	};
}

/** A design link for tests. The file key is made up. */
export const designLinkFixture: DesignLink = {
	fileKey: 'AbCdEfGhIjKlMnOpQrStUv',
	nodeId: '1:2',
	url: 'https://www.figma.com/design/AbCdEfGhIjKlMnOpQrStUv/Shop?node-id=1-2',
};

/** A share's preview for tests. Values are made up. */
export function previewFixture(overrides: Partial<SharePreview> = {}): SharePreview {
	return {
		projectId: 'alpha',
		name: 'Alpha',
		host: 'alpha.example.com',
		flows: 2,
		hiddenFlows: 1,
		screens: 5,
		hiddenScreens: 4,
		recipes: 2,
		designLinks: 1,
		existing: null,
		...overrides,
	};
}

export const emptyFlows: FlowList = {
	scannedAt: null,
	dismissed: [],
	conflicts: [],
	resolved: [],
	sharedFiles: [],
	flows: [],
};

export type FakeBridge = FlowBridge & {
	emitLogin: (event: LoginEvent) => void;
	emitScan: (event: ScanEvent) => void;
	emitCapture: (event: CaptureEvent) => void;
	emitDesignReview: (event: DesignReviewEvent) => void;
	emitUsage: (event: UsageLive) => void;
	emitUsageWarning: (event: UsageWarning) => void;
};

/** A usage report with nothing in it. */
export const emptyUsage = (days: 7 | 30 = 7): UsageReport => ({
	days,
	plan: null,
	byJob: {
		scan: { runs: 0, tokens: 0, costUsd: 0 },
		capture: { runs: 0, tokens: 0, costUsd: 0 },
		review: { runs: 0, tokens: 0, costUsd: 0 },
		figma: { runs: 0, tokens: 0, costUsd: 0 },
	},
	byProject: [],
	byModel: {},
	runs: [],
});

/**
 * A `FlowBridge` whose functions are mocks that resolve with plain defaults. `emitLogin`, `emitScan`, `emitCapture`
 * and `emitDesignReview` push events to the subscribers.
 */
export function fakeBridge(overrides: Partial<FlowBridge> = {}): FakeBridge {
	const loginListeners = new Set<(event: LoginEvent) => void>();
	const scanListeners = new Set<(event: ScanEvent) => void>();
	const captureListeners = new Set<(event: CaptureEvent) => void>();
	const designReviewListeners = new Set<(event: DesignReviewEvent) => void>();
	const usageListeners = new Set<(event: UsageLive) => void>();
	const usageWarningListeners = new Set<(event: UsageWarning) => void>();
	const bridge: FlowBridge = {
		appInfo: vi.fn(async () => ({
			version: '0.1.0',
			commit: 'abc1234',
			screenshotsDir: '/Users/me/Pictures/Flow Photographer',
		})),
		checkSetup: vi.fn(async () => []),
		checkFigma: vi.fn(async () => ({
			id: 'figma',
			name: 'Figma connected to Claude',
			ok: true,
			optional: true,
			detail: 'claude.ai Figma',
		})),
		checkForUpdate: vi.fn(async () => ({ state: 'up-to-date' as const })),
		applyUpdate: vi.fn(async () => ({ ok: true, updated: true })),
		listProjects: vi.fn(async () => ({ projects: [], notice: null })),
		saveProject: vi.fn(async () => ({ ok: true as const, project: projectFixture() })),
		deleteProject: vi.fn(async () => {}),
		pickFolder: vi.fn(async () => null),
		startLogin: vi.fn(async () => {}),
		confirmLogin: vi.fn(async () => {}),
		cancelLogin: vi.fn(async () => {}),
		logout: vi.fn(async () => projectFixture()),
		checkSession: vi.fn(async () => ({ state: 'none' as const })),
		installBrowser: vi.fn(async () => ({ ok: true })),
		onLoginState: vi.fn((callback: (event: LoginEvent) => void) => {
			loginListeners.add(callback);

			return () => void loginListeners.delete(callback);
		}),
		getFlows: vi.fn(async () => emptyFlows),
		saveFlows: vi.fn(async () => ({ ok: true as const, list: emptyFlows })),
		resolveConflict: vi.fn(async () => emptyFlows),
		startScan: vi.fn(async () => {}),
		cancelScan: vi.fn(async () => {}),
		onScanState: vi.fn((callback: (event: ScanEvent) => void) => {
			scanListeners.add(callback);

			return () => void scanListeners.delete(callback);
		}),
		startCapture: vi.fn(async () => {}),
		cancelCapture: vi.fn(async () => {}),
		pauseCapture: vi.fn(async () => {}),
		answerCapture: vi.fn(async (): Promise<string | null> => null),
		onCaptureState: vi.fn((callback: (event: CaptureEvent) => void) => {
			captureListeners.add(callback);

			return () => void captureListeners.delete(callback);
		}),
		getCaptures: vi.fn(async () => ({ version: 1 as const, screens: {}, lastRun: null })),
		getCaptureImage: vi.fn(async () => null),
		getOutdated: vi.fn(async () => ({ commit: null, notice: null, screens: {} })),
		getRecipes: vi.fn(async () => ({ version: 1 as const, screens: {} })),
		clearRecipe: vi.fn(async () => ({ version: 1 as const, screens: {} })),
		setAllowFormSubmit: vi.fn(async () => projectFixture()),
		getDesignLinks: vi.fn(async () => ({})),
		linkDesign: vi.fn(async () => ({ ok: true as const, link: designLinkFixture })),
		unlinkDesign: vi.fn(async () => {}),
		getDesignReview: vi.fn(async () => ({ link: null, review: null, stale: false, variant: null, image: null })),
		startDesignReview: vi.fn(async () => {}),
		cancelDesignReview: vi.fn(async () => {}),
		getRunningDesignReview: vi.fn(async () => null),
		onDesignReviewState: vi.fn((callback: (event: DesignReviewEvent) => void) => {
			designReviewListeners.add(callback);

			return () => void designReviewListeners.delete(callback);
		}),
		copyShareCode: vi.fn(async () => ({ length: 1200, long: false })),
		exportShareFile: vi.fn(async (): Promise<string | null> => null),
		readClipboardShare: vi.fn(async () => ({
			ok: false as const,
			error: 'The clipboard holds no Flow Photographer share.',
		})),
		pickShareFile: vi.fn(async () => null),
		previewShare: vi.fn(async () => ({ ok: true as const, preview: previewFixture() })),
		importShare: vi.fn(async () => ({ ok: true as const, project: projectFixture() })),
		getShareDifferences: vi.fn(async () => ({ ok: true as const, differences: [] })),
		applyShareChoices: vi.fn(async () => ({ ok: true as const, project: projectFixture(), loggedOut: false })),
		getSettings: vi.fn(async (): Promise<AppSettings> => structuredClone(defaultSettings)),
		saveSettings: vi.fn(async (input: AppSettings) => ({ ok: true as const, settings: input })),
		getUsage: vi.fn(async (days: 7 | 30) => emptyUsage(days)),
		onUsageState: vi.fn((callback: (event: UsageLive) => void) => {
			usageListeners.add(callback);

			return () => void usageListeners.delete(callback);
		}),
		onUsageWarning: vi.fn((callback: (event: UsageWarning) => void) => {
			usageWarningListeners.add(callback);

			return () => void usageWarningListeners.delete(callback);
		}),
		getFigmaFrames: vi.fn(async () => ({})),
		openFigmaFrame: vi.fn(async () => true),
		openFigmaPage: vi.fn(async () => true),
		cancelFigmaPlacement: vi.fn(async () => {}),
		compareLinked: vi.fn(async () => {}),
		...overrides,
	};

	return {
		...bridge,
		emitLogin: (event) => loginListeners.forEach((listener) => listener(event)),
		emitScan: (event) => scanListeners.forEach((listener) => listener(event)),
		emitCapture: (event) => captureListeners.forEach((listener) => listener(event)),
		emitDesignReview: (event) => designReviewListeners.forEach((listener) => listener(event)),
		emitUsage: (event) => usageListeners.forEach((listener) => listener(event)),
		emitUsageWarning: (event) => usageWarningListeners.forEach((listener) => listener(event)),
	};
}
