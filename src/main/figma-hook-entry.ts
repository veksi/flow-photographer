import { deniedMessage } from './figma-hook-plan.ts';

/**
 * What `claude` runs for every Figma call of a placing run: `ELECTRON_RUN_AS_NODE=1 <the app's runtime> figma-hook-entry.ts <runDir>`. Claude Code lets a call
 * go on when a hook fails in any way but exit code 2 (a crash, a module that won't load, a closed pipe), so this entry
 * is the one place that turns every failure into exit 2, which blocks the call, with `deniedMessage` on stderr. The
 * hook itself loads only after the handlers are set. The only import that runs before them is `figma-hook-plan.ts`,
 * a leaf with no imports of its own, for the message.
 *
 * A second argument names the module to run instead of `./figma-hook.ts`: only the tests pass one.
 */

function block(): void {
	try {
		process.stderr.write(deniedMessage + '\n', () => process.exit(2));
	} catch {
		process.exit(2);
	}
}

process.on('uncaughtException', block);
process.on('unhandledRejection', block);

try {
	const hook = await import(process.argv[3] ?? './figma-hook.ts');

	await hook.main(process.argv[2] ?? '');
} catch {
	block();
}
