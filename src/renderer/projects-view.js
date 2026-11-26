import { button, el } from './dom.js';
import { flow } from './flow.js';

/** @typedef {import('./flow.js').Project} Project */
/** @typedef {import('./flow.js').ProjectInput} ProjectInput */
/** @typedef {import('./flow.js').SessionStatus} SessionStatus */

/**
 * What the Login card shows: a session check result, or where a login window stands.
 *
 * @typedef {SessionStatus
 *   | { state: 'checking' }
 *   | { state: 'waiting' }
 *   | { state: 'timed-out' }
 *   | { state: 'error', message?: string }} LoginStatus
 */

/**
 * @typedef {object} ProjectActions
 * @property {() => void} edit
 * @property {() => void} logIn
 * @property {() => void} confirmLogin
 * @property {() => void} cancelLogin
 * @property {() => void} logOut
 * @property {() => void} check
 */

/** @param {string} iso */
export function timeAgo(iso) {
	const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);

	if (minutes < 1) return 'just now';
	if (minutes < 60) return `${minutes} min ago`;

	const hours = Math.round(minutes / 60);

	if (hours < 24) return `${hours} h ago`;

	const days = Math.round(hours / 24);

	return days === 1 ? 'yesterday' : `${days} days ago`;
}

/**
 * The status dot in the sidebar: green when logged in, red when the session expired, grey
 * otherwise (not logged in, or not checked yet).
 *
 * @param {LoginStatus | undefined} status
 */
export function dotClass(status) {
	if (status?.state === 'logged-in') return 'dot ok';
	if (status?.state === 'expired') return 'dot bad';

	return 'dot';
}

/**
 * @param {HTMLElement} container
 * @param {Project} project
 * @param {LoginStatus | undefined} status
 * @param {ProjectActions} actions
 */
export function showProject(container, project, status, actions) {
	const settings = el('section', 'card');
	const head = el('div', 'card-head');
	const list = el('dl', 'settings');
	const none = 'Not set';

	head.append(el('h1', undefined, project.name), button('Edit', actions.edit, 'ghost'));
	for (const [label, value] of [
		['Test environment', project.testAddress],
		['App repo', project.appRepo ?? none],
		['E2E repo', project.e2eRepo ?? none],
		['Figma page', project.figmaPage ?? none],
		[
			'Screenshot folder',
			project.figmaPage ? `${project.screenshotFolder} (used without a Figma page)` : project.screenshotFolder,
		],
	]) {
		list.append(el('dt', undefined, label), el('dd', value === none ? 'muted' : undefined, value));
	}
	settings.append(head, list);
	container.replaceChildren(settings, loginCard(project, status, actions));
}

/**
 * @param {Project} project
 * @param {LoginStatus | undefined} status
 * @param {ProjectActions} actions
 */
function loginCard(project, status, actions) {
	const card = el('section', 'card');
	const text = el('p', 'lead');
	const detail = el('p', 'muted');
	const buttons = el('div', 'actions');
	const state = status?.state ?? 'checking';

	text.setAttribute('aria-live', 'polite');
	detail.hidden = true;
	card.append(el('h2', undefined, 'Login'), text, detail, buttons);

	/** @param {string} message */
	const showDetail = (message) => {
		detail.textContent = message;
		detail.hidden = false;
	};

	if (state === 'checking') {
		text.textContent = 'Checking the saved login…';
	} else if (state === 'busy' || state === 'waiting') {
		text.textContent = 'Waiting for you to log in in the browser window';
		showDetail('The window closes by itself once you reach the app.');
		buttons.append(
			button("I'm logged in", actions.confirmLogin, 'link'),
			button('Cancel', actions.cancelLogin, 'ghost')
		);
	} else if (state === 'logged-in') {
		const savedAt = (status && 'savedAt' in status && status.savedAt) || project.session?.savedAt;

		text.className = 'lead ok';
		text.textContent = savedAt ? `Logged in · saved ${timeAgo(savedAt)}` : 'Logged in';
		buttons.append(button('Check again', actions.check, 'ghost'), button('Log out', actions.logOut, 'ghost'));
	} else if (state === 'expired') {
		text.className = 'lead bad';
		text.textContent = 'Session expired';
		buttons.append(button('Log in again', actions.logIn));
	} else if (state === 'unreachable') {
		text.className = 'lead bad';
		text.textContent = "Can't reach the address";
		if (status && 'message' in status && status.message) showDetail(status.message);
		buttons.append(button('Check again', actions.check, 'ghost'));
	} else if (state === 'timed-out') {
		text.textContent = 'Login timed out';
		buttons.append(button('Log in', actions.logIn));
	} else if (state === 'error') {
		text.className = 'lead bad';
		text.textContent = (status && 'message' in status && status.message) || 'Something went wrong.';
		buttons.append(button('Log in', actions.logIn), button('Check again', actions.check, 'ghost'));
	} else {
		text.textContent = 'Not logged in';
		if (status && 'message' in status && status.message) showDetail(status.message);
		buttons.append(button('Log in', actions.logIn));
	}

	return card;
}

/**
 * The project form, for adding (project null) or editing.
 *
 * @param {HTMLElement} container
 * @param {Project | null} project
 * @param {{ saved: (project: Project) => void, cancel: () => void, deleted: () => void }} done
 */
export function showProjectForm(container, project, done) {
	const card = el('section', 'card');
	const form = /** @type {HTMLFormElement} */ (el('form', 'form'));
	/** @type {Map<string, { input: HTMLInputElement, error: HTMLElement }>} */
	const fields = new Map();

	/**
	 * @param {keyof ProjectInput} name
	 * @param {string} label
	 * @param {{ value?: string | null, placeholder?: string, hint?: string, folder?: boolean, required?: boolean }} options
	 */
	function field(name, label, options) {
		const wrap = el('div', 'field');
		const id = `field-${name}`;
		const labelNode = /** @type {HTMLLabelElement} */ (el('label', undefined, label));
		const input = /** @type {HTMLInputElement} */ (el('input'));
		const row = el('div', 'field-row');
		const error = el('p', 'field-error');

		labelNode.htmlFor = id;
		input.id = id;
		input.value = options.value ?? '';
		input.placeholder = options.placeholder ?? '';
		input.required = Boolean(options.required);
		error.hidden = true;
		row.append(input);
		if (options.folder) {
			input.readOnly = true;
			row.append(
				button(
					'Choose…',
					async () => {
						const folder = await flow.pickFolder();

						if (folder) input.value = folder;
					},
					'ghost'
				),
				button('Clear', () => (input.value = ''), 'ghost')
			);
		}
		wrap.append(labelNode, row);
		if (options.hint) wrap.append(el('p', 'muted hint', options.hint));
		wrap.append(error);
		form.append(wrap);
		fields.set(name, { input, error });

		return input;
	}

	const name = field('name', 'Name', { value: project?.name, required: true });

	field('testAddress', 'Test environment address', {
		value: project?.testAddress,
		placeholder: 'https://',
		hint: 'Where the app runs. The login window opens here.',
		required: true,
	});
	field('appRepo', 'App repo', { value: project?.appRepo, folder: true, placeholder: 'Optional' });
	field('e2eRepo', 'E2E repo', { value: project?.e2eRepo, folder: true, placeholder: 'Optional' });
	field('figmaPage', 'Figma page', {
		value: project?.figmaPage,
		placeholder: 'https://www.figma.com/design/… (optional)',
	});

	const folder = field('screenshotFolder', 'Screenshot folder', {
		value: project?.screenshotFolder,
		folder: true,
		hint: 'Used when there is no Figma page.',
	});

	if (!project) {
		// Shows the default folder while the field is empty.
		const showDefault = () => {
			const safe =
				name.value
					.replace(/[/\\:]/g, '-')
					.trim()
					.replace(/^\.+/, '') || 'Project';

			folder.placeholder = `~/Pictures/Flow Photographer/${safe}`;
		};

		name.addEventListener('input', showDefault);
		showDefault();
	}

	const formError = el('p', 'field-error');
	const actions = el('div', 'actions');
	const save = /** @type {HTMLButtonElement} */ (el('button', 'btn', 'Save'));

	formError.hidden = true;
	save.type = 'submit';
	actions.append(save, button('Cancel', done.cancel, 'ghost'));
	if (project) {
		const remove = button(
			'Delete project',
			async () => {
				if (!confirm(`Delete ${project.name}? Screenshots and repos stay where they are.`)) return;
				await flow.deleteProject(project.id);
				done.deleted();
			},
			'ghost danger'
		);

		actions.append(remove);
	}
	form.append(formError, actions);
	form.addEventListener('submit', async (event) => {
		event.preventDefault();
		save.disabled = true;

		/** @type {Record<string, string | null>} */
		const values = {};

		for (const [key, { input, error }] of fields) {
			values[key] = input.value.trim() || null;
			error.hidden = true;
		}
		formError.hidden = true;

		/** @type {ProjectInput} */
		const input = { ...values, name: values.name ?? '', testAddress: values.testAddress ?? '' };

		if (project) input.id = project.id;

		try {
			const result = await flow.saveProject(input);

			if (result.ok) {
				done.saved(result.project);

				return;
			}
			for (const [key, message] of Object.entries(result.errors)) {
				const target = fields.get(key)?.error ?? formError;

				target.textContent = message;
				target.hidden = false;
			}
		} catch (error) {
			formError.textContent = error instanceof Error ? error.message : String(error);
			formError.hidden = false;
		}
		save.disabled = false;
	});

	card.append(el('h1', undefined, project ? `Edit ${project.name}` : 'Add project'), form);
	container.replaceChildren(card);
	name.focus();
}
