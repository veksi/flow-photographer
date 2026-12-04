import packageJson from '../../package.json' with { type: 'json' };
import type { SetupItem } from '../shared/types.ts';
import { isBrowserInstalled } from './browser.ts';
import { connectMessage } from './figma-tools.ts';
import type { FigmaTools } from './figma-tools.ts';
import { run } from './run.ts';

/** The oldest Node and pnpm the app runs with: the `engines` of package.json, without the `^`. */
export const minimum = {
	node: packageJson.engines.node.replace(/^\D+/, ''),
	pnpm: packageJson.engines.pnpm.replace(/^\D+/, ''),
};

/** First `x.y.z` in a text, or null. */
export const versionIn = (text: string) => /(\d+)\.(\d+)\.(\d+)/.exec(text)?.slice(1, 4).map(Number) ?? null;

/** True when `found` is at least `wanted`. */
export function atLeast(found: number[], wanted: string): boolean {
	const want = wanted.split('.').map(Number);

	for (let i = 0; i < 3; i++) {
		if ((found.at(i) ?? 0) !== (want.at(i) ?? 0)) return (found.at(i) ?? 0) > (want.at(i) ?? 0);
	}

	return true;
}

async function checkGit(): Promise<SetupItem> {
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
 */
async function checkVersioned(tool: 'node' | 'pnpm'): Promise<SetupItem> {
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
 */
async function checkClaude(): Promise<SetupItem> {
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
	let auth: { loggedIn?: boolean; authMethod?: string } = {};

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
 */
async function checkBrowser(): Promise<SetupItem> {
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
 */
export function checkSetup(): Promise<SetupItem[]> {
	return Promise.all([checkGit(), checkVersioned('node'), checkVersioned('pnpm'), checkClaude(), checkBrowser()]);
}

/**
 * The hint that Figma is connected to Claude. It is optional and never blocks anything. It reads the `init` line of a
 * zero-token `claude` run, which lists the claude.ai connectors, so what it shows is a fact: an old successful
 * comparison only stands in when the check itself can't run. It runs apart from `checkSetup` because starting the
 * connectors takes seconds.
 */
export async function figmaItem(figma: FigmaTools): Promise<SetupItem> {
	const name = 'Figma connected to Claude';
	const check = await figma.check();
	const item = { id: 'figma', name, optional: true } as const;

	switch (check.state) {
		case 'connected':
			return { ...item, ok: true, detail: check.server };
		case 'connecting':
			return { ...item, ok: false, detail: `${check.server} is still connecting`, fix: 'Check again in a moment.' };
		case 'not-connected':
			return { ...item, ok: false, detail: `${check.server} needs signing in`, fix: connectMessage };
		case 'missing':
			return { ...item, ok: false, detail: 'Not connected', fix: connectMessage };
		case 'unknown':
			return (await figma.workedAt())
				? { ...item, ok: true, detail: 'Worked in the last comparison' }
				: { ...item, ok: false, detail: "Couldn't check", fix: connectMessage };
	}
}
