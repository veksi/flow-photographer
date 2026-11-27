import { run } from './run.ts';

const marker = '__FLOW_PHOTOGRAPHER_PATH__';

/**
 * An app started from Finder or the Dock gets a minimal PATH (`/usr/bin:/bin:...`), so tools
 * installed with nvm, Homebrew or the Claude Code installer are not found. This reads the PATH a
 * login shell would have and uses it for every command the app runs. Keeps the current PATH if
 * the shell can't be read.
 */
export async function loadShellPath() {
	const shell = process.env.SHELL || '/bin/zsh';
	// Interactive login shells may print banners; the markers find the PATH among them.
	const result = await run(shell, ['-ilc', `printf '${marker}%s${marker}' "$PATH"`], { timeoutMs: 10_000 });
	const match = new RegExp(`${marker}(.*)${marker}`).exec(result.stdout);

	if (match?.[1]) process.env.PATH = match[1];
}
