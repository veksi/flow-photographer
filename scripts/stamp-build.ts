// Writes dist/build.json after both Vite builds: the commit the build was made from, or null when git can't say.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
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

mkdirSync(path.join(root, 'dist'), { recursive: true });
writeFileSync(path.join(root, 'dist', 'build.json'), `${JSON.stringify({ commit: currentCommit() })}\n`);
