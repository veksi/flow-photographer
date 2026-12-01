import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { parseScreenStoreKey, screenStoreKey } from '../shared/screen-key.ts';
import { differenceKinds } from '../shared/types.ts';
import type {
	DesignDifference,
	DesignFile,
	DesignLink,
	DesignReview,
	ScreenRef,
	StoredDesignReview,
} from '../shared/types.ts';
import { parseDesignLink } from './design-link.ts';
import { uuidPattern } from './projects.ts';
import { createQueue, readStored, writeAtomic } from './storage.ts';

/**
 * A project's Figma links and the last comparison of each screen with its frame.
 *
 * The record is `<userData>/design/<project id>.json`. The links are what sharing carries; the reviews stay on
 * this Mac. The picture Claude compared is `<userData>/design/<project id>/<sha256>.png`, named by the hash in its
 * review, and deleted when no review of the project names it. The record is read back after a restart, so
 * everything in it is checked again: a link is re-read from its address, and an image path is only ever made
 * from a hash.
 */

export type DesignStore = ReturnType<typeof createDesignStore>;

const shaPattern = /^[0-9a-f]{64}$/;
const variantPattern = /^[a-z0-9-]{1,40}$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function checkedDifference(value: unknown): DesignDifference | null {
	if (!isObject(value) || !isText(value['note']) || !differenceKinds.includes(value['kind'] as never)) return null;

	const area = value['area'];

	if (!isObject(area) || ![area['x'], area['y'], area['width'], area['height']].every(isCount)) return null;

	return {
		area: {
			x: area['x'] as number,
			y: area['y'] as number,
			width: area['width'] as number,
			height: area['height'] as number,
		},
		kind: value['kind'] as DesignDifference['kind'],
		note: value['note'],
	};
}

function checkedResult(value: unknown): DesignReview | null {
	if (!isObject(value) || !isText(value['summary']) || !Array.isArray(value['differences'])) return null;

	const frame = value['frame'];
	const frameOk = isObject(frame) && isCount(frame['width']) && isCount(frame['height']);

	if (frame !== null && !(frameOk && (frame['width'] as number) > 0 && (frame['height'] as number) > 0)) return null;

	return {
		summary: value['summary'],
		differences: value['differences'].flatMap((difference) => checkedDifference(difference) ?? []),
		frame: frameOk ? { width: frame['width'] as number, height: frame['height'] as number } : null,
	};
}

function checkedReview(value: unknown): StoredDesignReview | null {
	if (
		!isObject(value) ||
		!isText(value['sha256']) ||
		!shaPattern.test(value['sha256']) ||
		!isText(value['variant']) ||
		!variantPattern.test(value['variant']) ||
		!isText(value['fileKey']) ||
		!isText(value['nodeId']) ||
		!isText(value['at'])
	) {
		return null;
	}

	const result = checkedResult(value['result']);

	return (
		result && {
			result,
			sha256: value['sha256'],
			variant: value['variant'],
			fileKey: value['fileKey'],
			nodeId: value['nodeId'],
			at: value['at'],
		}
	);
}

const emptyDesignFile = (): DesignFile => ({ version: 1, links: {}, reviews: {} });

/** The file in a stored one, with every entry that is not one of ours left out; null when it is not a design file. */
function checkedDesignFile(stored: unknown): DesignFile | null {
	if (!isObject(stored) || stored['version'] !== 1 || !isObject(stored['links']) || !isObject(stored['reviews'])) {
		return null;
	}

	const links: Record<string, DesignLink> = {};
	const reviews: Record<string, StoredDesignReview> = {};

	// The link is what its address says, never the fields stored beside it.
	for (const [key, value] of Object.entries(stored['links'])) {
		const parsed =
			parseScreenStoreKey(key) && isObject(value) && isText(value['url']) ? parseDesignLink(value['url']) : null;

		if (parsed?.ok) links[key] = parsed.link;
	}
	for (const [key, value] of Object.entries(stored['reviews'])) {
		const review = parseScreenStoreKey(key) ? checkedReview(value) : null;

		if (review) reviews[key] = review;
	}

	return { version: 1, links, reviews };
}

export function createDesignStore({ dataDir }: { dataDir: string }) {
	const designDir = path.join(dataDir, 'design');
	const exclusive = createQueue();

	function fileOf(projectId: string): string {
		if (!uuidPattern.test(projectId)) throw new Error('Not a project id.');

		return path.join(designDir, `${projectId}.json`);
	}

	const imageOf = (projectId: string, sha256: string) => path.join(designDir, projectId, `${sha256}.png`);

	const read = (projectId: string): Promise<DesignFile> =>
		readStored(fileOf(projectId), checkedDesignFile, emptyDesignFile);

	async function write(projectId: string, file: DesignFile): Promise<void> {
		await mkdir(designDir, { recursive: true });
		await writeAtomic(fileOf(projectId), `${JSON.stringify(file, null, '\t')}\n`);
	}

	/** Deletes the image of a review that was in `old` and is not in `file` any more, unless another review names it. */
	async function dropUnused(projectId: string, file: DesignFile, old: StoredDesignReview | undefined): Promise<void> {
		if (old && !Object.values(file.reviews).some((review) => review.sha256 === old.sha256)) {
			await rm(imageOf(projectId, old.sha256), { force: true });
		}
	}

	return {
		get: (projectId: string) => exclusive(() => read(projectId)),

		/** Links the screen to a frame. Its review stays, so that it can show as out of date. */
		link: (projectId: string, ref: ScreenRef, link: DesignLink): Promise<DesignFile> =>
			exclusive(async () => {
				const file = await read(projectId);
				const next = { ...file, links: { ...file.links, [screenStoreKey(ref.flowId, ref.screenId)]: link } };

				await write(projectId, next);

				return next;
			}),

		/** Removes the screen's link, its review and the review's image. */
		unlink: (projectId: string, ref: ScreenRef): Promise<DesignFile> =>
			exclusive(async () => {
				const file = await read(projectId);
				const key = screenStoreKey(ref.flowId, ref.screenId);
				const { [key]: _link, ...links } = file.links;
				const { [key]: old, ...reviews } = file.reviews;
				const next = { ...file, links, reviews };

				await write(projectId, next);
				await dropUnused(projectId, next, old);

				return next;
			}),

		/**
		 * Keeps a review and the picture Claude compared. False, with nothing written, when the screen has no link
		 * now (it was unlinked, or the project deleted, while Claude was working). The picture of the review it
		 * replaces is deleted.
		 */
		saveReview: (projectId: string, ref: ScreenRef, review: StoredDesignReview, png: Buffer): Promise<boolean> =>
			exclusive(async () => {
				if (!shaPattern.test(review.sha256)) throw new Error('Not a sha256.');

				const file = await read(projectId);
				const key = screenStoreKey(ref.flowId, ref.screenId);

				if (!Object.hasOwn(file.links, key)) return false;

				const old = Object.hasOwn(file.reviews, key) ? file.reviews[key] : undefined;
				const next = { ...file, reviews: { ...file.reviews, [key]: review } };

				await mkdir(path.join(designDir, projectId), { recursive: true });
				await writeAtomic(imageOf(projectId, review.sha256), png);
				await write(projectId, next);
				await dropUnused(projectId, next, old);

				return true;
			}),

		/** The picture of a review, by its hash; null for anything that is not a hash, and when there is none. */
		reviewImage: (projectId: string, sha256: string): Promise<Buffer | null> =>
			exclusive(async () => {
				fileOf(projectId);

				return shaPattern.test(sha256) ? readFile(imageOf(projectId, sha256)).catch(() => null) : null;
			}),

		/**
		 * Writes all links from a share: every key a screen key and every address a Figma frame link. The
		 * reviews stay: a review of a link that changed shows as out of date.
		 */
		replaceLinks: (projectId: string, links: Record<string, DesignLink>): Promise<DesignFile> =>
			exclusive(async () => {
				const parsed = Object.entries(links).map(([key, link]): [string, DesignLink] | null => {
					const result = parseScreenStoreKey(key) ? parseDesignLink(link.url) : null;

					return result?.ok ? [key, result.link] : null;
				});

				if (parsed.includes(null)) throw new Error('Not a list of design links.');

				const file = await read(projectId);
				const next: DesignFile = {
					...file,
					links: Object.fromEntries(parsed as [string, DesignLink][]),
				};

				await write(projectId, next);

				return next;
			}),

		/** Deletes the record and the pictures. */
		remove: (projectId: string): Promise<void> =>
			exclusive(async () => {
				await rm(fileOf(projectId), { force: true });
				await rm(path.join(designDir, projectId), { recursive: true, force: true });
			}),
	};
}
