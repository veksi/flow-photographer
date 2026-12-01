import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { BrowserContext } from 'playwright-core';
import { defaultCaptureSettings } from '../shared/capture-defaults.ts';
import { stacks as knownStacks } from '../shared/types.ts';
import type { Project, ProjectInput, ProjectList, SaveResult, Session, Stack } from '../shared/types.ts';
import { maxNameLength, safeFolderName } from '../shared/folders.ts';
import { hostKey } from './address.ts';
import { checkCaptureSettings, normalizeCaptureSettings } from './capture-settings.ts';
import { figmaUrl } from './design-link.ts';
import { detectStacks } from './stack.ts';
import { createQueue, damagedPath, writeAtomic } from './storage.ts';

/**
 * Projects and their saved login sessions, kept on this Mac only. No Electron import: the caller
 * passes the folders, so tests can use temporary ones.
 *
 * `projects.json` holds the settings. A session (Playwright's `storageState`: live cookies) lives in
 * `sessions/<project id>.json`, readable only by this user. Session contents are never logged.
 */

export type ProjectStore = ReturnType<typeof createProjectStore>;

/** Playwright's `storageState`: the cookies and local storage of a logged-in browser. */
export type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * Enough of a project to show and use it; anything else in the list is left out.
 */
function isProject(entry: unknown): entry is Project {
	if (typeof entry !== 'object' || entry === null) return false;

	const project = entry as Record<string, unknown>;
	const session = project.session as Record<string, unknown> | null | undefined;

	return (
		typeof project.id === 'string' &&
		uuidPattern.test(project.id) &&
		typeof project.name === 'string' &&
		typeof project.testAddress === 'string' &&
		typeof project.screenshotFolder === 'string' &&
		typeof project.createdAt === 'string' &&
		(session == null || (typeof session.savedAt === 'string' && typeof session.origin === 'string'))
	);
}

/** The known stacks in a stored value; null when it is no list, so the project reads as not checked. */
function storedStacks(value: unknown): Stack[] | null {
	if (!Array.isArray(value)) return null;

	return value.filter((item): item is Stack => knownStacks.includes(item));
}

const optional = (value: string | null | undefined) =>
	typeof value === 'string' && value.trim() ? value.trim() : null;

async function isFolder(folder: string): Promise<boolean> {
	if (!path.isAbsolute(folder)) return false;

	try {
		return (await stat(folder)).isDirectory();
	} catch {
		return false;
	}
}

export function isFigmaPage(url: string): boolean {
	return figmaUrl(url)?.pathname.startsWith('/design/') ?? false;
}

function hasCredentials(url: string): boolean {
	try {
		const parsed = new URL(url);

		return Boolean(parsed.username || parsed.password);
	} catch {
		return false;
	}
}

/**
 * The checks on a project's name, test address and Figma page that need nothing but the values: the
 * form's `validate` and a share's check both use them, so the two can't drift.
 */
export function projectFieldErrors(fields: {
	name: string;
	testAddress: string;
	figmaPage: string | null;
}): Record<string, string> {
	const errors: Record<string, string> = {};
	const name = fields.name.trim();
	const testAddress = fields.testAddress.trim();
	const figmaPage = optional(fields.figmaPage);

	if (!name) errors.name = 'Enter a name.';
	else if (name.length > maxNameLength) errors.name = `Use at most ${maxNameLength} characters.`;
	if (!hostKey(testAddress)) {
		errors.testAddress = 'Enter an address starting with http:// or https://.';
	} else if (hasCredentials(testAddress)) {
		// A password in the address would be stored in plain text and sent as basic auth.
		errors.testAddress = 'Leave the username and password out of the address; you log in in the browser window.';
	}
	if (figmaPage && !isFigmaPage(figmaPage)) {
		errors.figmaPage = 'Paste a Figma design link, starting with https://www.figma.com/design/.';
	}

	return errors;
}

/** Whether two session records are the same saved login. */
const sameSession = (a: Session, b: Session) => a.savedAt === b.savedAt && a.origin === b.origin;

export function createProjectStore({
	dataDir,
	picturesDir,
	detect = detectStacks,
	sessionInUse = () => false,
}: {
	dataDir: string;
	picturesDir: string;
	detect?: (appRepo: string) => Promise<Stack[]>;
	/** True while a screenshot run uses the project's address and login: then neither may change. */
	sessionInUse?: (id: string) => boolean;
}) {
	const projectsFile = path.join(dataDir, 'projects.json');
	const sessionsDir = path.join(dataDir, 'sessions');
	/** Where a new project's screenshot folder is made, unless the designer chooses one. */
	const screenshotsDir = path.join(picturesDir, 'Flow Photographer');
	const exclusive = createQueue();

	/**
	 * What went wrong with the last damaged project list, kept until the window asks for the list,
	 * so it shows even when a save was the first to notice.
	 */
	let damagedNotice: string | null = null;

	/**
	 * Reads the project list. A missing file is an empty list. A damaged one is copied aside and
	 * replaced by what could be read. A file that can't be read at all (no permission, a folder)
	 * throws, so nothing ever writes over it.
	 */
	async function readProjects(): Promise<Project[]> {
		let text: string;

		try {
			text = await readFile(projectsFile, 'utf8');
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];

			throw new Error(
				`Couldn't read the project list (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}). Check ${projectsFile}.`
			);
		}

		let parsed: unknown;

		try {
			parsed = JSON.parse(text);
		} catch {
			parsed = null;
		}

		if (!Array.isArray(parsed)) {
			// Two reads at once must not both back it up, so only the one that moves the file reports it.
			const backup = damagedPath(projectsFile);

			try {
				await rename(projectsFile, backup);
			} catch (error) {
				const { code } = error as NodeJS.ErrnoException;

				// Another read moved it first.
				if (code === 'ENOENT') return [];

				// Without a backup the damaged file stays where it is, and nothing may overwrite it.
				throw new Error(
					`The project list is damaged and couldn't be backed up (${code ?? 'unknown error'}). Check ${projectsFile}.`
				);
			}
			damagedNotice = `The project list was damaged, so it starts empty. The old file was kept as ${backup}.`;

			return [];
		}

		const entries = parsed.filter(isProject);
		const dropped = parsed.length - entries.length;
		const projects = entries.map((project) => ({
			...project,
			stacks: storedStacks(project.stacks),
			...normalizeCaptureSettings({ ...project }),
		}));

		if (dropped) {
			const backup = damagedPath(projectsFile);

			// The file as it was, before the readable entries replace it.
			await writeFile(backup, text);
			await writeAtomic(projectsFile, `${JSON.stringify(projects, null, '\t')}\n`);
			damagedNotice = `${dropped} ${dropped === 1 ? 'entry' : 'entries'} in the project list couldn't be read and were left out. The old file was kept as ${backup}.`;
		}

		return projects;
	}

	async function listProjects(): Promise<ProjectList> {
		try {
			const projects = await exclusive(readProjects);
			const notice = damagedNotice;

			damagedNotice = null;

			return { projects, notice };
		} catch (error) {
			return { projects: [], notice: error instanceof Error ? error.message : String(error) };
		}
	}

	async function writeAll(projects: Project[]): Promise<void> {
		await mkdir(dataDir, { recursive: true });
		await writeAtomic(projectsFile, `${JSON.stringify(projects, null, '\t')}\n`);
	}

	function sessionPath(id: string): string {
		if (!uuidPattern.test(id)) throw new Error('Not a project id.');

		return path.join(sessionsDir, `${id}.json`);
	}

	async function deleteSessionFile(id: string): Promise<void> {
		await rm(sessionPath(id), { force: true });
	}

	async function update(id: string, change: (project: Project) => Project): Promise<Project> {
		const projects = await readProjects();
		const index = projects.findIndex((project) => project.id === id);
		const current = projects[index];

		if (!current) throw new Error('No such project.');

		const updated = change(current);

		projects[index] = updated;
		await writeAll(projects);

		return updated;
	}

	/** Detection never fails a save: when it throws, the repo counts as having no known stack. */
	async function detectOrNone(appRepo: string): Promise<Stack[]> {
		try {
			return await detect(appRepo);
		} catch {
			return [];
		}
	}

	async function validate(
		input: ProjectInput,
		projects: Project[],
		existing: Project | undefined
	): Promise<Record<string, string>> {
		const name = typeof input.name === 'string' ? input.name.trim() : '';
		const testAddress = typeof input.testAddress === 'string' ? input.testAddress : '';
		const errors = projectFieldErrors({ name, testAddress, figmaPage: input.figmaPage ?? null });

		if (input.id !== undefined && !existing) errors.id = 'This project no longer exists.';
		if (!errors.name && projects.some((p) => p.id !== existing?.id && p.name.toLowerCase() === name.toLowerCase())) {
			errors.name = 'Another project already has this name.';
		}
		if (!errors.testAddress && existing && testAddress.trim() !== existing.testAddress && sessionInUse(existing.id)) {
			// A new host would delete the session file the run is using.
			errors.testAddress = 'Screenshots are being taken at this address. Wait for them or cancel them, then change it.';
		}
		for (const field of ['appRepo', 'e2eRepo', 'screenshotFolder'] as const) {
			const folder = optional(input[field]);

			// The default screenshot folder is only created with the first screenshot.
			const unchangedDefault = field === 'screenshotFolder' && folder === existing?.screenshotFolder;

			if (folder && !unchangedDefault && !(await isFolder(folder))) errors[field] = 'Choose an existing folder.';
		}

		return { ...errors, ...checkCaptureSettings(input) };
	}

	return {
		screenshotsDir,

		sessionPath,

		list: listProjects,

		async get(id: string): Promise<Project | null> {
			return (await exclusive(readProjects)).find((project) => project.id === id) ?? null;
		},

		save(input: ProjectInput): Promise<SaveResult> {
			return exclusive<SaveResult>(async () => {
				const projects = await readProjects();
				const existing = input.id === undefined ? undefined : projects.find((p) => p.id === input.id);
				const errors = await validate(input, projects, existing);

				if (Object.keys(errors).length) return { ok: false, errors };

				const name = input.name.trim();
				const testAddress = input.testAddress.trim();
				const appRepo = optional(input.appRepo);
				const defaults = defaultCaptureSettings();
				const hostChanged = existing && hostKey(existing.testAddress) !== hostKey(testAddress);
				const project: Project = {
					id: existing?.id ?? randomUUID(),
					name,
					testAddress,
					appRepo,
					e2eRepo: optional(input.e2eRepo),
					figmaPage: optional(input.figmaPage),
					screenshotFolder:
						optional(input.screenshotFolder) ??
						existing?.screenshotFolder ??
						path.join(screenshotsDir, safeFolderName(name)),
					createdAt: existing?.createdAt ?? new Date().toISOString(),
					// Another site's cookies must never be sent to the new address.
					session: hostChanged ? null : (existing?.session ?? null),
					stacks: appRepo ? (appRepo === existing?.appRepo ? existing.stacks : await detectOrNone(appRepo)) : null,
					// A setting the form did not send keeps its stored value.
					variants: input.variants ?? existing?.variants ?? defaults.variants,
					masking: input.masking ?? existing?.masking ?? defaults.masking,
					allowFormSubmit: input.allowFormSubmit ?? existing?.allowFormSubmit ?? defaults.allowFormSubmit,
					allowedWritePaths: input.allowedWritePaths ?? existing?.allowedWritePaths ?? defaults.allowedWritePaths,
				};

				if (hostChanged) await deleteSessionFile(project.id);
				await writeAll(existing ? projects.map((p) => (p.id === project.id ? project : p)) : [...projects, project]);

				return { ok: true, project };
			});
		},

		/** Keeps what a scan found about the app repo's stack. */
		setStacks(id: string, stacks: Stack[]): Promise<Project> {
			return exclusive(() => update(id, (project) => ({ ...project, stacks })));
		},

		/** The run sheet's switch: only this setting changes, so the form's folder checks don't run again. */
		setAllowFormSubmit(id: string, allowed: boolean): Promise<Project> {
			return exclusive(() => update(id, (project) => ({ ...project, allowFormSubmit: allowed })));
		},

		remove(id: string): Promise<void> {
			return exclusive(async () => {
				const projects = await readProjects();

				await deleteSessionFile(id);
				await writeAll(projects.filter((project) => project.id !== id));
			});
		},

		/**
		 * Saves a login. Refused when the project is gone, or when its address moved to another host
		 * since the login started: a session file must never outlive or mismatch its project.
		 *
		 * @param state Playwright's storageState.
		 * @param startedFor The test address the login window was opened for.
		 */
		writeSession(id: string, state: StorageState, origin: string, startedFor?: string): Promise<Project> {
			return exclusive(async () => {
				const current = (await readProjects()).find((project) => project.id === id);

				if (!current) throw new Error('No such project.');
				if (startedFor !== undefined && hostKey(startedFor) !== hostKey(current.testAddress)) {
					throw new Error("The project's address changed during the login. Log in again.");
				}

				const file = sessionPath(id);

				await mkdir(sessionsDir, { recursive: true, mode: 0o700 });
				await chmod(sessionsDir, 0o700);
				await writeAtomic(file, JSON.stringify(state), 0o600);

				return update(id, (project) => ({ ...project, session: { savedAt: new Date().toISOString(), origin } }));
			});
		},

		/**
		 * Saves the state a session check got back, but only while the session it checked is still
		 * the current one: a logout, an address change or a delete during the check wins.
		 *
		 * @returns null when the session changed meanwhile.
		 */
		refreshSession(id: string, state: StorageState, checked: Session): Promise<Project | null> {
			return exclusive(async () => {
				const current = (await readProjects()).find((project) => project.id === id)?.session;

				if (!current || !sameSession(current, checked)) return null;
				await writeAtomic(sessionPath(id), JSON.stringify(state), 0o600);

				return update(id, (project) => ({
					...project,
					session: { savedAt: new Date().toISOString(), origin: checked.origin },
				}));
			});
		},

		clearSession,

		/** The designer's Log out: refused while a screenshot run uses the login. */
		logout(id: string): Promise<Project> {
			if (sessionInUse(id)) {
				return Promise.reject(
					new Error('Screenshots are being taken with this login. Wait for them or cancel them, then log out.')
				);
			}

			return clearSession(id);
		},
	};

	/**
	 * Logs the project out. With `checked`, only while that session is still the current one: a
	 * login saved meanwhile is kept.
	 */
	function clearSession(id: string, checked?: Session): Promise<Project> {
		return exclusive(async () => {
			const current = checked && (await readProjects()).find((project) => project.id === id);

			if (current?.session && checked && !sameSession(current.session, checked)) return current;
			await deleteSessionFile(id);

			return update(id, (project) => ({ ...project, session: null }));
		});
	}
}
