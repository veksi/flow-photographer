// Writes dist/build.json after both Vite builds: the commit the build was made from, or null when git can't say.
// With --clear it removes dist/build.json instead; the build runs that first, so a build that stops half way
// leaves no stamp and the next start builds again.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');

function currentCommit(): string | null {
	try {
		const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
		return commit === '' ? null : commit;
	} catch {
		return null;
	}
}

const stampFile = path.join(root, 'dist', 'build.json');

if (process.argv.includes('--clear')) {
	rmSync(stampFile, { force: true });
} else {
	mkdirSync(path.join(root, 'dist'), { recursive: true });
	writeFileSync(stampFile, `${JSON.stringify({ commit: currentCommit() })}\n`);
}
