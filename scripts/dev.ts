// `pnpm dev`: builds the preload, starts the Vite dev server for the window, and opens Electron on it.
// The server stops when Electron exits. Uncommitted edits to the window show up live.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { build, createServer } from 'vite';

const root = path.join(import.meta.dirname, '..');

// Vite's configs name their folders relative to the project root.
process.chdir(root);

// The preload is not served by Vite: Electron loads the built file, so build it once (restart `pnpm dev` after editing it).
await build({ configFile: 'vite.preload.config.ts', logLevel: 'warn' });

const server = await createServer({ server: { host: 'localhost' } });

await server.listen();

const url = server.resolvedUrls?.local[0];

if (!url) {
	await server.close();
	throw new Error('The dev server has no local address.');
}
server.printUrls();

const electron = spawn(path.join(root, 'node_modules', '.bin', 'electron'), ['.'], {
	cwd: root,
	stdio: 'inherit',
	env: { ...process.env, FLOW_DEV_URL: url },
});

// Ctrl+C reaches both processes; make sure Electron gets it even when only this one is signalled.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => electron.kill(signal));

electron.on('error', async (error) => {
	await server.close();
	console.error(`Electron could not start: ${error.message}`);
	process.exit(1);
});
electron.on('exit', async (code, signal) => {
	await server.close();
	process.exit(code ?? (signal ? 1 : 0));
});
