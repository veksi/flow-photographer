import { button, el } from './dom.js';
import { flow } from './flow.js';

/** @typedef {import('./flow.js').SetupItem} SetupItem */

/**
 * The setup check card: what this Mac has and what is missing, with a way to fix what the app can
 * fix itself (downloading the browser for logging in).
 *
 * @param {HTMLElement} container
 * @returns {Promise<SetupItem[]>}
 */
export async function showSetup(container) {
	const card = el('section', 'card');
	const head = el('div', 'card-head');
	const lead = el('p', 'lead', 'Checking this Mac…');
	const list = el('ul', 'checks');
	const recheck = button('Check again', () => void run(), 'ghost');

	lead.setAttribute('aria-live', 'polite');
	head.append(el('h1', undefined, 'Setup check'), recheck);
	card.append(head, lead, list);
	container.replaceChildren(card);

	async function run() {
		recheck.disabled = true;
		lead.className = 'lead';
		lead.textContent = 'Checking this Mac…';

		const items = await flow.checkSetup();
		const missing = items.filter((item) => !item.ok);

		list.replaceChildren(...items.map((item) => row(item, () => void run())));
		lead.className = missing.length ? 'lead bad' : 'lead ok';
		lead.textContent = missing.length
			? `${missing.length === 1 ? 'One thing is' : `${missing.length} things are`} missing. Fix ${missing.length === 1 ? 'it' : 'them'}, then press Check again.`
			: 'This Mac has everything the app needs.';
		recheck.disabled = false;

		return items;
	}

	return run();
}

/**
 * @param {SetupItem} item
 * @param {() => void} rerun
 */
function row(item, rerun) {
	const node = el('li', `check ${item.ok ? 'ok' : 'bad'}`);

	node.append(
		el('span', 'mark', item.ok ? '✓' : '✕'),
		el('span', 'label', item.name),
		el('span', 'detail', item.detail)
	);
	if (!item.ok && item.fix) node.append(el('span', 'fix', item.fix));
	if (!item.ok && item.action === 'install-browser') {
		const status = el('span', 'fix');
		const install = button('Install', async () => {
			install.disabled = true;
			status.textContent = 'Downloading Chromium (about 150 MB)…';

			const result = await flow.installBrowser();

			if (result.ok) rerun();
			else {
				status.textContent = result.message ?? 'The download failed.';
				install.disabled = false;
			}
		});

		install.classList.add('fix');
		node.append(install, status);
	}

	return node;
}
