import type { ScriptData } from './figma-script.ts';

/**
 * What the placing run's hook and main share: types and constants only, no imports that run. The hook loads this file,
 * so it must never reach Electron, `claude.ts` or `run.ts`.
 */

/**
 * The connector's tools placing screenshots calls: `create_session` opens the file, `use_figma` makes the frames and
 * `upload_assets` takes the pictures.
 */
export const figmaPlaceTools = ['create_session', 'use_figma', 'upload_assets'] as const;

/** What the hook reads from the run folder: written by main only, before the run starts. */
export interface HookPlan {
	fileKey: string;
	/** Full tool names allowed, by bare name. */
	tools: Record<(typeof figmaPlaceTools)[number], string[]>;
	batches: { name: string; code: string; data: ScriptData }[];
}

export const hookPlanFile = 'plan.json';

/** What the placement fails with. A hook's refusal reaches the stream as `PreToolUse:<tool> hook error: <this>`. */
export const deniedMessage = "Claude tried a Figma call the app didn't plan; nothing more was placed.";
