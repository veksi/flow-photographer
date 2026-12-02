import { randomUUID } from 'node:crypto';
import { safeFolderName } from '../shared/folders.ts';
import type {
	ApplyShareResult,
	CopyShareResult,
	DifferencesResult,
	ImportMode,
	ImportResult,
	PreviewResult,
	Project,
	ShareBundle,
	ShareChoice,
	SharePreview,
	ShareTextResult,
} from '../shared/types.ts';
import { hostKey } from './address.ts';
import type { DesignStore } from './design-store.ts';
import type { FlowStore } from './flows.ts';
import type { ProjectStore } from './projects.ts';
import type { RecipeStore } from './recipes.ts';
import { buildBundle, checkBundle } from './share-bundle.ts';
import { checkFlowList } from './flow-check.ts';
import { maxStoredFlows, maxStoredScreens } from './merge-scan.ts';
import { checkChoices, mergeShare, shareDifferences } from './share-merge.ts';
import type { ShareSnapshot } from './share-merge.ts';
import { decodeShare, encodeShareCode, looksLikeShare, maxSlackCode, shareFileText } from './share-format.ts';

/**
 * What the bridge calls to share a project and to import one. No Electron import: `main.ts` handles the
 * clipboard and the dialogs, so everything here can be tested with real stores on a temp folder.
 */

/** The clipboard's text for the window, only when it looks like a share: a password copied there stays in main. */
export function clipboardShare(text: string): ShareTextResult {
	return looksLikeShare(text)
		? { ok: true, text }
		: { ok: false, error: 'The clipboard holds no Flow Photographer share.' };
}

/** What Copy share code tells the window: a code too long for one Slack message is still copied. */
export function copyResult(code: string): CopyShareResult {
	return { length: code.length, long: code.length > maxSlackCode };
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** "the flows, recipes and design links": a list of what was or wasn't saved, for a sentence. */
function listed(items: string[]): string {
	return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? '');
}

type Read = { ok: true; bundle: ShareBundle } | { ok: false; error: string };

/** Share text as a checked bundle: the format and version first, then every field. */
function read(text: string): Read {
	const decoded = decodeShare(text);

	return decoded.ok ? checkBundle(decoded.raw) : decoded;
}

/** What a share holds, counted for the preview. Hidden: screens of a flow that isn't active, and deleted ones. */
function counts(bundle: ShareBundle): Omit<SharePreview, 'existing'> {
	const { flows } = bundle.flows;
	const active = flows.filter((flow) => flow.state === 'active');
	const allScreens = flows.reduce((sum, flow) => sum + flow.screens.length, 0);
	const liveScreens = active.reduce((sum, flow) => sum + flow.screens.filter((screen) => !screen.deleted).length, 0);

	return {
		projectId: bundle.project.id,
		name: bundle.project.name,
		host: hostKey(bundle.project.testAddress) ?? '',
		flows: active.length,
		hiddenFlows: flows.length - active.length,
		screens: liveScreens,
		hiddenScreens: allScreens - liveScreens,
		recipes: Object.keys(bundle.recipes).length,
		designLinks: Object.keys(bundle.designLinks).length,
	};
}

export function createShareManager(options: {
	projects: ProjectStore;
	flows: FlowStore;
	recipes: RecipeStore;
	design: DesignStore;
	/** Why the project can't be changed right now (a scan or a screenshot run), or null. */
	busy: (projectId: string) => string | null;
	now?: () => string;
	newId?: () => string;
}) {
	const { projects, flows, recipes, design } = options;
	const now = options.now ?? (() => new Date().toISOString());
	const newId = options.newId ?? randomUUID;

	async function bundleOf(projectId: string): Promise<ShareBundle> {
		const project = await projects.get(projectId);

		if (!project) throw new Error('No such project.');

		return buildBundle({
			project,
			list: await flows.get(projectId),
			book: await recipes.get(projectId),
			design: await design.get(projectId),
			now: now(),
		});
	}

	/** The designer's project as the four stores hold it now; null when it is gone. */
	async function snapshot(projectId: string): Promise<ShareSnapshot | null> {
		const project = await projects.get(projectId);

		if (!project) return null;

		return {
			project,
			list: await flows.get(projectId),
			recipes: (await recipes.get(projectId)).screens,
			links: (await design.get(projectId)).links,
		};
	}

	type Mine = { ok: true; mine: ShareSnapshot; bundle: ShareBundle } | { ok: false; error: string };

	/** The share and my project for Update mine: both must be there, and be the same project. */
	async function readForUpdate(projectId: string, text: string): Promise<Mine> {
		const checked = read(text);

		if (!checked.ok) return checked;

		const mine = await snapshot(projectId);

		if (!mine) return { ok: false, error: 'No such project.' };
		if (checked.bundle.project.id !== projectId) return { ok: false, error: 'This share is for another project.' };

		return { ok: true, mine, bundle: checked.bundle };
	}

	return {
		async code(projectId: string): Promise<string> {
			return encodeShareCode(await bundleOf(projectId));
		},

		async file(projectId: string): Promise<{ fileName: string; text: string }> {
			const bundle = await bundleOf(projectId);

			return { fileName: `${safeFolderName(bundle.project.name)}.flowphoto.json`, text: shareFileText(bundle) };
		},

		/** What a share holds, before anything is saved. */
		async preview(text: string): Promise<PreviewResult> {
			const checked = read(text);

			if (!checked.ok) return checked;

			const existing = await projects.get(checked.bundle.project.id);

			return { ok: true, preview: { ...counts(checked.bundle), existing: existing?.name ?? null } };
		},

		/** Update mine: what the share would change in my project, for the review. */
		async differences(projectId: string, text: string): Promise<DifferencesResult> {
			const read = await readForUpdate(projectId, text);

			return read.ok ? { ok: true, differences: shareDifferences(read.mine, read.bundle) } : read;
		},

		/**
		 * Update mine with the designer's choices. Everything is checked before anything is written: the
		 * project isn't busy, the share is for it, the choices name exactly the differences as they are now
		 * (else the project changed under the review), and the merged list is one the store takes. Then the
		 * flow list, recipes and links, and the project last.
		 */
		async apply(projectId: string, text: string, choices: Record<string, ShareChoice>): Promise<ApplyShareResult> {
			const busy = options.busy(projectId);

			if (busy) return { ok: false, error: busy };

			const checked = await readForUpdate(projectId, text);

			if (!checked.ok) return checked;

			const { mine, bundle } = checked;
			const stale = checkChoices(shareDifferences(mine, bundle), choices);

			if (stale) return { ok: false, error: stale };

			const merged = mergeShare(mine, bundle, choices, now());
			// The share was checked when it was read, so a list that is too big now is too big because of what
			// I added to mine: say so, rather than blame the share.
			const { flows: mergedFlows } = merged.list;

			if (mergedFlows.length > maxStoredFlows) {
				return {
					ok: false,
					error: `Your flow list is full (${maxStoredFlows} flows). Leave out the new flows, or delete some of yours first.`,
				};
			}

			const crowded = mergedFlows.find((flow) => flow.screens.length > maxStoredScreens);

			if (crowded) {
				return {
					ok: false,
					error: `Your flow "${crowded.name}" is full (${maxStoredScreens} screens). Leave out its new screens.`,
				};
			}

			const list = checkFlowList(merged.list);

			if (!list.ok) return list;

			const steps: [string, () => Promise<unknown>][] = [
				['flows', () => flows.importList(projectId, list.list)],
				['recipes', () => recipes.replace(projectId, merged.recipes)],
				['design links', () => design.replaceLinks(projectId, merged.links)],
			];
			let project: Project = mine.project;
			let loggedOut = false;

			if (Object.keys(merged.settings).length) {
				steps.push([
					'project settings',
					async () => ({ project, loggedOut } = await projects.applyShared(projectId, merged.settings)),
				]);
			}

			for (const [index, [, write]] of steps.entries()) {
				try {
					await write();
				} catch (error) {
					const saved = steps.slice(0, index).map(([name]) => name);
					const notSaved = steps.slice(index).map(([name]) => name);

					return {
						ok: false,
						error: saved.length
							? `Saved the ${listed(saved)}, but not the ${listed(notSaved)}: ${message(error)}`
							: `Couldn't update the project: ${message(error)}`,
					};
				}
			}

			return { ok: true, project, loggedOut };
		},

		/**
		 * A share as a new project with its own id, or as a copy with a new id and "(copy)" in its name. The
		 * flow list, recipes and links are written first and the project last, since its entry is what makes
		 * the import show up; if any write fails, what was written for it is removed.
		 */
		async importShare(text: string, mode: ImportMode): Promise<ImportResult> {
			const checked = read(text);

			if (!checked.ok) return checked;

			const { bundle } = checked;

			if (mode === 'new' && (await projects.get(bundle.project.id))) {
				return { ok: false, error: 'You already have this project. Choose Update mine or Add as copy.' };
			}

			const id = mode === 'copy' ? newId() : bundle.project.id;

			// A store is cleaned up only after this import wrote to it. A write that failed before it replaced
			// anything (an unreadable file, say) leaves what was there alone.
			const written: (() => Promise<unknown>)[] = [];

			try {
				await flows.importList(id, bundle.flows);
				written.push(() => flows.remove(id));
				await recipes.replace(id, bundle.recipes);
				written.push(() => recipes.remove(id));
				await design.replaceLinks(id, bundle.designLinks);
				written.push(() => design.remove(id));

				const project = await projects.importProject(
					{ ...bundle.project, id },
					{ suffix: mode === 'copy' ? ' (copy)' : '' }
				);

				return { ok: true, project };
			} catch (error) {
				await Promise.all(written.map((remove) => remove()));

				return { ok: false, error: `Couldn't import the project: ${message(error)}` };
			}
		},
	};
}

export type ShareManager = ReturnType<typeof createShareManager>;
