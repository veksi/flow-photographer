import { readFile } from 'node:fs/promises';
import { isBrowserInstalled, launchChromium } from './browser.js';
import { createLoginWatcher, isLoginPage, isSameHost, probeLoginFields } from './login-page.js';

/**
 * Logging in by hand, and checking saved sessions.
 *
 * The app never types into a login form. The designer logs in themselves in a Chromium window the
 * app opens; the app watches the page and saves the session once they reach the app. Session
 * checks only open a page and look at it. Session contents are never logged.
 */

/** @typedef {import('playwright-core').Browser} Browser */
/** @typedef {import('playwright-core').BrowserContext} BrowserContext */
/** @typedef {import('./login-page.js').PageSample} PageSample */
/** @typedef {ReturnType<typeof import('./projects.js').createProjectStore>} ProjectStore */

/**
 * @typedef {object} LoginEvent
 * @property {string} projectId
 * @property {'waiting' | 'logged-in' | 'not-logged-in' | 'timed-out' | 'error'} state
 * @property {string} [message]
 */

/**
 * @typedef {object} SessionStatus
 * @property {'logged-in' | 'expired' | 'none' | 'unreachable' | 'busy' | 'error'} state
 * @property {string} [savedAt]
 * @property {string} [message]
 */

/** @typedef {(headless: boolean) => Promise<Browser>} Launch */

/**
 * @typedef {object} ActiveLogin The open login window.
 * @property {string} projectId
 * @property {(how: 'detected' | 'confirmed' | 'closed' | 'cancelled' | 'timeout') => Promise<void>} finish
 */

const viewport = { width: 1440, height: 900 };
const pollMs = 500;
const loginTimeoutMs = 10 * 60_000;
const loadTimeoutMs = 10_000;
const settleTimeoutMs = 5000;

/** @param {unknown} error */
const firstLine = (error) => (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';

/**
 * Opens a URL headless, with a saved session or a clean browser, and says whether it landed on a
 * login page. Never types or clicks.
 *
 * @param {{ url: string, testAddress: string, storageStatePath: string | null }} options
 * @param {Launch} [launch]
 * @returns {Promise<{ ok: true, loginPage: boolean, url: string, origin: string, state: object } | { ok: false, message: string }>}
 */
export async function probeAddress({ url, testAddress, storageStatePath }, launch = launchChromium) {
	/** @type {Browser | undefined} */
	let browser;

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
 *
 * @param {{ store: ProjectStore, emit: (event: LoginEvent) => void, launch?: Launch }} options
 */
export function createLoginManager({ store, emit, launch = launchChromium }) {
	/** @type {ActiveLogin | null} */
	let active = null;
	/** @type {Map<string, Promise<SessionStatus>>} */
	const checks = new Map();

	/** @param {string} projectId */
	async function start(projectId) {
		if (active) {
			emit({ projectId, state: 'error', message: 'A login window is already open. Finish or cancel it first.' });

			return;
		}

		// Claimed before the first await, so a double click can't open a second window.
		/** @type {ActiveLogin} */
		const claim = { projectId, finish: async () => undefined };

		active = claim;

		/** @param {string} message */
		const refuse = (message) => {
			active = null;
			emit({ projectId, state: 'error', message });
		};
		const project = await store.get(projectId);

		if (!project) return refuse('This project no longer exists.');
		if (!(await isBrowserInstalled())) return refuse('Install the browser for logging in first (see Setup).');

		/** @type {Browser} */
		let browser;

		try {
			browser = await launch(false);
		} catch (error) {
			return refuse(`Couldn't open the browser: ${firstLine(error)}`);
		}

		/** @type {BrowserContext} */
		let context;
		/** @type {import('playwright-core').Page} */
		let page;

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
		 *
		 * @type {{ sample: PageSample | null, state: object | null }}
		 */
		const latest = { sample: null, state: null };
		let finished = false;
		let looking = false;
		/** @type {NodeJS.Timeout | undefined} */
		let poll;
		/** @type {NodeJS.Timeout | undefined} */
		let timeout;

		const currentPage = () => context.pages().at(-1);

		/** @param {object} state @param {string} origin */
		async function save(state, origin) {
			await store.writeSession(projectId, state, origin);
			emit({ projectId, state: 'logged-in' });
		}

		/** @param {'detected' | 'confirmed' | 'closed' | 'cancelled' | 'timeout'} how */
		async function finish(how) {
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

		async function look() {
			const page = currentPage();

			if (looking || finished || !page) return;
			looking = true;

			try {
				const fields = await page.evaluate(probeLoginFields);
				/** @type {PageSample} */
				const sample = { url: page.url(), ...fields };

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
		const endWhenLastPageCloses = (/** @type {import('playwright-core').Page} */ opened) =>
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

	/** @param {string} projectId */
	async function runCheck(projectId) {
		/** @type {SessionStatus} */
		const none = { state: 'none' };
		if (active?.projectId === projectId) return /** @type {SessionStatus} */ ({ state: 'busy' });

		const project = await store.get(projectId);

		if (!project?.session) return none;

		const file = store.sessionPath(projectId);

		try {
			JSON.parse(await readFile(file, 'utf8'));
		} catch (error) {
			await store.clearSession(projectId);

			// Never show the parse error: it quotes the file, which holds live cookies.
			return /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT'
				? none
				: /** @type {SessionStatus} */ ({
						state: 'none',
						message: "The saved login couldn't be read, so it was removed. Log in again.",
					});
		}

		const result = await probeAddress(
			{ url: project.testAddress, testAddress: project.session.origin, storageStatePath: file },
			launch
		);

		if (!result.ok) return /** @type {SessionStatus} */ ({ state: 'unreachable', message: result.message });
		if (result.loginPage) return /** @type {SessionStatus} */ ({ state: 'expired', savedAt: project.session.savedAt });

		// Apps may refresh cookies on load; keep the newest ones, unless the session changed meanwhile.
		const updated = await store.refreshSession(projectId, result.state, project.session);

		if (!updated) return runCheck(projectId);

		return /** @type {SessionStatus} */ ({ state: 'logged-in', savedAt: updated.session?.savedAt });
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

		/**
		 * @param {string} projectId
		 * @returns {Promise<SessionStatus>}
		 */
		check(projectId) {
			const running = checks.get(projectId);

			if (running) return running;

			const check = runCheck(projectId)
				.catch((error) => /** @type {SessionStatus} */ ({ state: 'error', message: firstLine(error) }))
				.finally(() => checks.delete(projectId));

			checks.set(projectId, check);

			return check;
		},
	};
}
