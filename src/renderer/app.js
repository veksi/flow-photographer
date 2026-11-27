/**
 * The window. It reaches the Mac only through `flow` (see `src/main/preload.cjs`), and shows every
 * value with textContent, never as markup.
 */
import { button, byId, el } from './dom.js';
import { flow } from './flow.js';
import { flowsCard, showFlowEditor } from './flows-view.js';
import { dotClass, showProject, showProjectForm } from './projects-view.js';
import { showSetup } from './setup-view.js';

/** @typedef {import('./flow.js').Project} Project */
/** @typedef {import('./flow.js').UpdateStatus} UpdateStatus */
/** @typedef {import('./projects-view.js').LoginStatus} LoginStatus */
/** @typedef {import('./flow.js').FlowList} FlowList */
/** @typedef {import('./flow.js').FlowEdit} FlowEdit */
/** @typedef {import('./flow.js').ScanEvent} ScanEvent */

/** How often to look for a newer version while the app is open. */
const updateCheckMs = 30 * 60 * 1000;

const state = {
	/** @type {Project[]} */
	projects: [],
	/** @type {Map<string, LoginStatus>} */
	statuses: new Map(),
	/** @type {Map<string, FlowList>} */
	flowLists: new Map(),
	/** @type {Map<string, ScanEvent>} */
	scans: new Map(),
	/** Flow ids shown expanded, so a re-render keeps them open. */
	openFlows: new Set(),
	/**
	 * @type {{ kind: 'setup' }
	 *   | { kind: 'project', id: string }
	 *   | { kind: 'form', id: string | null }
	 *   | { kind: 'flow', id: string, flowId: string | null }}
	 */
	view: { kind: 'setup' },
};

const view = byId('view');

/** @param {string} id */
const projectById = (id) => state.projects.find((project) => project.id === id);

async function loadProjects() {
	const { projects, notice } = await flow.listProjects();
	const noticeNode = byId('notice');

	state.projects = projects;
	noticeNode.hidden = !notice;
	noticeNode.textContent = notice ?? '';
}

function renderSidebar() {
	const list = byId('project-list');

	list.replaceChildren(
		...state.projects.map((project) => {
			const item = el('li');
			const link = button(project.name, () => openProject(project.id), 'nav');
			const selected = state.view.kind !== 'setup' && state.view.id === project.id;

			link.prepend(el('span', dotClass(state.statuses.get(project.id))));
			if (selected) link.setAttribute('aria-current', 'page');
			item.append(link);

			return item;
		})
	);
	byId('no-projects').hidden = state.projects.length > 0;
	byId('show-setup').toggleAttribute('aria-current', state.view.kind === 'setup');
}

function render() {
	renderSidebar();

	if (state.view.kind === 'project') {
		const { id } = state.view;
		const project = projectById(id);

		if (!project) return void openSetup();
		showProject(view, project, state.statuses.get(id), {
			edit: () => openForm(id),
			logIn: () => void startLogin(id),
			confirmLogin: () => void flow.confirmLogin(),
			cancelLogin: () => void flow.cancelLogin(),
			logOut: async () => {
				await flow.logout(id);
				await loadProjects();
				state.statuses.set(id, { state: 'none' });
				render();
			},
			check: () => void checkSession(id),
		});
		view.append(
			flowsCard(project, state.flowLists.get(id), state.scans.get(id), state.openFlows, {
				scan: () => void startScan(id),
				cancelScan: () => void flow.cancelScan(),
				editFlow: (flowId) => openFlowEditor(id, flowId),
				save: (edits) => saveFlows(id, edits),
				toggle: (flowId, open) => (open ? state.openFlows.add(flowId) : state.openFlows.delete(flowId)),
			})
		);
	}
	// Forms are built once, by openForm and openFlowEditor: rebuilding them here would wipe what the
	// designer is typing.
}

/** @param {string} id */
async function loadFlows(id) {
	try {
		state.flowLists.set(id, await flow.getFlows(id));
	} catch (error) {
		state.scans.set(id, { projectId: id, state: 'failed', message: `Couldn't load the flows: ${errorText(error)}` });
	}
	render();
}

/** @param {string} id */
async function startScan(id) {
	state.scans.set(id, { projectId: id, state: 'scanning', message: 'Starting the scan…' });
	render();
	try {
		await flow.startScan(id);
	} catch (error) {
		state.scans.set(id, { projectId: id, state: 'failed', message: `Couldn't start the scan: ${errorText(error)}` });
		render();
	}
}

/**
 * @param {string} id
 * @param {FlowEdit[]} edits
 */
async function saveFlows(id, edits) {
	try {
		const result = await flow.saveFlows(id, edits);

		if (result.ok) state.flowLists.set(id, result.list);
		else state.scans.set(id, { projectId: id, state: 'failed', message: Object.values(result.errors)[0] });
	} catch (error) {
		state.scans.set(id, { projectId: id, state: 'failed', message: `Couldn't save the flows: ${errorText(error)}` });
	}
	render();
}

/**
 * @param {string} id
 * @param {string | null} flowId
 */
function openFlowEditor(id, flowId) {
	const project = projectById(id);
	const list = state.flowLists.get(id);

	if (!project || !list) return;
	state.view = { kind: 'flow', id, flowId };
	renderSidebar();
	showFlowEditor(view, project, list, flowId, {
		saved: (saved) => {
			state.flowLists.set(id, saved);
			openProject(id);
		},
		cancel: () => openProject(id),
	});
}

/** @param {string} id */
async function checkSession(id) {
	state.statuses.set(id, { state: 'checking' });
	render();

	/** @type {LoginStatus} */
	let status;

	try {
		status = await flow.checkSession(id);
	} catch (error) {
		status = { state: 'error', message: `The check failed: ${errorText(error)}` };
	}

	// A login window opened meanwhile wins over the check.
	if (state.statuses.get(id)?.state === 'checking') state.statuses.set(id, status);
	render();
}

/** @param {unknown} error */
// Electron prefixes errors from the main process with "Error invoking remote method '…': Error: ".
const errorText = (error) => String(error instanceof Error ? error.message : error).replace(/^.*?Error: /, '');

/** @param {string} id */
async function startLogin(id) {
	try {
		await flow.startLogin(id);
	} catch (error) {
		state.statuses.set(id, { state: 'error', message: `Couldn't start the login: ${errorText(error)}` });
		render();
	}
}

/** @param {string} id */
function openProject(id) {
	state.view = { kind: 'project', id };
	if (!state.flowLists.has(id)) void loadFlows(id);
	if (!state.statuses.has(id)) void checkSession(id);
	else render();
}

/** @param {string | null} id */
function openForm(id) {
	state.view = { kind: 'form', id };
	renderSidebar();
	showProjectForm(view, id ? (projectById(id) ?? null) : null, {
		saved: async (project) => {
			await loadProjects();
			// An address change may have cleared the session.
			state.statuses.delete(project.id);
			openProject(project.id);
		},
		cancel: () => (id ? openProject(id) : void openSetup()),
		deleted: async () => {
			if (id) {
				state.statuses.delete(id);
				state.flowLists.delete(id);
				state.scans.delete(id);
			}
			await loadProjects();
			await openStart();
		},
	});
}

async function openSetup() {
	state.view = { kind: 'setup' };
	renderSidebar();

	return showSetup(view);
}

/** Setup when something is missing or there are no projects yet, otherwise the newest project. */
async function openStart() {
	const items = await openSetup();
	const newest = state.projects[0];

	// Only if the designer hasn't gone elsewhere while the check ran.
	if (newest && items.every((item) => item.ok) && state.view.kind === 'setup') openProject(newest.id);
}

flow.onScanState(async (event) => {
	state.scans.set(event.projectId, event);
	if (event.state === 'done' || event.state === 'checking') {
		state.flowLists.set(event.projectId, await flow.getFlows(event.projectId));
	}
	if (state.view.kind === 'project') render();
	else renderSidebar();
});

flow.onLoginState(async (event) => {
	const { projectId } = event;

	if (event.state === 'waiting') state.statuses.set(projectId, { state: 'waiting' });
	else if (event.state === 'timed-out') state.statuses.set(projectId, { state: 'timed-out' });
	else if (event.state === 'error') state.statuses.set(projectId, { state: 'error', message: event.message });
	else {
		// Logged in, or the window closed without a login: check what the saved session says now.
		await loadProjects();
		void checkSession(projectId);

		return;
	}
	render();
});

async function showAppInfo() {
	const info = await flow.appInfo();

	byId('version').textContent = [info.version && `v${info.version}`, info.commit].filter(Boolean).join(' · ');
}

/** @param {UpdateStatus} status */
function describeUpdate(status) {
	if (status.state === 'up-to-date') return 'Up to date';
	if (status.state === 'available') {
		return status.behind === 1 ? 'A newer version is available' : `${status.behind} updates are available`;
	}

	return status.message ?? 'Could not check for updates';
}

async function checkForUpdate() {
	const label = byId('update-status');
	const updateButton = /** @type {HTMLButtonElement} */ (byId('update'));
	const status = await flow.checkForUpdate();

	label.textContent = describeUpdate(status);
	updateButton.hidden = status.state !== 'available';
}

async function applyUpdate() {
	const label = byId('update-status');
	const updateButton = /** @type {HTMLButtonElement} */ (byId('update'));

	updateButton.disabled = true;
	label.textContent = 'Updating…';

	// On success the app restarts, so only a failure comes back here.
	const result = await flow.applyUpdate();

	label.textContent = result.ok ? 'Up to date' : (result.message ?? 'The update failed.');
	updateButton.disabled = false;
	updateButton.hidden = result.ok;
}

byId('update').addEventListener('click', () => void applyUpdate());
byId('add-project').addEventListener('click', () => openForm(null));
byId('show-setup').addEventListener('click', () => void openSetup());

void showAppInfo();
void checkForUpdate();
setInterval(() => void checkForUpdate(), updateCheckMs);
await loadProjects();
await openStart();
