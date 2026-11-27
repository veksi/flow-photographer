import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { RunResult } from './run.ts';

export interface BuildStamp {
	commit: string | null;
}

export type EnsureBuiltResult = { ok: true } | { ok: false; message: string };

interface EnsureBuiltOptions {
	appRoot: string;
	/** The current git commit, or null when git can't say. */
	head: () => Promise<string | null>;
	build: () => Promise<RunResult>;
	/** Shows a page (a full HTML document) to the designer while the build runs, and again if it fails. */
	show: (html: string) => void;
}

const failedMessage = "The app couldn't be built.";

/** A build is needed when there is none, or it is from another commit. Without git, any existing build is used. */
export function needsBuild(stamp: BuildStamp | null, head: string | null): boolean {
	if (stamp === null) return true;
	if (head === null) return false;

	return stamp.commit !== head;
}

/** `dist/build.json`, or null when it is missing or unparsable. */
export async function readStamp(distDir: string): Promise<BuildStamp | null> {
	try {
		const stamp: unknown = JSON.parse(await readFile(path.join(distDir, 'build.json'), 'utf8'));

		if (typeof stamp !== 'object' || stamp === null || !('commit' in stamp)) return null;
		if (stamp.commit !== null && typeof stamp.commit !== 'string') return null;

		return { commit: stamp.commit };
	} catch {
		return null;
	}
}

function escapeHtml(text: string): string {
	return text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

/** The small window shown while the app builds, or the reason it could not. The message is escaped. */
export function buildingPage(message: string, failed: boolean): string {
	const heading = failed ? "The app couldn't be built" : 'Updating the app…';

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'" />
<title>Flow Photographer</title>
<style>
body { margin: 0; height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 0 24px; box-sizing: border-box; font: 14px -apple-system, system-ui, sans-serif; color: #1d1d1f; background: #fff; text-align: center; }
h1 { margin: 0; font-size: 16px; font-weight: 600; }
p { margin: 0; color: #6e6e73; overflow-wrap: anywhere; }
@media (prefers-color-scheme: dark) { body { color: #f5f5f7; background: #1d1d1f; } p { color: #a1a1a6; } }
</style>
</head>
<body>
<h1>${heading}</h1>
<p>${escapeHtml(message)}</p>
</body>
</html>
`;
}

function lastLine(text: string): string | undefined {
	return text
		.split('\n')
		.map((line) => line.trim())
		.findLast((line) => line !== '');
}

/**
 * Builds the window when `dist/` is missing or from another commit. Never deletes `dist/`: a failed
 * build leaves whatever was there, and the caller decides not to load it.
 */
export async function ensureBuilt(options: EnsureBuiltOptions): Promise<EnsureBuiltResult> {
	const stamp = await readStamp(path.join(options.appRoot, 'dist'));

	if (!needsBuild(stamp, await options.head())) return { ok: true };

	options.show(buildingPage('This takes a few seconds.', false));

	const result = await options.build();

	if (result.ok) return { ok: true };

	const message = lastLine(result.stderr) ?? lastLine(result.stdout) ?? failedMessage;

	options.show(buildingPage(message, true));

	return { ok: false, message };
}
