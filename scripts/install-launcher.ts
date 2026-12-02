// Adds "Flow Photographer" to ~/Applications: a small launcher that starts the app from this
// folder with `pnpm start`. It is built on this Mac, so macOS opens it without a signing warning.
// Run it again if this folder moves.
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run } from '../src/main/run.ts';

/** The path as an AppleScript string: backslashes and double quotes escaped, in that order. */
export function appleScriptString(value: string): string {
	return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}

/** True when the command is on the PATH. */
async function hasCommand(name: string): Promise<boolean> {
	const found = await run('/usr/bin/which', [name]);

	return found.ok;
}

function fail(message: string): never {
	console.error(message);
	process.exit(1);
}

async function install(): Promise<void> {
	const repo = path.resolve(import.meta.dirname, '..');
	const apps = path.join(os.homedir(), 'Applications');
	const launcher = path.join(apps, 'Flow Photographer.app');

	if (!(await hasCommand('osacompile'))) fail('osacompile not found: this script is for macOS.');
	if (!(await hasCommand('pnpm'))) fail('pnpm not found: run corepack enable first.');
	if (!existsSync(path.join(repo, 'node_modules'))) fail(`Run pnpm install in ${repo} first.`);

	await mkdir(apps, { recursive: true });
	await rm(launcher, { recursive: true, force: true });

	// A login shell, so the app finds the same node, pnpm and claude as Terminal does.
	// `quoted form of` keeps the path a single, literal shell word.
	const compiled = await run('osacompile', [
		'-o',
		launcher,
		'-e',
		`set repo to "${appleScriptString(repo)}"`,
		'-e',
		'do shell script "/bin/zsh -ilc " & quoted form of ("cd " & quoted form of repo & " && exec pnpm start") & " > /dev/null 2>&1 &"',
	]);

	if (!compiled.ok) fail(`osacompile failed: ${compiled.stderr}`);

	console.log(`Added ${launcher}`);
	console.log(`Open it from Applications, Spotlight or the Dock. It runs the app from ${repo}.`);
}

if (import.meta.main) await install();
