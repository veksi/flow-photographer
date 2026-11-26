import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { hostKey } from './login-page.js';

/**
 * Projects and their saved login sessions, kept on this Mac only. No Electron import: the caller
 * passes the folders, so tests can use temporary ones.
 *
 * `projects.json` holds the settings. A session (Playwright's `storageState`: live cookies) lives in
 * `sessions/<project id>.json`, readable only by this user. Session contents are never logged.
 */

/**
 * @typedef {object} Session
 * @property {string} savedAt ISO time.
 * @property {string} origin The page origin seen when the login completed.
 */

/**
 * @typedef {object} Project
 * @property {string} id
 * @property {string} name
 * @property {string} testAddress
 * @property {string | null} appRepo
 * @property {string | null} e2eRepo
 * @property {string | null} figmaPage
 * @property {string} screenshotFolder
 * @property {string} createdAt ISO time.
 * @property {Session | null} session
 */

/**
 * @typedef {object} ProjectInput What the form sends. A missing or empty optional field means "none".
 * @property {string} [id] Set when editing.
 * @property {string} name
 * @property {string} testAddress
 * @property {string | null} [appRepo]
 * @property {string | null} [e2eRepo]
 * @property {string | null} [figmaPage]
 * @property {string | null} [screenshotFolder]
 */

/** @typedef {{ ok: true, project: Project } | { ok: false, errors: Record<string, string> }} SaveResult */

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxNameLength = 80;

/**
 * A project name made safe as one folder name: no slashes, colons or control characters, no
 * leading dots, at most 80 characters.
 *
 * @param {string} name
 */
export function safeFolderName(name) {
	const safe = name
		.replace(/[/\\:\u0000-\u001f]/g, '-')
		.trim()
		.replace(/^\.+/, '')
		.slice(0, maxNameLength)
		.trim();

	return safe || 'Project';
}

/** @param {string | null | undefined} value */
const optional = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** @param {string} folder */
async function isFolder(folder) {
	if (!path.isAbsolute(folder)) return false;

	try {
		return (await stat(folder)).isDirectory();
	} catch {
		return false;
	}
}

/** @param {string} url */
function isFigmaPage(url) {
	try {
		const parsed = new URL(url);

		return (
			parsed.protocol === 'https:' &&
			['figma.com', 'www.figma.com'].includes(parsed.hostname) &&
			parsed.pathname.startsWith('/design/')
		);
	} catch {
		return false;
	}
}

/** @param {string} url */
function hasCredentials(url) {
	try {
		const parsed = new URL(url);

		return Boolean(parsed.username || parsed.password);
	} catch {
		return false;
	}
}

/**
 * Writes through a temporary file in the same folder, so a crash never leaves half a file.
 *
 * @param {string} file
 * @param {string} text
 * @param {number} [mode]
 */
async function writeAtomic(file, text, mode = 0o644) {
	const temp = `${file}.${randomUUID()}.tmp`;

	await writeFile(temp, text, { mode });
	await chmod(temp, mode);
	await rename(temp, file);
}

/**
 * @param {{ dataDir: string, picturesDir: string }} folders
 */
export function createProjectStore({ dataDir, picturesDir }) {
	const projectsFile = path.join(dataDir, 'projects.json');
	const sessionsDir = path.join(dataDir, 'sessions');
	/** Changes run one at a time, so two quick saves can't overwrite each other. */
	let queue = Promise.resolve();

	/**
	 * @template T
	 * @param {() => Promise<T>} change
	 * @returns {Promise<T>}
	 */
	function exclusive(change) {
		const result = queue.then(change, change);

		queue = result.then(
			() => undefined,
			() => undefined
		);

		return result;
	}

	/** @returns {Promise<{ projects: Project[], notice: string | null }>} */
	async function readAll() {
		let text;

		try {
			text = await readFile(projectsFile, 'utf8');
		} catch {
			return { projects: [], notice: null };
		}

		try {
			const projects = JSON.parse(text);

			if (Array.isArray(projects)) return { projects, notice: null };
		} catch {
			// Damaged: backed up below.
		}

		const backup = path.join(dataDir, `projects.damaged-${Date.now()}.json`);

		await rename(projectsFile, backup);

		return {
			projects: [],
			notice: `The project list couldn't be read, so it starts empty. The old file was kept as ${backup}.`,
		};
	}

	/** @param {Project[]} projects */
	async function writeAll(projects) {
		await mkdir(dataDir, { recursive: true });
		await writeAtomic(projectsFile, `${JSON.stringify(projects, null, '\t')}\n`);
	}

	/** @param {string} id */
	function sessionPath(id) {
		if (!uuidPattern.test(id)) throw new Error('Not a project id.');

		return path.join(sessionsDir, `${id}.json`);
	}

	/** @param {string} id */
	async function deleteSessionFile(id) {
		await rm(sessionPath(id), { force: true });
	}

	/**
	 * @param {string} id
	 * @param {(project: Project) => Project} change
	 */
	async function update(id, change) {
		const { projects } = await readAll();
		const index = projects.findIndex((project) => project.id === id);
		const current = projects[index];

		if (!current) throw new Error('No such project.');

		const updated = change(current);

		projects[index] = updated;
		await writeAll(projects);

		return updated;
	}

	/**
	 * @param {ProjectInput} input
	 * @param {Project[]} projects
	 * @param {Project | undefined} existing
	 */
	async function validate(input, projects, existing) {
		/** @type {Record<string, string>} */
		const errors = {};
		const name = typeof input.name === 'string' ? input.name.trim() : '';

		if (input.id !== undefined && !existing) errors.id = 'This project no longer exists.';
		if (!name) errors.name = 'Enter a name.';
		else if (name.length > maxNameLength) errors.name = `Use at most ${maxNameLength} characters.`;
		else if (projects.some((p) => p.id !== existing?.id && p.name.toLowerCase() === name.toLowerCase())) {
			errors.name = 'Another project already has this name.';
		}
		if (typeof input.testAddress !== 'string' || !hostKey(input.testAddress.trim())) {
			errors.testAddress = 'Enter an address starting with http:// or https://.';
		} else if (hasCredentials(input.testAddress.trim())) {
			// A password in the address would be stored in plain text and sent as basic auth.
			errors.testAddress = 'Leave the username and password out of the address; you log in in the browser window.';
		}

		const figmaPage = optional(input.figmaPage);

		if (figmaPage && !isFigmaPage(figmaPage)) {
			errors.figmaPage = 'Paste a Figma design link, starting with https://www.figma.com/design/.';
		}
		for (const field of /** @type {const} */ (['appRepo', 'e2eRepo', 'screenshotFolder'])) {
			const folder = optional(input[field]);

			// The default screenshot folder is only created with the first screenshot.
			const unchangedDefault = field === 'screenshotFolder' && folder === existing?.screenshotFolder;

			if (folder && !unchangedDefault && !(await isFolder(folder))) errors[field] = 'Choose an existing folder.';
		}

		return errors;
	}

	return {
		sessionPath,

		list: readAll,

		/** @param {string} id */
		async get(id) {
			return (await readAll()).projects.find((project) => project.id === id) ?? null;
		},

		/**
		 * @param {ProjectInput} input
		 * @returns {Promise<SaveResult>}
		 */
		save(input) {
			return exclusive(async () => {
				const { projects } = await readAll();
				const existing = input.id === undefined ? undefined : projects.find((p) => p.id === input.id);
				const errors = await validate(input, projects, existing);

				if (Object.keys(errors).length) return { ok: false, errors };

				const name = input.name.trim();
				const testAddress = input.testAddress.trim();
				const hostChanged = existing && hostKey(existing.testAddress) !== hostKey(testAddress);
				/** @type {Project} */
				const project = {
					id: existing?.id ?? randomUUID(),
					name,
					testAddress,
					appRepo: optional(input.appRepo),
					e2eRepo: optional(input.e2eRepo),
					figmaPage: optional(input.figmaPage),
					screenshotFolder:
						optional(input.screenshotFolder) ??
						existing?.screenshotFolder ??
						path.join(picturesDir, 'Flow Photographer', safeFolderName(name)),
					createdAt: existing?.createdAt ?? new Date().toISOString(),
					// Another site's cookies must never be sent to the new address.
					session: hostChanged ? null : (existing?.session ?? null),
				};

				if (hostChanged) await deleteSessionFile(project.id);
				await writeAll(existing ? projects.map((p) => (p.id === project.id ? project : p)) : [...projects, project]);

				return { ok: true, project };
			});
		},

		/** @param {string} id */
		remove(id) {
			return exclusive(async () => {
				const { projects } = await readAll();

				await deleteSessionFile(id);
				await writeAll(projects.filter((project) => project.id !== id));
			});
		},

		/**
		 * @param {string} id
		 * @param {object} state Playwright's storageState.
		 * @param {string} origin
		 */
		writeSession(id, state, origin) {
			return exclusive(async () => {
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
		 * @param {string} id
		 * @param {object} state
		 * @param {Session} checked
		 * @returns {Promise<Project | null>} null when the session changed meanwhile.
		 */
		refreshSession(id, state, checked) {
			return exclusive(async () => {
				const current = (await readAll()).projects.find((project) => project.id === id)?.session;

				if (current?.savedAt !== checked.savedAt || current.origin !== checked.origin) return null;
				await writeAtomic(sessionPath(id), JSON.stringify(state), 0o600);

				return update(id, (project) => ({
					...project,
					session: { savedAt: new Date().toISOString(), origin: checked.origin },
				}));
			});
		},

		/** @param {string} id */
		clearSession(id) {
			return exclusive(async () => {
				await deleteSessionFile(id);

				return update(id, (project) => ({ ...project, session: null }));
			});
		},
	};
}
