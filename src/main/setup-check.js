import { isBrowserInstalled } from './browser.js';
import { run } from './run.js';

/**
 * @typedef {object} SetupItem
 * @property {string} id
 * @property {string} name What is checked, as the designer reads it.
 * @property {boolean} ok
 * @property {string} detail What was found, e.g. a version.
 * @property {string} [fix] What to do when it is not ok.
 * @property {'install-browser'} [action] A button the window offers to fix it.
 */

const minimum = { node: '24.5.0', pnpm: '11.9.0' };

/** First `x.y.z` in a text, or null. */
const versionIn = (/** @type {string} */ text) => /(\d+)\.(\d+)\.(\d+)/.exec(text)?.slice(1, 4).map(Number) ?? null;

/** True when `found` is at least `wanted`. */
function atLeast(/** @type {number[]} */ found, /** @type {string} */ wanted) {
	const want = wanted.split('.').map(Number);

	for (let i = 0; i < 3; i++) {
		if ((found.at(i) ?? 0) !== (want.at(i) ?? 0)) return (found.at(i) ?? 0) > (want.at(i) ?? 0);
	}

	return true;
}

/** @returns {Promise<SetupItem>} */
async function checkGit() {
	const result = await run('git', ['--version']);

	return result.ok
		? { id: 'git', name: 'git', ok: true, detail: result.stdout.replace(/^git version /, '') }
		: {
				id: 'git',
				name: 'git',
				ok: false,
				detail: 'Not found',
				fix: 'Install the Xcode command line tools: run xcode-select --install in Terminal.',
			};
}

/**
 * Node and pnpm are checked as installed on the Mac, not the Node built into Electron: the app
 * runs pnpm, Playwright and Claude Code with them.
 *
 * @param {'node' | 'pnpm'} tool
 * @returns {Promise<SetupItem>}
 */
async function checkVersioned(tool) {
	const result = await run(tool, ['--version']);
	const version = result.ok ? versionIn(result.stdout) : null;
	const name = tool === 'node' ? 'Node' : 'pnpm';
	const fix =
		tool === 'node'
			? `Install Node ${minimum.node} or newer, e.g. with nvm: nvm install (in this app's folder).`
			: 'Turn on pnpm with corepack: run corepack enable in Terminal.';

	if (!version) return { id: tool, name, ok: false, detail: 'Not found', fix };
	if (!atLeast(version, minimum[tool])) {
		return { id: tool, name, ok: false, detail: `${version.join('.')}, needs ${minimum[tool]} or newer`, fix };
	}

	return { id: tool, name, ok: true, detail: version.join('.') };
}

/**
 * Claude Code must be installed and signed in with the designer's own claude.ai account, which
 * also brings their Figma connector. `claude auth status` answers without using any tokens.
 *
 * @returns {Promise<SetupItem>}
 */
async function checkClaude() {
	const name = 'Claude Code';
	const installed = await run('claude', ['--version']);

	if (!installed.ok) {
		return {
			id: 'claude',
			name,
			ok: false,
			detail: 'Not found',
			fix: 'Install Claude Code, then run claude in Terminal once and sign in with your claude.ai account.',
		};
	}

	const version = versionIn(installed.stdout)?.join('.') ?? installed.stdout;
	const status = await run('claude', ['auth', 'status'], { timeoutMs: 15_000 });
	/** @type {{ loggedIn?: boolean, authMethod?: string }} */
	let auth = {};

	try {
		auth = JSON.parse(status.stdout);
	} catch {
		// Older versions print text; treated as not signed in below.
	}

	if (!auth.loggedIn) {
		return {
			id: 'claude',
			name,
			ok: false,
			detail: `${version}, not signed in`,
			fix: 'Run claude in Terminal and sign in with your claude.ai account.',
		};
	}

	return { id: 'claude', name, ok: true, detail: `${version}, signed in` };
}

/**
 * Playwright's Chromium, for the login window and session checks.
 *
 * @returns {Promise<SetupItem>}
 */
async function checkBrowser() {
	const name = 'Browser for logging in';

	return (await isBrowserInstalled())
		? { id: 'browser', name, ok: true, detail: 'Installed' }
		: {
				id: 'browser',
				name,
				ok: false,
				detail: 'Not installed',
				fix: 'Press Install to download Chromium for Playwright (about 150 MB).',
				action: 'install-browser',
			};
}

/**
 * Everything the app needs on this Mac, checked in parallel.
 *
 * @returns {Promise<SetupItem[]>}
 */
export function checkSetup() {
	return Promise.all([checkGit(), checkVersioned('node'), checkVersioned('pnpm'), checkClaude(), checkBrowser()]);
}
