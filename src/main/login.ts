import { readFile } from 'node:fs/promises';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import type { LoginEvent, SessionStatus } from '../shared/types.ts';
import { isSameHost } from './address.ts';
import { isBrowserInstalled, launchChromium, viewport } from './browser.ts';
import type { Launch } from './browser.ts';
import { createLoginWatcher, isLoginPage, probeLoginFields } from './login-page.ts';
import type { PageSample } from './login-page.ts';
import { firstLine, probeAddress } from './probe.ts';
import type { ProjectStore, StorageState } from './projects.ts';

/**
 * Logging in by hand, and checking saved sessions.
 *
 * The app never types into a login form. The designer logs in themselves in a Chromium window the
 * app opens; the app watches the page and saves the session once they reach the app. Session
 * checks only open a page and look at it. Session contents are never logged.
 */

type FinishHow = 'detected' | 'confirmed' | 'closed' | 'cancelled' | 'timeout';

/** A login event without its project. */
type LoginUpdate = Omit<LoginEvent, 'projectId'>;

/** The login in progress: starting up, or with its window open. */
interface ActiveLogin {
	projectId: string;
	finish: (how: FinishHow) => Promise<void>;
}

interface LoginWindow {
	browser: Browser;
	context: BrowserContext;
	page: Page;
}

const pollMs = 500;
const loginTimeoutMs = 10 * 60_000;

/**
 * Watches an open login window until the designer has logged in, closes it, cancels, or time runs
 * out. Then it saves the session or says why not, and closes the browser.
 *
 * @param save Stores the session of a finished login.
 * @param onEnd Called once, when the login is over either way.
 * @returns `finish`, to end the login from outside (the designer confirmed or cancelled).
 */
function watchLogin({
	window: { browser, context, page },
	testAddress,
	save,
	emit,
	onEnd,
}: {
	window: LoginWindow;
	testAddress: string;
	save: (state: StorageState, origin: string) => Promise<unknown>;
	emit: (update: LoginUpdate) => void;
	onEnd: () => void;
}): ActiveLogin['finish'] {
	const watcher = createLoginWatcher(testAddress);
	/**
	 * The last page seen, and the session while on the app (it can't be read after the window closes).
	 */
	const latest: { sample: PageSample | null; state: StorageState | null } = { sample: null, state: null };
	let finished = false;
	let looking = false;

	const currentPage = () => context.pages().at(-1);

	async function finish(how: FinishHow): Promise<void> {
		if (finished) return;
		finished = true;
		clearInterval(poll);
		clearTimeout(timeout);

		try {
			const page = currentPage();

			if ((how === 'detected' || how === 'confirmed') && page) {
				await save(await context.storageState({ indexedDB: true }), new URL(page.url()).origin);
				emit({ state: 'logged-in' });
			} else if (how === 'closed' && latest.sample && latest.state && watcher.acceptsOnClose(latest.sample)) {
				await save(latest.state, new URL(latest.sample.url).origin);
				emit({ state: 'logged-in' });
			} else {
				emit({ state: how === 'timeout' ? 'timed-out' : 'not-logged-in' });
			}
		} catch (error) {
			emit({ state: 'error', message: `Couldn't save the login: ${firstLine(error)}` });
		} finally {
			onEnd();
			await browser.close().catch(() => undefined);
		}
	}

	async function look(): Promise<void> {
		const page = currentPage();

		if (looking || finished || !page) return;
		looking = true;

		try {
			const fields = await page.evaluate(probeLoginFields);
			const sample: PageSample = { url: page.url(), ...fields };

			if (!isLoginPage(sample, testAddress) && isSameHost(sample.url, testAddress)) {
				latest.state = await context.storageState({ indexedDB: true });
			}
			latest.sample = sample;
			if (watcher.observe(sample, Date.now())) await finish('detected');
		} catch {
			// The page is navigating; look again on the next tick.
		} finally {
			looking = false;
		}
	}

	const poll = setInterval(() => void look(), pollMs);
	const timeout = setTimeout(() => void finish('timeout'), loginTimeoutMs);

	browser.on('disconnected', () => void finish('closed'));
	// On macOS the browser can outlive its last window, so a closed window ends the login too.
	const endWhenLastPageCloses = (opened: Page) =>
		opened.on('close', () => {
			if (!context.pages().length) void finish('closed');
		});

	endWhenLastPageCloses(page);
	context.on('page', endWhenLastPageCloses);

	emit({ state: 'waiting' });

	return finish;
}

/**
 * One login window at a time, across all projects.
 */
export function createLoginManager({
	store,
	emit,
	launch = launchChromium,
}: {
	store: ProjectStore;
	emit: (event: LoginEvent) => void;
	launch?: Launch;
}) {
	let active: ActiveLogin | null = null;
	const checks = new Map<string, Promise<SessionStatus>>();

	/** A browser with one empty page. A browser that starts but can't be used is closed again. */
	async function openWindow(): Promise<LoginWindow> {
		const browser = await launch(false);

		try {
			const context = await browser.newContext({ viewport });

			return { browser, context, page: await context.newPage() };
		} catch (error) {
			await browser.close().catch(() => undefined);
			throw error;
		}
	}

	async function start(projectId: string): Promise<void> {
		if (active) {
			emit({ projectId, state: 'error', message: 'A login window is already open. Finish or cancel it first.' });

			return;
		}

		// Claimed before the first await, so a double click can't open a second window. Until the
		// window is up, cancelling only marks the claim, and the steps below stop at the next check.
		let cancelled = false;
		const claim: ActiveLogin = {
			projectId,
			finish: async (how) => {
				if (how === 'cancelled') cancelled = true;
			},
		};

		active = claim;

		const say = (update: LoginUpdate) => emit({ projectId, ...update });
		/** Only this login's claim is released: a later login may hold the place by then. */
		const release = () => {
			if (active === claim) active = null;
		};
		/** Ends a login that never got its window. */
		const stop = (update: LoginUpdate) => {
			release();
			say(update);
		};
		let project: Awaited<ReturnType<ProjectStore['get']>>;

		try {
			project = await store.get(projectId);
			if (!project) return stop({ state: 'error', message: 'This project no longer exists.' });
			if (!(await isBrowserInstalled())) {
				return stop({ state: 'error', message: 'Install the browser for logging in first (see Setup).' });
			}
		} catch (error) {
			return stop({ state: 'error', message: `Couldn't start the login: ${firstLine(error)}` });
		}
		if (cancelled) return stop({ state: 'not-logged-in' });

		let window: LoginWindow;

		try {
			window = await openWindow();
		} catch (error) {
			return stop({ state: 'error', message: `Couldn't open the browser: ${firstLine(error)}` });
		}
		if (cancelled) {
			await window.browser.close().catch(() => undefined);

			return stop({ state: 'not-logged-in' });
		}

		const { testAddress } = project;

		claim.finish = watchLogin({
			window,
			testAddress,
			save: (state, origin) => store.writeSession(projectId, state, origin, testAddress),
			emit: say,
			onEnd: release,
		});
		// A wrong address still leaves the window open, showing the browser's error page.
		await window.page.goto(testAddress).catch(() => undefined);
	}

	async function runCheck(projectId: string): Promise<SessionStatus> {
		const none: SessionStatus = { state: 'none' };
		if (active?.projectId === projectId) return { state: 'busy' };

		const project = await store.get(projectId);

		if (!project?.session) return none;

		const file = store.sessionPath(projectId);

		try {
			JSON.parse(await readFile(file, 'utf8'));
		} catch (error) {
			// A login saved while the damaged file was being read is kept, and checked instead.
			if ((await store.clearSession(projectId, project.session)).session) return runCheck(projectId);

			// Never show the parse error: it quotes the file, which holds live cookies.
			return (error as NodeJS.ErrnoException).code === 'ENOENT'
				? none
				: { state: 'none', message: "The saved login couldn't be read, so it was removed. Log in again." };
		}

		const result = await probeAddress(
			{ url: project.testAddress, testAddress: project.session.origin, storageStatePath: file },
			launch
		);

		// The address or the login may have changed while the page loaded: this answer is then for an old one.
		const now = await store.get(projectId);

		if (now?.testAddress !== project.testAddress || now.session?.savedAt !== project.session.savedAt) {
			return runCheck(projectId);
		}

		if (!result.ok) return { state: 'unreachable', message: result.message };
		if (result.loginPage) return { state: 'expired', savedAt: project.session.savedAt };

		// Apps may refresh cookies on load; keep the newest ones, unless the session changed meanwhile.
		const updated = await store.refreshSession(projectId, result.state, project.session);

		if (!updated) return runCheck(projectId);

		return { state: 'logged-in', savedAt: updated.session?.savedAt };
	}

	return {
		start,

		async confirm() {
			await active?.finish('confirmed');
		},

		async cancel() {
			await active?.finish('cancelled');
		},

		activeProjectId() {
			return active?.projectId ?? null;
		},

		check(projectId: string): Promise<SessionStatus> {
			const running = checks.get(projectId);

			if (running) return running;

			const check = runCheck(projectId)
				.catch((error): SessionStatus => ({ state: 'error', message: firstLine(error) }))
				.finally(() => checks.delete(projectId));

			checks.set(projectId, check);

			return check;
		},
	};
}
