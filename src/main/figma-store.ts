import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { parseScreenStoreKey, screenStoreKey } from '../shared/screen-key.ts';
import type { FigmaFrames, FigmaPlacements, PlacedFrame, ScreenRef } from '../shared/types.ts';
import { uuidPattern } from './projects.ts';
import { createQueue, readStored, writeAtomic } from './storage.ts';

/**
 * The Figma frame each screen and variant of a project was placed in.
 *
 * The record is `<userData>/figma/<project id>.json`. It stays on this Mac. The record is read back after a
 * restart, so everything in it is checked again: a node id is only ever `<number>:<number>`, and a hash is 64
 * hex digits or null.
 */

export type FigmaStore = ReturnType<typeof createFigmaStore>;

const nodeIdPattern = /^\d+:\d+$/;
const shaPattern = /^[0-9a-f]{64}$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isNodeId = (value: unknown): value is string => isText(value) && nodeIdPattern.test(value);

function checkedFrame(value: unknown): PlacedFrame | null {
	if (!isObject(value)) return null;

	const { fileKey, nodeId, sha256, at } = value;

	if (!isText(fileKey) || !isNodeId(nodeId) || !isText(at)) return null;
	if (sha256 !== null && !(isText(sha256) && shaPattern.test(sha256))) return null;

	return { fileKey, nodeId, sha256, at };
}

const emptyPlacements = (): FigmaPlacements => ({ version: 1, frames: {}, sections: {} });

/** The placements in a stored file, with every entry that is not one of ours left out; null when it is not one. */
function checkedPlacements(stored: unknown): FigmaPlacements | null {
	if (!isObject(stored) || stored['version'] !== 1 || !isObject(stored['frames']) || !isObject(stored['sections'])) {
		return null;
	}

	const frames: [string, Record<string, PlacedFrame>][] = [];
	const sections: [string, { fileKey: string; nodeId: string }][] = [];

	for (const [key, variants] of Object.entries(stored['frames'])) {
		if (!parseScreenStoreKey(key) || !isObject(variants)) continue;

		const good = Object.entries(variants).flatMap(([variant, value]): [string, PlacedFrame][] => {
			const frame = checkedFrame(value);

			return frame ? [[variant, frame]] : [];
		});

		if (good.length > 0) frames.push([key, Object.fromEntries(good)]);
	}
	for (const [flowId, value] of Object.entries(stored['sections'])) {
		if (isObject(value) && isText(value['fileKey']) && isNodeId(value['nodeId'])) {
			sections.push([flowId, { fileKey: value['fileKey'], nodeId: value['nodeId'] }]);
		}
	}

	return { version: 1, frames: Object.fromEntries(frames), sections: Object.fromEntries(sections) };
}

export function createFigmaStore({ dataDir }: { dataDir: string }) {
	const figmaDir = path.join(dataDir, 'figma');
	const exclusive = createQueue();

	function fileOf(projectId: string): string {
		if (!uuidPattern.test(projectId)) throw new Error('Not a project id.');

		return path.join(figmaDir, `${projectId}.json`);
	}

	const read = (projectId: string): Promise<FigmaPlacements> =>
		readStored(fileOf(projectId), checkedPlacements, emptyPlacements);

	async function write(projectId: string, placements: FigmaPlacements): Promise<void> {
		await mkdir(figmaDir, { recursive: true });
		await writeAtomic(fileOf(projectId), `${JSON.stringify(placements, null, '\t')}\n`);
	}

	return {
		get: (projectId: string) => exclusive(() => read(projectId)),

		/**
		 * Keeps the frames and sections a script made or found in `fileKey`. A frame saved here has no picture
		 * placed yet, even when it had one before.
		 */
		saveFrames: (
			projectId: string,
			fileKey: string,
			frames: { ref: ScreenRef; variant: string; nodeId: string }[],
			sections: { flowId: string; nodeId: string }[],
			at: string
		): Promise<void> =>
			exclusive(async () => {
				const placements = await read(projectId);
				const next: FigmaPlacements = {
					...placements,
					frames: { ...placements.frames },
					sections: { ...placements.sections },
				};

				for (const { ref, variant, nodeId } of frames) {
					const key = screenStoreKey(ref.flowId, ref.screenId);

					next.frames[key] = { ...next.frames[key], [variant]: { fileKey, nodeId, sha256: null, at } };
				}
				for (const { flowId, nodeId } of sections) next.sections[flowId] = { fileKey, nodeId };

				await write(projectId, next);
			}),

		/** Records the bytes posted into a frame. Nothing is written when no frame is stored for the screen and variant. */
		markPlaced: (projectId: string, ref: ScreenRef, variant: string, sha256: string, at: string): Promise<void> =>
			exclusive(async () => {
				const placements = await read(projectId);
				const key = screenStoreKey(ref.flowId, ref.screenId);
				const frame = Object.hasOwn(placements.frames, key) ? placements.frames[key] : undefined;
				const old = frame && Object.hasOwn(frame, variant) ? frame[variant] : undefined;

				if (!old) return;

				await write(projectId, {
					...placements,
					frames: { ...placements.frames, [key]: { ...frame, [variant]: { ...old, sha256, at } } },
				});
			}),

		/** The variants of each screen that have a frame in `fileKey`. */
		frames: (projectId: string, fileKey: string): Promise<FigmaFrames> =>
			exclusive(async () => {
				const placements = await read(projectId);
				const found: [string, string[]][] = [];

				for (const [key, variants] of Object.entries(placements.frames)) {
					const names = Object.entries(variants).flatMap(([variant, frame]) =>
						frame.fileKey === fileKey ? [variant] : []
					);

					if (names.length > 0) found.push([key, names]);
				}

				return Object.fromEntries(found);
			}),

		/** Deletes the record. */
		remove: (projectId: string): Promise<void> => exclusive(() => rm(fileOf(projectId), { force: true })),
	};
}
