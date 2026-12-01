import { randomUUID } from 'node:crypto';
import { safeFolderName } from '../shared/folders.ts';
import type {
	CopyShareResult,
	ImportMode,
	ImportResult,
	PreviewResult,
	ShareBundle,
	SharePreview,
	ShareTextResult,
} from '../shared/types.ts';
import { hostKey } from './address.ts';
import type { DesignStore } from './design-store.ts';
import type { FlowStore } from './flows.ts';
import type { ProjectStore } from './projects.ts';
import type { RecipeStore } from './recipes.ts';
import { buildBundle, checkBundle } from './share-bundle.ts';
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

			try {
				await flows.importList(id, bundle.flows);
				await recipes.replace(id, bundle.recipes);
				await design.replaceLinks(id, bundle.designLinks);

				const project = await projects.importProject(
					{ ...bundle.project, id },
					{ suffix: mode === 'copy' ? ' (copy)' : '' }
				);

				return { ok: true, project };
			} catch (error) {
				await Promise.all([flows.remove(id), recipes.remove(id), design.remove(id)]);

				return { ok: false, error: `Couldn't import the project: ${error instanceof Error ? error.message : error}` };
			}
		},
	};
}

export type ShareManager = ReturnType<typeof createShareManager>;
