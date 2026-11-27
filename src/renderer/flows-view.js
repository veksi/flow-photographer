import { button, el } from './dom.js';
import { flow as bridge } from './flow.js';
import { timeAgo } from './projects-view.js';

/** @typedef {import('./flow.js').Project} Project */
/** @typedef {import('./flow.js').FlowList} FlowList */
/** @typedef {import('./flow.js').Flow} Flow */
/** @typedef {import('./flow.js').FlowEdit} FlowEdit */
/** @typedef {import('./flow.js').Access} Access */
/** @typedef {import('./flow.js').ScanEvent} ScanEvent */

/** @type {Record<Access, string>} */
const accessLabels = { 'logged-in': 'Logged in', 'logged-out': 'Logged out', unknown: 'Not sure' };

/**
 * The editor's form of a flow list: what `saveFlows` takes.
 *
 * @param {Flow[]} flows
 * @returns {FlowEdit[]}
 */
export const toEdits = (flows) =>
	flows.map((flow) => ({
		id: flow.id,
		name: flow.name,
		start: flow.start,
		access: flow.access,
		screens: flow.screens.map((screen) => ({ id: screen.id, name: screen.name, kind: screen.kind })),
	}));

/**
 * @typedef {object} FlowsActions
 * @property {() => void} scan
 * @property {() => void} cancelScan
 * @property {(flowId: string | null) => void} editFlow
 * @property {(edits: FlowEdit[]) => Promise<void>} save
 * @property {(flowId: string, open: boolean) => void} toggle
 */

/**
 * The Flows card on the project view.
 *
 * @param {Project} project
 * @param {FlowList | undefined} list
 * @param {ScanEvent | undefined} scan
 * @param {Set<string>} openFlows Flow ids shown expanded.
 * @param {FlowsActions} actions
 */
export function flowsCard(project, list, scan, openFlows, actions) {
	const card = el('section', 'card');
	const head = el('div', 'card-head');
	const scanning = scan?.state === 'scanning' || scan?.state === 'checking';
	const scanButton = button(list?.scannedAt ? 'Scan again' : 'Scan project', actions.scan, 'ghost');

	scanButton.disabled = scanning || !project.appRepo;
	head.append(el('h2', undefined, 'Flows'), scanButton);
	card.append(head);

	const status = el('p', 'muted');

	status.setAttribute('aria-live', 'polite');
	if (scanning) {
		const row = el('div', 'actions');

		status.textContent = scan?.message ?? 'Scanning…';
		row.append(status, button('Cancel', actions.cancelScan, 'link'));
		card.append(row);
	} else {
		if (scan?.state === 'failed') {
			status.className = 'lead bad';
			status.textContent = scan.message ?? 'The scan failed.';
		} else if (scan?.state === 'done' || scan?.state === 'cancelled') {
			status.textContent = scan.state === 'done' ? (scan.message ?? 'Scan finished.') : 'Scan cancelled.';
		} else if (!project.appRepo) {
			status.textContent = 'Add the app repo to the project (Edit) to scan it for flows.';
		} else if (list?.scannedAt) {
			status.textContent = `Scanned ${timeAgo(list.scannedAt)}.`;
		}
		if (status.textContent) card.append(status);
	}

	if (!list) {
		card.append(el('p', 'muted', 'Loading flows…'));

		return card;
	}
	if (!list.flows.length) {
		card.append(
			el(
				'p',
				'muted',
				'No flows yet. Scan the project to have Claude suggest them from the app repo, or add one yourself.'
			)
		);
	}

	const items = el('div', 'flows');

	for (const flow of list.flows) items.append(flowItem(flow, list, openFlows.has(flow.id), actions));
	card.append(
		items,
		button('Add flow', () => actions.editFlow(null), 'ghost')
	);

	return card;
}

/**
 * @param {Flow} flow
 * @param {FlowList} list
 * @param {boolean} open
 * @param {FlowsActions} actions
 */
function flowItem(flow, list, open, actions) {
	const details = /** @type {HTMLDetailsElement} */ (el('details', 'flow'));
	const summary = el('summary');
	const count = flow.screens.length;

	details.open = open;
	details.addEventListener('toggle', () => actions.toggle(flow.id, details.open));
	summary.append(
		el('span', 'flow-name', flow.name),
		el('span', 'muted', flow.start),
		el('span', `chip ${flow.access}`, accessLabels[flow.access]),
		el('span', 'muted', `${count} ${count === 1 ? 'screen' : 'screens'}`)
	);
	if (flow.missing) summary.append(el('span', 'chip missing', 'Not found in last scan'));
	details.append(summary);

	const body = el('div', 'flow-body');
	const access = /** @type {HTMLSelectElement} */ (el('select'));
	const accessLabel = /** @type {HTMLLabelElement} */ (el('label', 'inline'));

	for (const [value, label] of Object.entries(accessLabels)) {
		const option = /** @type {HTMLOptionElement} */ (el('option', undefined, label));

		option.value = value;
		access.append(option);
	}
	access.value = flow.access;
	access.addEventListener('change', () => {
		const edits = toEdits(list.flows).map((edit) =>
			edit.id === flow.id ? { ...edit, access: /** @type {Access} */ (access.value) } : edit
		);

		void actions.save(edits);
	});
	accessLabel.append('Starts ', access);

	const screens = el('ol', 'screens');

	for (const screen of flow.screens) {
		const row = el('li');

		row.append(el('span', undefined, screen.name), el('span', 'muted', screen.kind === 'state' ? 'state' : 'page'));
		if (screen.missing) row.append(el('span', 'chip missing', 'Not found in last scan'));
		screens.append(row);
	}

	const buttons = el('div', 'actions');

	buttons.append(
		button('Edit', () => actions.editFlow(flow.id), 'ghost'),
		button(
			'Delete flow',
			() => {
				if (!confirm(`Delete ${flow.name}? A scan won't add it back.`)) return;
				void actions.save(toEdits(list.flows.filter((other) => other.id !== flow.id)));
			},
			'ghost danger'
		)
	);
	body.append(accessLabel, count ? screens : el('p', 'muted', 'No screens yet.'), buttons);
	details.append(body);

	return details;
}

/**
 * The flow editor: name, start path, access, and its screens in order.
 *
 * @param {HTMLElement} container
 * @param {Project} project
 * @param {FlowList} list
 * @param {string | null} flowId null adds a new flow.
 * @param {{ saved: (list: FlowList) => void, cancel: () => void }} done
 */
export function showFlowEditor(container, project, list, flowId, done) {
	const existing = flowId ? list.flows.find((flow) => flow.id === flowId) : undefined;
	/** @type {FlowEdit} */
	const draft = existing
		? (toEdits([existing])[0] ?? { name: '', start: '/', access: 'unknown', screens: [] })
		: { name: '', start: '/', access: 'unknown', screens: [] };
	const card = el('section', 'card');
	const form = /** @type {HTMLFormElement} */ (el('form', 'form'));
	const formError = el('p', 'field-error');
	/** @type {Map<string, HTMLElement>} */
	const errorSlots = new Map();

	/**
	 * @param {string} key
	 * @param {HTMLElement} wrap
	 */
	function errorSlot(key, wrap) {
		const slot = el('p', 'field-error');

		slot.hidden = true;
		errorSlots.set(key, slot);
		wrap.append(slot);
	}

	/**
	 * @param {string} label
	 * @param {HTMLElement} control
	 * @param {string} key
	 */
	function field(label, control, key) {
		const wrap = el('div', 'field');
		const labelNode = /** @type {HTMLLabelElement} */ (el('label', undefined, label));

		control.id = `flow-${key}`;
		labelNode.htmlFor = control.id;
		wrap.append(labelNode, control);
		errorSlot(key, wrap);
		form.append(wrap);
	}

	const name = /** @type {HTMLInputElement} */ (el('input'));
	const start = /** @type {HTMLInputElement} */ (el('input'));
	const access = /** @type {HTMLSelectElement} */ (el('select'));

	name.value = draft.name;
	start.value = draft.start;
	start.placeholder = '/offers/new';
	for (const [value, label] of Object.entries(accessLabels)) {
		const option = /** @type {HTMLOptionElement} */ (el('option', undefined, label));

		option.value = value;
		access.append(option);
	}
	access.value = draft.access;
	field('Name', name, 'name');
	field('Starts at (path)', start, 'start');
	field('Login', access, 'access');

	const screensWrap = el('div', 'field');
	const screenList = el('ol', 'screen-editor');

	screensWrap.append(el('span', 'label', 'Screens, in order'), screenList);
	form.append(screensWrap);

	/** @type {{ id?: string, name: HTMLInputElement, kind: HTMLSelectElement, row: HTMLElement }[]} */
	let rows = [];

	function renderRows() {
		screenList.replaceChildren(
			...rows.map((row, index) => {
				const move = (/** @type {number} */ by) => {
					const target = index + by;

					if (target < 0 || target >= rows.length) return;
					[rows[index], rows[target]] = /** @type {[typeof row, typeof row]} */ ([rows[target], rows[index]]);
					renderRows();
				};
				const up = button('↑', () => move(-1), 'ghost small');
				const down = button('↓', () => move(1), 'ghost small');
				const remove = button(
					'✕',
					() => {
						rows = rows.filter((other) => other !== row);
						renderRows();
					},
					'ghost small'
				);

				up.setAttribute('aria-label', 'Move up');
				down.setAttribute('aria-label', 'Move down');
				remove.setAttribute('aria-label', 'Remove screen');
				up.disabled = index === 0;
				down.disabled = index === rows.length - 1;
				row.row.replaceChildren(row.name, row.kind, up, down, remove);

				return row.row;
			})
		);
	}

	/** @param {{ id?: string, name: string, kind: 'page' | 'state' }} screen */
	function addRow(screen) {
		const input = /** @type {HTMLInputElement} */ (el('input'));
		const kind = /** @type {HTMLSelectElement} */ (el('select'));

		input.value = screen.name;
		input.placeholder = 'Screen name';
		input.setAttribute('aria-label', 'Screen name');
		kind.setAttribute('aria-label', 'Page or state');
		for (const value of ['page', 'state']) {
			const option = /** @type {HTMLOptionElement} */ (el('option', undefined, value === 'page' ? 'Page' : 'State'));

			option.value = value;
			kind.append(option);
		}
		kind.value = screen.kind;
		rows.push({ ...(screen.id && { id: screen.id }), name: input, kind, row: el('li', 'screen-row') });
	}

	for (const screen of draft.screens) addRow(screen);
	renderRows();
	form.append(
		button(
			'Add screen',
			() => {
				addRow({ name: '', kind: 'page' });
				renderRows();
				rows.at(-1)?.name.focus();
			},
			'ghost'
		)
	);

	const actionsRow = el('div', 'actions');
	const save = /** @type {HTMLButtonElement} */ (el('button', 'btn', 'Save'));

	save.type = 'submit';
	formError.hidden = true;
	actionsRow.append(save, button('Cancel', done.cancel, 'ghost'));
	form.append(formError, actionsRow);
	form.addEventListener('submit', async (event) => {
		event.preventDefault();
		save.disabled = true;
		for (const slot of errorSlots.values()) slot.hidden = true;
		formError.hidden = true;

		/** @type {FlowEdit} */
		const edited = {
			...(existing && { id: existing.id }),
			name: name.value,
			start: start.value.trim(),
			access: /** @type {Access} */ (access.value),
			screens: rows.map((row) => ({
				...(row.id && { id: row.id }),
				name: row.name.value,
				kind: /** @type {'page' | 'state'} */ (row.kind.value),
			})),
		};
		const others = toEdits(list.flows);
		const index = existing ? others.findIndex((other) => other.id === existing.id) : others.length;
		const edits = existing ? others.map((other, i) => (i === index ? edited : other)) : [...others, edited];

		try {
			const result = await bridge.saveFlows(project.id, edits);

			if (result.ok) return done.saved(result.list);

			// Errors are keyed by position in the whole list; show this flow's.
			const prefix = `${index}.`;
			const messages = Object.entries(result.errors);

			for (const [key, message] of messages) {
				if (!key.startsWith(prefix)) continue;

				const local = key.slice(prefix.length);
				const screen = /^screens\.(\d+)\./.exec(local);
				const slot = screen ? undefined : errorSlots.get(local);

				if (slot) {
					slot.textContent = message;
					slot.hidden = false;
				} else if (screen) {
					rows[Number(screen[1])]?.name.setAttribute('aria-invalid', 'true');
					formError.textContent = 'Every screen needs a name.';
					formError.hidden = false;
				}
			}
			if (formError.hidden && ![...errorSlots.values()].some((slot) => !slot.hidden)) {
				formError.textContent = messages[0]?.[1] ?? "The flows couldn't be saved.";
				formError.hidden = false;
			}
		} catch (error) {
			formError.textContent = error instanceof Error ? error.message : String(error);
			formError.hidden = false;
		}
		save.disabled = false;
	});

	card.append(el('h1', undefined, existing ? `Edit ${existing.name}` : `Add a flow to ${project.name}`), form);
	container.replaceChildren(card);
	name.focus();
}
