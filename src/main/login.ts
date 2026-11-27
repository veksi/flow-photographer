import { readFile } from 'node:fs/promises';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import type { LoginEvent, SessionStatus } from '../shared/types.ts';
import { isBrowserInstalled, launchChromium } from './browser.ts';
import { createLoginWatcher, isLoginPage, isSameHost, probeLoginFields } from './login-page.ts';
import type { PageSample } from './login-page.ts';
import type { ProjectStore, StorageState } from './projects.ts';

/**
 * Logging in by hand, and checking saved sessions.
 *
 * The app never types into a login form. The designer logs in themselves in a Chromium window the
 * app opens; the app watches the page and saves the session once they reach the app. Session
 * checks only open a page and look at it. Session contents are never logged.
 */

type Launch = (headless: boolean) => Promise<Browser>;

type FinishHow = 'detected' | 'confirmed' | 'closed' | 'cancelled' | 'timeout';

/** The open login window. */
interface ActiveLogin {
	projectId: string;
	finish: (how: FinishHow) => Promise<void>;
}

const viewport = { width: 1440, height: 900 };
const pollMs = 500;
const loginTimeoutMs = 10 * 60_000;
const loadTimeoutMs = 10_000;
const settleTimeoutMs = 5000;

const firstLine = (error: unknown) => (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';

/**
 * Opens a URL headless, with a saved session or a clean browser, and says whether it landed on a
 * login page. Never types or clicks.
 */
export async function probeAddress(
	{ url, testAddress, storageStatePath }: { url: string; testAddress: string; storageStatePath: string | null },
	launch: Launch = launchChromium
): Promise<
	{ ok: true; loginPage: boolean; url: string; origin: string; state: StorageState } | { ok: false; message: string }
> {
	let browser: Browser | undefined;

	try {
		browser = await launch(true);

		const context = await browser.newContext({ viewport, storageState: storageStatePath ?? undefined });
		const page = await context.newPage();

		await page.goto(url, { waitUntil: 'load', timeout: loadTimeoutMs });
		await page.waitForLoadState('networkidle', { timeout: settleTimeoutMs }).catch(() => undefined);

		// A late redirect can destroy the page mid-look; look once more after it loads.
		const fields = await page.evaluate(probeLoginFields).catch(async () => {
			await page.waitForLoadState('load', { timeout: loadTimeoutMs });

			return page.evaluate(probeLoginFields);
		});
		const finalUrl = page.url();

		return {
			ok: true,
			loginPage: isLoginPage({ url: finalUrl, ...fields }, testAddress),
			url: finalUrl,
			origin: new URL(finalUrl).origin,
			state: await context.storageState({ indexedDB: true }),
		};
	} catch (error) {
		return { ok: false, message: `${firstLine(error)} Check the address, and whether it needs VPN.` };
	} finally {
		await browser?.close().catch(() => undefined);
	}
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

	async function start(projectId: string): Promise<void> {
		if (active) {
			emit({ projectId, state: 'error', message: 'A login window is already open. Finish or cancel it first.' });

			return;
		}

		// Claimed before the first await, so a double click can't open a second window.
		const claim: ActiveLogin = { projectId, finish: async () => undefined };

		active = claim;

		const refuse = (message: string) => {
			active = null;
			emit({ projectId, state: 'error', message });
		};
		const project = await store.get(projectId);

		if (!project) return refuse('This project no longer exists.');
		if (!(await isBrowserInstalled())) return refuse('Install the browser for logging in first (see Setup).');

		let browser: Browser;

		try {
			browser = await launch(false);
		} catch (error) {
			return refuse(`Couldn't open the browser: ${firstLine(error)}`);
		}

		let context: BrowserContext;
		let page: Page;

		try {
			context = await browser.newContext({ viewport });
			page = await context.newPage();
		} catch (error) {
			// The browser started but can't be used: close it, or it would stay open for good.
			await browser.close().catch(() => undefined);

			return refuse(`Couldn't open the browser: ${firstLine(error)}`);
		}

		const { testAddress } = project;
		const watcher = createLoginWatcher(testAddress);
		/**
		 * The last page seen, and the session while on the app (it can't be read after the window closes).
		 */
		const latest: { sample: PageSample | null; state: StorageState | null } = { sample: null, state: null };
		let finished = false;
		let looking = false;
		let poll: NodeJS.Timeout | undefined;
		let timeout: NodeJS.Timeout | undefined;

		const currentPage = () => context.pages().at(-1);

		async function save(state: StorageState, origin: string): Promise<void> {
			await store.writeSession(projectId, state, origin);
			emit({ projectId, state: 'logged-in' });
		}

		async function finish(how: FinishHow): Promise<void> {
			if (finished) return;
			finished = true;
			clearInterval(poll);
			clearTimeout(timeout);

			try {
				const page = currentPage();

				if ((how === 'detected' || how === 'confirmed') && page) {
					await save(await context.storageState({ indexedDB: true }), new URL(page.url()).origin);
				} else if (how === 'closed' && latest.sample && latest.state && watcher.acceptsOnClose(latest.sample)) {
					await save(latest.state, new URL(latest.sample.url).origin);
				} else {
					emit({ projectId, state: how === 'timeout' ? 'timed-out' : 'not-logged-in' });
				}
			} catch (error) {
				emit({ projectId, state: 'error', message: `Couldn't save the login: ${firstLine(error)}` });
			} finally {
				active = null;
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

		claim.finish = finish;
		browser.on('disconnected', () => void finish('closed'));
		// On macOS the browser can outlive its last window, so a closed window ends the login too.
		const endWhenLastPageCloses = (opened: Page) =>
			opened.on('close', () => {
				if (!context.pages().length) void finish('closed');
			});

		endWhenLastPageCloses(page);
		context.on('page', endWhenLastPageCloses);

		emit({ projectId, state: 'waiting' });
		poll = setInterval(() => void look(), pollMs);
		timeout = setTimeout(() => void finish('timeout'), loginTimeoutMs);
		// A wrong address still leaves the window open, showing the browser's error page.
		await page.goto(testAddress).catch(() => undefined);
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
			await store.clearSession(projectId);

			// Never show the parse error: it quotes the file, which holds live cookies.
			return (error as NodeJS.ErrnoException).code === 'ENOENT'
				? none
				: { state: 'none', message: "The saved login couldn't be read, so it was removed. Log in again." };
		}

		const result = await probeAddress(
			{ url: project.testAddress, testAddress: project.session.origin, storageStatePath: file },
			launch
		);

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
