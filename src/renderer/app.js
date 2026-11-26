/**
 * The window. It reaches the Mac only through `window.flow` (see `src/main/preload.cjs`), and
 * shows every value with textContent, never as markup.
 */

/** @typedef {import('../main/setup-check.js').SetupItem} SetupItem */
/** @typedef {import('../main/updater.js').UpdateStatus} UpdateStatus */

/**
 * @type {{
 *   appInfo: () => Promise<{ name: string, version: string, commit: string, branch: string }>,
 *   checkSetup: () => Promise<SetupItem[]>,
 *   checkForUpdate: () => Promise<UpdateStatus>,
 *   applyUpdate: () => Promise<{ ok: boolean, updated: boolean, message?: string }>,
 * }}
 */
// @ts-expect-error Added by the preload script.
const flow = window.flow;

/** How often to look for a newer version while the app is open. */
const updateCheckMs = 30 * 60 * 1000;

const byId = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

/**
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 */
function el(tag, className, text) {
	const node = document.createElement(tag);

	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;

	return node;
}

async function showAppInfo() {
	const info = await flow.appInfo();

	byId('version').textContent = [info.version && `v${info.version}`, info.commit].filter(Boolean).join(' · ');
}

async function runSetupCheck() {
	const lead = byId('setup-lead');
	const list = byId('checks');
	const button = /** @type {HTMLButtonElement} */ (byId('recheck'));

	button.disabled = true;
	lead.className = 'lead';
	lead.textContent = 'Checking this Mac…';

	const items = await flow.checkSetup();
	const missing = items.filter((item) => !item.ok);

	list.replaceChildren(
		...items.map((item) => {
			const row = el('li', `check ${item.ok ? 'ok' : 'bad'}`);

			row.append(
				el('span', 'mark', item.ok ? '✓' : '✕'),
				el('span', 'label', item.name),
				el('span', 'detail', item.detail)
			);
			if (!item.ok && item.fix) row.append(el('span', 'fix', item.fix));

			return row;
		})
	);
	lead.className = missing.length ? 'lead bad' : 'lead ok';
	lead.textContent = missing.length
		? `${missing.length === 1 ? 'One thing is' : `${missing.length} things are`} missing. Fix ${missing.length === 1 ? 'it' : 'them'}, then press Check again.`
		: 'This Mac has everything the app needs.';
	button.disabled = false;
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
	const button = /** @type {HTMLButtonElement} */ (byId('update'));
	const status = await flow.checkForUpdate();

	label.textContent = describeUpdate(status);
	button.hidden = status.state !== 'available';
}

async function applyUpdate() {
	const label = byId('update-status');
	const button = /** @type {HTMLButtonElement} */ (byId('update'));

	button.disabled = true;
	label.textContent = 'Updating…';

	// On success the app restarts, so only a failure comes back here.
	const result = await flow.applyUpdate();

	label.textContent = result.ok ? 'Up to date' : (result.message ?? 'The update failed.');
	button.disabled = false;
	button.hidden = result.ok;
}

byId('recheck').addEventListener('click', () => void runSetupCheck());
byId('update').addEventListener('click', () => void applyUpdate());

void showAppInfo();
void runSetupCheck();
void checkForUpdate();
setInterval(() => void checkForUpdate(), updateCheckMs);
