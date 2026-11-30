import type { Locator, Page } from 'playwright-core';
import type { Detector, Target } from '../../shared/types.ts';
import { isLoginPage, probeLoginFields } from '../login-page.ts';
import { maskString } from './mask.ts';

/**
 * What Claude sees of a page: a short list of the headings, links, fields and buttons, each with a
 * ref (`e1`, `e2`, …), and the ways to find that element again later (its candidates). The outline
 * never holds the value of a password or one-time-code field, and the text detectors run over the
 * text before it goes out.
 */

export interface OutlineItem {
	ref: string;
	/** heading, link, button, textbox, combobox, checkbox, radio, or the element's role attribute. */
	role: string;
	name: string;
	/** Headings. */
	level?: number;
	/** Never for a secret field. */
	value?: string;
	/** Selects. */
	options?: string[];
	/** A password or one-time-code field. */
	secret: boolean;
	/** A submit control of a form. */
	submit: boolean;
	inForm: boolean;
	/** `input type=file`. */
	file: boolean;
	/** Test id, role + name, text, in that order, only those that apply. */
	candidates: Target[];
}

/** At most this many elements are listed. */
const maxItems = 400;

/** Where the page keeps the elements of the last outline, by position (`e1` is index 0). */
const refsKey = 'flow-photographer.refs';

/**
 * Runs inside the page (its source is sent there), so it must not use anything outside its own
 * body. Makes the test for password and one-time-code fields, the way `probeLoginFields`
 * (login-page.ts) and the masking see them: a password input, one marked as a one-time code, one
 * box per digit, or a short numeric field among few others. Worked out once per document or
 * shadow root.
 */
function makeIsSecret(): (field: Element) => boolean {
	const textTypes = ['', 'text', 'search', 'tel', 'url', 'email', 'number', 'password'];
	const codes = new Map<Node, Set<Element>>();

	return (field) => {
		if (field.localName !== 'input') return false;

		if ((field as HTMLInputElement).type === 'password') return true;

		const root = field.getRootNode();
		let found = codes.get(root);

		if (!found) {
			found = new Set();

			const inputs = [...(root as Document | ShadowRoot).querySelectorAll('input')].filter((input) =>
				input.checkVisibility()
			);
			const textLike = inputs.filter((input) => textTypes.includes(input.type));
			const digitBoxes = textLike.filter((input) => input.maxLength === 1);

			for (const input of inputs) {
				const numeric = input.inputMode === 'numeric' || input.type === 'number';
				const marked = input.autocomplete.split(/\s+/).includes('one-time-code');
				const short = numeric && input.maxLength >= 4 && input.maxLength <= 8 && textLike.length <= 3;

				if (marked || short) found.add(input);
			}

			if (digitBoxes.length >= 4 && digitBoxes.length <= 8) for (const input of digitBoxes) found.add(input);

			codes.set(root, found);
		}

		return found.has(field);
	};
}

/**
 * Runs inside the page (its source is sent there, with `makeIsSecret`), so it must not use
 * anything outside its own body. Lists the visible elements in document order, through open shadow
 * roots, and keeps them under a symbol on `window` so a ref can be turned into an element later.
 */
function readPage(
	makeSecretTest: () => (field: Element) => boolean,
	arg: { limit: number; key: string }
): Array<Omit<OutlineItem, 'ref'>> {
	const isSecret = makeSecretTest();
	const space = (text: string) => text.replace(/\s+/g, ' ').trim();
	const notText = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT']);
	// Elements with a role attribute that are worth listing.
	const explicit = new Set([
		'button',
		'link',
		'checkbox',
		'radio',
		'switch',
		'tab',
		'menuitem',
		'menuitemcheckbox',
		'menuitemradio',
		'option',
		'textbox',
		'searchbox',
		'combobox',
		'slider',
		'spinbutton',
		'heading',
	]);
	const contentRoles = new Set([
		'button',
		'link',
		'heading',
		'tab',
		'menuitem',
		'menuitemcheckbox',
		'menuitemradio',
		'option',
		'checkbox',
		'radio',
		'switch',
	]);
	const selector = 'h1,h2,h3,h4,h5,h6,a[href],area[href],button,select,textarea,input,[role]';
	const textOf = (node: Node, skip: Element | null): string => {
		if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? '';

		if (node.nodeType !== Node.ELEMENT_NODE) return '';

		const element = node as Element;

		if (element === skip || notText.has(element.tagName) || element.getAttribute('aria-hidden') === 'true') return '';

		if (!element.checkVisibility({ visibilityProperty: true })) return '';

		if (element.localName === 'img') return element.getAttribute('alt') ?? '';

		let text = '';

		for (const child of element.childNodes) text += textOf(child, skip);

		return getComputedStyle(element).display.startsWith('inline') ? text : ` ${text} `;
	};
	const isControl = (element: Element) => ['input', 'textarea', 'select'].includes(element.localName);
	const inputType = (element: Element) => (element.localName === 'input' ? (element as HTMLInputElement).type : '');
	/** The role to show, and the role a browser's accessibility tree gives it (null when it has none). */
	const roleOf = (element: HTMLElement): { role: string; aria: string | null } | null => {
		const given = (element.getAttribute('role') ?? '').trim().split(/\s+/)[0] ?? '';

		if (explicit.has(given)) return { role: given, aria: given };

		const tag = element.localName;

		if (/^h[1-6]$/.test(tag)) return { role: 'heading', aria: 'heading' };

		if (tag === 'a' || tag === 'area') return { role: 'link', aria: 'link' };

		if (tag === 'button') return { role: 'button', aria: 'button' };

		if (tag === 'textarea') return { role: 'textbox', aria: 'textbox' };

		if (tag === 'select') {
			const select = element as HTMLSelectElement;
			const role = select.multiple || select.size > 1 ? 'listbox' : 'combobox';

			return { role, aria: role };
		}

		if (tag !== 'input') return null;

		const type = inputType(element);

		if (type === 'hidden') return null;

		if (['button', 'submit', 'reset', 'image'].includes(type)) return { role: 'button', aria: 'button' };

		if (type === 'checkbox' || type === 'radio') return { role: type, aria: type };

		if (type === 'range') return { role: 'slider', aria: 'slider' };

		if (type === 'number') return { role: 'spinbutton', aria: 'spinbutton' };

		if (type === 'file') return { role: 'file', aria: null };

		if (type === 'search') return { role: 'searchbox', aria: element.hasAttribute('list') ? 'combobox' : 'searchbox' };

		if (['', 'text', 'email', 'tel', 'url'].includes(type)) {
			return { role: 'textbox', aria: element.hasAttribute('list') ? 'combobox' : 'textbox' };
		}

		// Password, date, color and the like: shown as a text box, but a browser gives them no role.
		return { role: 'textbox', aria: null };
	};
	const nameOf = (element: HTMLElement, role: string): string => {
		const ids = (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);

		if (ids.length) {
			const root = element.getRootNode() as Document | ShadowRoot;
			const named = space(
				ids.map((id) => textOf(root.getElementById(id) ?? document.createTextNode(''), null)).join(' ')
			);

			if (named) return named;
		}

		const label = space(element.getAttribute('aria-label') ?? '');

		if (label) return label;

		const labels = [...((element as HTMLInputElement).labels ?? [])];
		const labelled = space(labels.map((item) => textOf(item, element)).join(' '));

		if (labelled) return labelled;

		const type = inputType(element);

		if (['button', 'submit', 'reset'].includes(type)) {
			const value = (element as HTMLInputElement).value;

			return space(value || { submit: 'Submit', reset: 'Reset', button: '' }[type as 'submit' | 'reset' | 'button']);
		}

		if (type === 'image') return space(element.getAttribute('alt') ?? '');

		if (!isControl(element) && contentRoles.has(role)) {
			const content = space(textOf(element, null));

			if (content) return content;
		}

		return space(element.getAttribute('title') ?? element.getAttribute('placeholder') ?? '');
	};
	const valueOf = (element: HTMLElement): string | undefined => {
		if (element.localName === 'textarea') return (element as HTMLTextAreaElement).value;

		if (element.localName === 'select') {
			const select = element as HTMLSelectElement;

			return space([...select.selectedOptions].map((option) => option.text).join(', '));
		}

		if (
			element.localName === 'input' &&
			['', 'text', 'search', 'tel', 'url', 'email', 'number'].includes(inputType(element))
		) {
			return (element as HTMLInputElement).value;
		}

		return undefined;
	};
	const elements: HTMLElement[] = [];
	const items: Array<Omit<OutlineItem, 'ref'>> = [];
	const describe = (element: HTMLElement) => {
		const found = roleOf(element);

		if (!found || !element.checkVisibility() || element.closest('[aria-hidden="true"]')) return;

		const { role, aria } = found;
		const secret = isSecret(element);
		const full = nameOf(element, role);
		const tooLong = full.length > 200;
		const name = tooLong ? `${full.slice(0, 200)}…` : full;
		const form = isControl(element) || element.localName === 'button' ? (element as HTMLInputElement).form : null;
		const type = inputType(element);
		const testId = element.getAttribute('data-testid');
		const candidates: Target[] = [];

		if (testId) candidates.push({ testId });

		if (aria && full && !tooLong) candidates.push({ role: aria, name: full });

		if (!isControl(element)) {
			const text = space(textOf(element, null));

			if (text && text.length <= 200) candidates.push({ text });
		}

		const item: Omit<OutlineItem, 'ref'> = {
			role,
			name,
			secret,
			submit:
				form !== null &&
				((element.localName === 'button' && (element as HTMLButtonElement).type === 'submit') ||
					type === 'submit' ||
					type === 'image'),
			inForm: isControl(element) || element.localName === 'button' ? form !== null : element.closest('form') !== null,
			file: type === 'file',
			candidates,
		};

		if (role === 'heading') {
			const level = Number(element.getAttribute('aria-level') ?? element.localName.slice(1));

			if (level >= 1 && level <= 6) item.level = level;
		}

		const value = secret ? undefined : valueOf(element);

		if (value !== undefined && value !== '') item.value = value.length > 200 ? `${value.slice(0, 200)}…` : value;

		if (element.localName === 'select') {
			item.options = [...(element as HTMLSelectElement).options].slice(0, 50).map((option) => space(option.text));
		}

		elements.push(element);
		items.push(item);
	};
	const walk = (root: Node) => {
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);

		for (let node = walker.nextNode(); node && elements.length < arg.limit; node = walker.nextNode()) {
			const element = node as HTMLElement;

			if (element.matches(selector)) describe(element);

			if (element.shadowRoot) walk(element.shadowRoot);
		}
	};

	walk(document);
	(window as unknown as Record<symbol, HTMLElement[]>)[Symbol.for(arg.key)] = elements;

	return items;
}

/** Lists what is on the page and remembers the elements by ref, page-side. */
export async function readOutline(page: Page): Promise<OutlineItem[]> {
	const items = (await page.evaluate(
		`(${readPage})(${makeIsSecret}, ${JSON.stringify({ limit: maxItems, key: refsKey })})`
	)) as Array<Omit<OutlineItem, 'ref'>>;

	return items.map((item, index) => ({ ref: `e${index + 1}`, ...item }));
}

const quoted = (text: string) => `"${text.replaceAll('"', "'")}"`;

/**
 * The outline as text for Claude, one line per item. The enabled text detectors run over all of
 * it (names, values, options, the address and the title) before it leaves.
 */
export function formatOutline(
	items: OutlineItem[],
	meta: { path: string; title: string; status: number },
	enabled: Detector[]
): string {
	const lines = [`Page: ${meta.path} (${meta.status})`, `Title: ${meta.title}`, ''];

	for (const item of items) {
		let line = `[${item.ref}] ${item.role} ${quoted(item.name)}`;

		if (item.level) line += ` level ${item.level}`;

		// A secret field never has a value; the item has none either.
		if (!item.secret && item.value !== undefined) line += ` value=${quoted(item.value)}`;

		if (item.options) line += ` options=[${item.options.map(quoted).join(', ')}]`;

		if (item.secret) line += ' (password or code field)';

		if (item.submit) line += ' (submits the form)';
		else if (item.inForm) line += ' (in a form)';

		if (item.file) line += ' (file picker)';

		lines.push(line);
	}

	if (items.length === 0) lines.push('Nothing is visible on this page.');

	if (items.length >= maxItems) lines.push(`The list stops at ${maxItems} elements.`);

	return maskString(lines.join('\n'), enabled).text;
}

type Role = Parameters<Page['getByRole']>[0];

/** Finds the element a target describes. Several matches are told apart by `nth`. */
export function toLocator(page: Page, target: Target): Locator {
	let locator: Locator;

	if ('testId' in target) locator = page.getByTestId(target.testId);
	else if ('role' in target) locator = page.getByRole(target.role as Role, { name: target.name, exact: true });
	else locator = page.getByText(target.text, { exact: true });

	return target.nth === undefined ? locator : locator.nth(target.nth);
}

/**
 * Finds the outline item's element again. The first candidate that matches that element and nothing
 * else wins; otherwise the first candidate that matches it among others, told apart by `nth`.
 * Null when no candidate matches it (the page changed since the outline).
 */
export async function locate(page: Page, item: OutlineItem): Promise<{ locator: Locator; target: Target } | null> {
	const index = Number(item.ref.slice(1)) - 1;
	let shared: { candidate: Target; nth: number } | null = null;

	for (const candidate of item.candidates) {
		// For each element the candidate matches: is it the outline item's element?
		const hits = await toLocator(page, candidate).evaluateAll(
			(elements, arg) =>
				elements.map(
					(element) =>
						element === (window as unknown as Record<symbol, Element[] | undefined>)[Symbol.for(arg.key)]?.[arg.index]
				),
			{ key: refsKey, index }
		);

		if (hits.length === 1 && hits[0]) return { locator: toLocator(page, candidate), target: candidate };

		const nth = hits.indexOf(true);

		if (nth >= 0 && !shared) shared = { candidate, nth };
	}

	if (!shared) return null;

	const target = { ...shared.candidate, nth: shared.nth };

	return { locator: toLocator(page, target), target };
}

export type Action = 'click' | 'fill' | 'choose' | 'enter';

/**
 * Runs inside the page (its source is sent there, with `makeIsSecret`), so it must not use
 * anything outside its own body. Looks at the element an action is about; with none given, at the
 * element that has the focus, through shadow roots and frames.
 */
function inspectElement(
	given: Element | undefined,
	makeSecretTest: () => (field: Element) => boolean
): { secret: boolean; submit: boolean; file: boolean; inForm: boolean; multiline: boolean } {
	let element: Element | null = given ?? document.activeElement;
	// Focus in a frame of another origin can't be looked into; it counts as inside a form.
	let unknown = false;

	for (let depth = 0; !given && element && depth < 10; depth++) {
		const inner = element.shadowRoot?.activeElement;

		if (inner) {
			element = inner;

			continue;
		}

		if (element.localName === 'iframe' || element.localName === 'frame') {
			const document = (element as HTMLIFrameElement).contentDocument;

			if (!document) unknown = true;
			else element = document.activeElement;
		}

		break;
	}

	const type = element?.localName === 'input' ? (element as HTMLInputElement).type : '';
	const associated = element !== null && ['input', 'button', 'select', 'textarea'].includes(element.localName);
	const form = associated ? (element as HTMLInputElement).form : (element?.closest('form') ?? null);

	return {
		secret: element !== null && makeSecretTest()(element),
		submit:
			form !== null &&
			element !== null &&
			((element.localName === 'button' && (element as HTMLButtonElement).type === 'submit') ||
				type === 'submit' ||
				type === 'image'),
		file: type === 'file',
		inForm: unknown || form !== null,
		multiline: element?.localName === 'textarea',
	};
}

/**
 * `inspectElement` with `makeIsSecret` built in, as one function Playwright can send to the page
 * for a locator (a string is only ever an expression, which has no element to look at).
 */
const inspector = new Function('element', `return (${inspectElement})(element, ${makeIsSecret});`) as (
	element: Element | void
) => ReturnType<typeof inspectElement>;

/**
 * Why an action must not happen, as one plain sentence, or null when it may. Looks at the element
 * itself, so the tools (which hold a located ref) and replay (which holds `toLocator(target)`) share
 * it. `element` is null for `enter`, which looks at the focused element.
 */
export async function actionRefusal(
	page: Page,
	element: Locator | null,
	action: Action,
	rules: { testAddress: string; allowFormSubmit: boolean }
): Promise<string | null> {
	const facts = element
		? await element.evaluate(inspector, undefined, { timeout: 5000 })
		: await page.evaluate(inspector);

	if (action === 'fill' && facts.secret) {
		return 'That is a password or one-time-code field. The app never types into those.';
	}

	if (action === 'click' || action === 'enter') {
		const fields = await page.evaluate(probeLoginFields);

		if (isLoginPage({ url: page.url(), ...fields }, rules.testAddress)) {
			return 'This is a login page. The app never logs in: the designer does that themselves.';
		}
	}

	const submits = action === 'click' ? facts.submit : action === 'enter' && facts.inForm && !facts.multiline;

	if (submits && !rules.allowFormSubmit) {
		return 'Submitting forms is off for this project. The designer can turn on "Claude may submit forms" per project.';
	}

	if (action === 'click' && facts.file) return 'File pickers are never opened.';

	return null;
}
