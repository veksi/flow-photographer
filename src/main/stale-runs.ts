import { rm } from 'node:fs/promises';
import path from 'node:path';

/**
 * A run folder (`<dataDir>/runs/<id>/`) holds a headless Claude run's plan and files for as long as the run lasts, and
 * the run removes it when it ends. A quit or a crash in the middle leaves it behind. Only one copy of the app runs at a
 * time, so at start nothing is live and the whole folder goes. Never throws: a folder that stays is not a reason to
 * stop the app from starting.
 */
export async function removeStaleRuns(dataDir: string): Promise<void> {
	await rm(path.join(dataDir, 'runs'), { recursive: true, force: true }).catch(() => undefined);
}
