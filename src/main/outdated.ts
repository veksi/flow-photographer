import { currentCaptures } from '../shared/changes.ts';
import { screenStoreKey } from '../shared/screen-key.ts';
import type {
	CaptureEntry,
	CaptureRecord,
	Flow,
	FlowList,
	OutdatedReport,
	ScreenOutdated,
	Variants,
} from '../shared/types.ts';
import { comparedCommit, fetchFailedNotice, git } from './git.ts';
import type { ComparedCommit, Git } from './git.ts';

/**
 * Which screenshots no longer match the code: a screen is outdated when files behind its flow changed
 * between the commit its screenshot was taken at and the commit the test environment runs.
 *
 * Capture commits and listed paths are read from files on disk, so they are untrusted text. A commit
 * reaches git only once it is plain hex, which can never be read as an option. Listed paths never
 * reach git at all: they are only compared with the names `git diff` prints.
 */

/** Short or full, SHA-1 or SHA-256. */
const commitPattern = /^[0-9a-f]{7,64}$/;
/** What git prints for a resolved commit: a full SHA-1 or SHA-256. */
const fullCommitPattern = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

const reasons = {
	noCommit: 'This screenshot has no commit to compare.',
	gone: 'The commit of this screenshot is no longer in the app repo.',
	refresh: 'Refresh the flows to list the files behind this flow.',
	diffFailed: "Git couldn't compare the commits.",
	noRepo: "Git couldn't read the app repo.",
};

const isCommit = (value: string | null): value is string => value !== null && commitPattern.test(value);
const cantTell = (reason: string): ScreenOutdated => ({ state: 'cant-tell', reason });

/**
 * A listed path as git would name it, without trailing slashes; null when it can name nothing: empty,
 * absolute, or with a `.` or `..` segment (an empty path or `.` would otherwise be the whole repo).
 */
function usablePath(listed: string): string | null {
	const file = listed.replace(/\/+$/, '');

	if (!file || file.startsWith('/') || file.split('/').some((part) => part === '.' || part === '..')) return null;

	return file;
}

/** Whether a changed file is the listed one, or lies under it as a folder. */
export function fileMatches(changed: string, listed: string): boolean {
	const file = usablePath(listed);

	return file !== null && (changed === file || changed.startsWith(`${file}/`));
}

/** A screen to mark, with the commit of its oldest capture. */
interface Captured {
	key: string;
	flow: Flow;
	commit: string | null;
}

/**
 * The live screens of active flows, in list order, that have a capture and whose last attempt reached
 * them. Only captures of the project's current variants count, unless the screen has none.
 */
function capturedScreens(list: FlowList, record: CaptureRecord, variants: Variants): Captured[] {
	return list.flows
		.filter((flow) => flow.state === 'active')
		.flatMap((flow) =>
			flow.screens
				.filter((screen) => !screen.deleted)
				.flatMap((screen): Captured[] => {
					const key = screenStoreKey(flow.id, screen.id);
					const stored = record.screens[key];
					const outcome = stored?.last?.outcome;
					const oldest = Object.values(currentCaptures(stored?.captures ?? {}, variants)).reduce<CaptureEntry | null>(
						(found, entry) => (found === null || entry.takenAt < found.takenAt ? entry : found),
						null
					);

					if (!oldest || outcome === 'couldnt' || outcome === 'recipe-broke') return [];

					return [{ key, flow, commit: oldest.commit }];
				})
		);
}

type Changes = { files: string[] } | { reason: string };

/**
 * The files changed between two commits, relative to the app repo; committed changes only. `from` is first
 * resolved to its full commit, which must start with it: git reads a short commit that is also a branch's or
 * tag's name as that ref, and an ambiguous one as nothing. Either way the screenshot's commit can't be found.
 */
async function changedFiles(appRepo: string, runGit: Git, from: string, to: string): Promise<Changes> {
	const resolved = await runGit(appRepo, ['rev-parse', '--verify', '--quiet', `${from}^{commit}`]);
	const full = resolved.stdout;

	if (!resolved.ok || !fullCommitPattern.test(full) || !full.startsWith(from)) return { reason: reasons.gone };

	// `--` ends the commits, so no name is ever read as a path.
	const diff = await runGit(appRepo, ['diff', '--name-only', '-z', '--no-renames', '--relative', full, to, '--']);

	if (!diff.ok) return { reason: reasons.diffFailed };

	return { files: diff.stdout.split('\0').filter(Boolean) };
}

function mark(changed: string[], flow: Flow, sharedFiles: string[]): ScreenOutdated {
	const matching = (listed: string[]) => changed.find((file) => listed.some((path) => fileMatches(file, path)));
	const own = matching(flow.files);

	if (own !== undefined) return { state: 'outdated', reason: `${own} changed.` };

	const shared = matching(sharedFiles);

	if (shared !== undefined) return { state: 'maybe-outdated', reason: `${shared} changed.` };
	if (!flow.files.some((listed) => usablePath(listed) !== null)) return cantTell(reasons.refresh);

	return { state: 'fresh', reason: null };
}

/**
 * Marks each captured screen outdated, maybe outdated (only a shared file changed), can't tell or
 * fresh. Runs one `git diff` per distinct capture commit; nothing when there is no app repo or nothing
 * is captured.
 */
export async function checkOutdated({
	appRepo,
	list,
	record,
	variants,
	runGit = git,
	compared = (repo) => comparedCommit(repo, runGit),
}: {
	appRepo: string | null;
	list: FlowList;
	record: CaptureRecord;
	/** The project's variants: a capture of any other is never taken again. */
	variants: Variants;
	runGit?: Git;
	compared?: (appRepo: string) => Promise<ComparedCommit>;
}): Promise<OutdatedReport> {
	const screens = appRepo ? capturedScreens(list, record, variants) : [];

	if (!appRepo || !screens.length) return { commit: null, notice: null, screens: {} };

	const target = await compared(appRepo);
	const head = isCommit(target.commit) ? target.commit : null;
	const notice = target.fetchFailed ? fetchFailedNotice : null;
	const changes = new Map<string, Changes>();

	if (head) {
		for (const { commit } of screens) {
			if (isCommit(commit) && !changes.has(commit))
				changes.set(commit, await changedFiles(appRepo, runGit, commit, head));
		}
	}

	const marked = screens.map(({ key, flow, commit }): [string, ScreenOutdated] => {
		if (!head) return [key, cantTell(reasons.noRepo)];

		const changed = isCommit(commit) ? changes.get(commit) : undefined;

		if (!changed) return [key, cantTell(reasons.noCommit)];
		if ('reason' in changed) return [key, cantTell(changed.reason)];

		return [key, mark(changed.files, flow, list.sharedFiles)];
	});

	return { commit: head, notice, screens: Object.fromEntries(marked) };
}
