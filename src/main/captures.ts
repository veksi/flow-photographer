import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { screenStoreKey } from '../shared/screen-key.ts';
import { compareResults, explainStates, screenOutcomes } from '../shared/types.ts';
import type {
	CaptureCompare,
	CaptureEntry,
	CaptureInfo,
	CaptureRecord,
	ExplainState,
	ImageKind,
	MaskReport,
	RunSummary,
	ScreenAttempt,
	ScreenCaptures,
	ScreenRef,
	TriedStep,
} from '../shared/types.ts';
import { compareImages } from './compare-images.ts';
import { uuidPattern } from './projects.ts';
import { createQueue, readStored, writeAtomic } from './storage.ts';

/**
 * What a run left behind for each screen: where its screenshots are, what they were made from, the
 * one before (for change detection) and how the last attempt went.
 *
 * The screenshots themselves go to the project's screenshot folder, where the designer can see them.
 * The record is `<userData>/captures/<project id>.json`; the previous screenshot of each variant is
 * kept in `<userData>/captures/<project id>/previous/`, and the image of what changed in `.../diff/`.
 * The record is read back after a restart, so a path in it is only ever followed when it is a `.png`
 * inside the screenshot folder, or the one place the store itself writes a previous or diff image.
 */

export type CaptureStore = ReturnType<typeof createCaptureStore>;

const maxTried = 60;
const maxSlug = 48;
const plainSegment = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const variantPattern = /^[a-z0-9-]{1,40}$/;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/**
 * A folder name made from an id. Ids come from Claude's scan as raw text, so `../x` must stay inside
 * the screenshot folder. A plain id (lower-case letters, digits, single hyphens) is kept as it is;
 * any other becomes its slug plus a short hash of the id, so `a/b` and `a-b` stay apart.
 */
export function safeSegment(id: string): string {
	if (id.length <= maxSlug && plainSegment.test(id)) return id;

	const slug = id
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+/, '')
		.slice(0, maxSlug)
		.replace(/-+$/, '');

	return `${slug || 'x'}-${createHash('sha256').update(id).digest('hex').slice(0, 8)}`;
}

function checkVariant(variant: string): string {
	if (!variantPattern.test(variant)) throw new Error('Not a variant name.');

	return variant;
}

/** `<folder>/<flow>/<NN>-<screen>/<variant>.png`, where NN is the screen's place in its flow. */
export function captureFile(folder: string, flowId: string, place: number, screenId: string, variant: string): string {
	if (!Number.isInteger(place) || place < 0) throw new Error('Not a place in a flow.');

	return path.join(
		folder,
		safeSegment(flowId),
		`${String(place).padStart(2, '0')}-${safeSegment(screenId)}`,
		`${checkVariant(variant)}.png`
	);
}

/** The size of a PNG from its header. */
export function pngSize(png: Buffer): { width: number; height: number } {
	if (png.length < 24 || !png.subarray(0, 8).equals(pngSignature) || png.toString('latin1', 12, 16) !== 'IHDR') {
		throw new Error('Not a PNG.');
	}

	return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** Whether `file` is a `.png` strictly inside `folder`, by its path alone. */
function isPngInside(folder: string, file: string): boolean {
	const relative = path.relative(path.resolve(folder), path.resolve(file));

	return (
		path.extname(file) === '.png' &&
		relative !== '' &&
		relative !== '..' &&
		!relative.startsWith(`..${path.sep}`) &&
		!path.isAbsolute(relative)
	);
}

/** The bytes of a `.png` inside `folder`, also when a link leads out of it; null when there are none. */
async function readInside(folder: string, file: string): Promise<Buffer | null> {
	if (!isPngInside(folder, file)) return null;
	try {
		if (!isPngInside(await realpath(folder), await realpath(file))) return null;

		return await readFile(file);
	} catch {
		return null;
	}
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isTextOrNull = (value: unknown): value is string | null => value === null || isText(value);

/** The fields of a stored capture, or null when it is not one. */
function checkedInfo(value: unknown): CaptureInfo | null {
	if (
		!isObject(value) ||
		!isText(value['file']) ||
		!isText(value['takenAt']) ||
		!isTextOrNull(value['commit']) ||
		!isText(value['sha256']) ||
		!isCount(value['width']) ||
		!isCount(value['height']) ||
		!isObject(value['masked'])
	) {
		return null;
	}

	return {
		file: value['file'],
		takenAt: value['takenAt'],
		commit: value['commit'],
		sha256: value['sha256'],
		width: value['width'],
		height: value['height'],
		masked: value['masked'] as unknown as MaskReport,
	};
}

/** A stored comparison; null when it is not one, as for a capture saved before comparisons. */
function checkedCompare(value: unknown): CaptureCompare | null {
	if (
		!isObject(value) ||
		!compareResults.includes(value['result'] as never) ||
		!(value['changedShare'] === null || isCount(value['changedShare'])) ||
		typeof value['sizeChanged'] !== 'boolean' ||
		!isTextOrNull(value['explanation'])
	) {
		return null;
	}

	return {
		result: value['result'] as CaptureCompare['result'],
		changedShare: value['changedShare'],
		sizeChanged: value['sizeChanged'],
		explanation: value['explanation'],
	};
}

function checkedEntry(value: unknown): CaptureEntry | null {
	const info = checkedInfo(value);
	const stored = isObject(value) ? value : {};

	return (
		info && {
			...info,
			previous: checkedInfo(stored['previous']),
			compare: checkedCompare(stored['compare']),
			diff: isText(stored['diff']) ? stored['diff'] : null,
		}
	);
}

function checkedAttempt(value: unknown): ScreenAttempt | null {
	if (
		!isObject(value) ||
		!isText(value['at']) ||
		!screenOutcomes.includes(value['outcome'] as never) ||
		!isTextOrNull(value['reason']) ||
		!Array.isArray(value['tried']) ||
		typeof value['blockedWrites'] !== 'boolean'
	) {
		return null;
	}

	const tried = value['tried'].filter(
		(step): step is TriedStep =>
			isObject(step) && isText(step['tool']) && isText(step['detail']) && isTextOrNull(step['refused'])
	);

	return { ...(value as unknown as ScreenAttempt), tried };
}

function checkedRun(value: unknown): RunSummary | null {
	if (!isObject(value) || !isText(value['finishedAt'])) return null;
	if (![value['blocked'], value['unmatched'], value['invalid']].every(Array.isArray)) return null;

	// A run saved before missed images or changes were counted has none, and explained nothing.
	const missed = value['missedImages'];

	return {
		...(value as unknown as RunSummary),
		missedImages: Array.isArray(missed) ? missed.filter(isText) : [],
		changed: isCount(value['changed']) ? value['changed'] : 0,
		newScreens: isCount(value['newScreens']) ? value['newScreens'] : 0,
		explain: explainStates.includes(value['explain'] as never) ? (value['explain'] as ExplainState) : 'off',
	};
}

const emptyRecord = (): CaptureRecord => ({ version: 1, screens: {}, lastRun: null });

/** The record in a stored file, with every entry that is not one of ours left out; null when it is not a record. */
function checkedRecord(stored: unknown): CaptureRecord | null {
	if (!isObject(stored) || stored['version'] !== 1 || !isObject(stored['screens'])) return null;

	const screens = Object.entries(stored['screens']).flatMap(([key, value]): [string, ScreenCaptures][] => {
		if (!isObject(value) || !isObject(value['captures'])) return [];

		const captures = Object.entries(value['captures']).flatMap(([variant, entry]): [string, CaptureEntry][] => {
			const checked = variantPattern.test(variant) ? checkedEntry(entry) : null;

			return checked ? [[variant, checked]] : [];
		});

		return [[key, { captures: Object.fromEntries(captures), last: checkedAttempt(value['last']) }]];
	});

	return { version: 1, screens: Object.fromEntries(screens), lastRun: checkedRun(stored['lastRun']) };
}

export function createCaptureStore({ dataDir }: { dataDir: string }) {
	const capturesDir = path.join(dataDir, 'captures');
	const exclusive = createQueue();

	function fileOf(projectId: string): string {
		if (!uuidPattern.test(projectId)) throw new Error('Not a project id.');

		return path.join(capturesDir, `${projectId}.json`);
	}

	function previousFile(projectId: string, ref: ScreenRef, variant: string): string {
		return path.join(
			capturesDir,
			projectId,
			'previous',
			safeSegment(ref.flowId),
			safeSegment(ref.screenId),
			`${checkVariant(variant)}.png`
		);
	}

	function diffFile(projectId: string, ref: ScreenRef, variant: string): string {
		return path.join(
			capturesDir,
			projectId,
			'diff',
			safeSegment(ref.flowId),
			safeSegment(ref.screenId),
			`${checkVariant(variant)}.png`
		);
	}

	const read = (projectId: string): Promise<CaptureRecord> => readStored(fileOf(projectId), checkedRecord, emptyRecord);

	async function write(projectId: string, record: CaptureRecord): Promise<void> {
		await mkdir(capturesDir, { recursive: true });
		await writeAtomic(fileOf(projectId), `${JSON.stringify(record, null, '\t')}\n`);
	}

	/** Changes one screen's captures and last attempt. */
	function changeScreen(projectId: string, ref: ScreenRef, change: (old: ScreenCaptures) => ScreenCaptures) {
		return exclusive(async () => {
			const record = await read(projectId);
			const key = screenStoreKey(ref.flowId, ref.screenId);
			const next = change(record.screens[key] ?? { captures: {}, last: null });

			await write(projectId, { ...record, screens: { ...record.screens, [key]: next } });
		});
	}

	return {
		get: (projectId: string) => exclusive(() => read(projectId)),

		/**
		 * Writes the screenshot of a variant to `meta.file`, inside `meta.folder` (the project's screenshot
		 * folder). The file it replaces is copied to the previous slot first, and removed when the new one is
		 * at another path (the screen moved). An old file outside the folder is neither copied nor removed.
		 */
		saveImage: async (
			projectId: string,
			ref: ScreenRef,
			variant: string,
			png: Buffer,
			meta: { file: string; folder: string; takenAt: string; commit: string | null; masked: MaskReport }
		): Promise<CaptureEntry> => {
			checkVariant(variant);
			if (path.extname(meta.file) !== '.png') throw new Error('A screenshot is a .png file.');
			if (!isPngInside(meta.folder, meta.file)) throw new Error('The file is outside the screenshot folder.');

			const size = pngSize(png);
			return exclusive(async () => {
				const record = await read(projectId);
				const key = screenStoreKey(ref.flowId, ref.screenId);
				const screen = record.screens[key] ?? { captures: {}, last: null };
				const old = Object.hasOwn(screen.captures, variant) ? screen.captures[variant] : undefined;
				const diffTarget = diffFile(projectId, ref, variant);
				const sha256 = createHash('sha256').update(png).digest('hex');
				let previous = old?.previous ?? null;
				let compare: CaptureCompare = { result: 'new', changedShare: null, sizeChanged: false, explanation: null };
				let diff: Buffer | null = null;
				const oldBytes = old ? await readInside(meta.folder, old.file) : null;

				if (old) {
					// A previous image that can't be read is never Same.
					compare = { result: 'changed', changedShare: null, sizeChanged: false, explanation: null };
					if (oldBytes && createHash('sha256').update(oldBytes).digest('hex') === sha256) {
						compare = { result: 'same', changedShare: 0, sizeChanged: false, explanation: null };
					} else if (oldBytes) {
						const found = compareImages(oldBytes, png);

						compare = {
							result: found.result,
							changedShare: found.changedShare,
							sizeChanged: found.sizeChanged,
							explanation: null,
						};
						diff = found.diff;
					}
				}

				// The new file goes first: when it can't be written, the previous slot and the record stay as they were.
				await mkdir(path.dirname(meta.file), { recursive: true });
				await writeAtomic(meta.file, png);

				// The previous slot is a courtesy copy: when it can't be written, `previous` stays as it was.
				if (old && oldBytes) {
					const target = previousFile(projectId, ref, variant);
					const { previous: _older, compare: _compare, diff: _diff, ...info } = old;

					try {
						await mkdir(path.dirname(target), { recursive: true });
						await writeAtomic(target, oldBytes);
						previous = info;
					} catch {
						// Keep the earlier previous: its slot file was not replaced.
					}
				}

				// The diff image is a courtesy too: when it can't be written or the old one can't be removed, the
				// record says there is none, and the new screenshot is still recorded.
				try {
					if (diff) {
						await mkdir(path.dirname(diffTarget), { recursive: true });
						await writeAtomic(diffTarget, diff);
					} else {
						await rm(diffTarget, { force: true });
					}
				} catch {
					diff = null;
				}

				const saved: CaptureEntry = {
					file: meta.file,
					takenAt: meta.takenAt,
					commit: meta.commit,
					sha256,
					...size,
					masked: meta.masked,
					previous,
					compare,
					diff: diff ? diffTarget : null,
				};
				await write(projectId, {
					...record,
					screens: { ...record.screens, [key]: { ...screen, captures: { ...screen.captures, [variant]: saved } } },
				});

				// Only once the record points at the new file is the old one (at another path) removed.
				if (old && path.resolve(old.file) !== path.resolve(meta.file) && isPngInside(meta.folder, old.file)) {
					await rm(old.file, { force: true });
				}

				return saved;
			});
		},

		/** Sets the screen's last attempt; only the last 60 steps are kept. */
		recordAttempt: (projectId: string, ref: ScreenRef, attempt: ScreenAttempt): Promise<void> =>
			changeScreen(projectId, ref, (old) => ({ ...old, last: { ...attempt, tried: attempt.tried.slice(-maxTried) } })),

		setLastRun: (projectId: string, summary: RunSummary): Promise<void> =>
			exclusive(async () => write(projectId, { ...(await read(projectId)), lastRun: summary })),

		/**
		 * Puts a line of explanation on each named capture that is Changed; a capture saved again starts without
		 * one. A line for a capture that is not there or not Changed is dropped.
		 */
		setExplanations: (
			projectId: string,
			lines: { ref: ScreenRef; variant: string; explanation: string }[]
		): Promise<void> =>
			exclusive(async () => {
				const record = await read(projectId);
				const screens = { ...record.screens };

				for (const { ref, variant, explanation } of lines) {
					const key = screenStoreKey(ref.flowId, ref.screenId);
					const screen = screens[key];
					const entry = screen && Object.hasOwn(screen.captures, variant) ? screen.captures[variant] : undefined;

					if (screen && entry?.compare?.result === 'changed') {
						screens[key] = {
							...screen,
							captures: { ...screen.captures, [variant]: { ...entry, compare: { ...entry.compare, explanation } } },
						};
					}
				}

				await write(projectId, { ...record, screens });
			}),

		/**
		 * A screenshot's bytes, or null. The current one is read only when the record names a `.png` inside
		 * `folder`, the project's screenshot folder, so an edited record can't show any other file. The diff
		 * is read only from where this store writes it, never from the path in the record.
		 */
		image: (projectId: string, ref: ScreenRef, variant: string, which: ImageKind, folder: string) =>
			exclusive(async (): Promise<Buffer | null> => {
				checkVariant(variant);

				const record = await read(projectId);
				const screen = record.screens[screenStoreKey(ref.flowId, ref.screenId)];
				const entry = screen && Object.hasOwn(screen.captures, variant) ? screen.captures[variant] : undefined;

				if (!entry) return null;
				if (which === 'current') return readInside(folder, entry.file);

				if (which === 'diff') {
					const file = diffFile(projectId, ref, variant);

					return entry.diff !== null && path.resolve(entry.diff) === file ? readFile(file).catch(() => null) : null;
				}

				return entry.previous ? readFile(previousFile(projectId, ref, variant)).catch(() => null) : null;
			}),

		/** Deletes the record and the previous and diff images. The screenshots stay in the screenshot folder. */
		remove: (projectId: string): Promise<void> =>
			exclusive(async () => {
				await rm(fileOf(projectId), { force: true });
				await rm(path.join(capturesDir, projectId), { recursive: true, force: true });
			}),
	};
}
