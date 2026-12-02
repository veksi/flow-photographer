import { access, readFile, rm } from 'node:fs/promises';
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

/** `dist/build.json`, or null when it is missing, unparsable, or the window or the preload it stands for is gone. */
export async function readStamp(distDir: string): Promise<BuildStamp | null> {
	try {
		await Promise.all([
			access(path.join(distDir, 'renderer', 'index.html')),
			access(path.join(distDir, 'preload.cjs')),
		]);

		const stamp: unknown = JSON.parse(await readFile(path.join(distDir, 'build.json'), 'utf8'));

		if (typeof stamp !== 'object' || stamp === null || !('commit' in stamp)) return null;
		if (stamp.commit !== null && typeof stamp.commit !== 'string') return null;

		return { commit: stamp.commit };
	} catch {
		return null;
	}
}

/** Removes `dist/build.json`, so the next start builds again. Nothing else in `dist/` is touched. */
export async function forgetBuild(distDir: string): Promise<void> {
	await rm(path.join(distDir, 'build.json'), { force: true });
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
<p>${escapeHtml(message)}</p>${failed ? '\n<p>Quit the app and open it again to retry.</p>' : ''}
</body>
</html>
`;
}

// ANSI colour codes start with the escape character on purpose.
// oxlint-disable-next-line no-control-regex
const ansiCodes = /\u001b\[[0-9;]*[A-Za-z]/g;

/** What a build tool prints around its message: stack frames, a dumped object's braces, "Build failed with 1 error:". */
const noise = /^(at\s|[{}[\]();,]*$|Build failed with \d+ errors?:?$)/;

/** The lines of a build's output a designer could read: no colour codes, no blanks, no stack frames or lone braces. */
function readableLines(text: string): string[] {
	return text
		.replace(ansiCodes, '')
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line !== '' && !noise.test(line));
}

/**
 * The line that says what went wrong. A real Vite failure ends in a dumped error object, so the last line is useless:
 * prefer the first line after "error during build:", then the first line that looks like an error, then the last line.
 * The one exception is the window's security check, whose message is a heading followed by "- " lines: they stay with it.
 */
export function buildErrorLine(text: string): string | undefined {
	const lines = readableLines(text);
	const rules = lines.findIndex((line) => line.endsWith('security rules:'));

	if (rules !== -1) {
		const items = lines.slice(rules + 1).filter((line) => line.startsWith('- '));

		return [lines[rules], ...items].join(' ');
	}

	const marker = lines.findIndex((line) => line.includes('error during build:'));
	const afterMarker = marker === -1 ? undefined : lines[marker + 1];

	return afterMarker ?? lines.find((line) => /error/i.test(line)) ?? lines.at(-1);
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

	const message = buildErrorLine(result.stderr) ?? buildErrorLine(result.stdout) ?? failedMessage;

	options.show(buildingPage(message, true));

	return { ok: false, message };
}
