/** Small DOM helpers. Text always goes in with textContent, never as markup. */

export const byId = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

/**
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 */
export function el(tag, className, text) {
	const node = document.createElement(tag);

	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;

	return node;
}

/**
 * @param {string} label
 * @param {() => void} onClick
 * @param {string} [className] e.g. `ghost` or `link`.
 */
export function button(label, onClick, className) {
	const node = /** @type {HTMLButtonElement} */ (el('button', className ? `btn ${className}` : 'btn', label));

	node.type = 'button';
	node.addEventListener('click', onClick);

	return node;
}
