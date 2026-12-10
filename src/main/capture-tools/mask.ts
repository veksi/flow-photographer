import type { Page } from 'playwright-core';
import { detectors } from '../../shared/types.ts';
import type { Detector, MaskReport, Masking } from '../../shared/types.ts';

/**
 * Covering personal data before a screenshot: text, field values and a few attributes that match
 * a detector or a chosen selector are replaced by bullets, and put back afterwards.
 */

/**
 * Replaces every match of the enabled detectors by `•` repeated to the same length, in the order
 * card, IBAN, email, phone. Runs inside the page too (its source is sent there), so it must not
 * use anything outside its own body.
 */
export function maskString(
	text: string,
	enabled: Detector[]
): { text: string; counts: Partial<Record<Detector, number>> } {
	const counts: Partial<Record<Detector, number>> = {};
	const cover = (detector: Detector, match: string) => {
		counts[detector] = (counts[detector] ?? 0) + 1;

		return '•'.repeat(match.length);
	};
	const passesLuhn = (digits: string) => {
		let sum = 0;
		let double = false;

		for (let index = digits.length - 1; index >= 0; index--) {
			let digit = Number(digits[index]);

			if (double) {
				digit *= 2;

				if (digit > 9) digit -= 9;
			}

			sum += digit;
			double = !double;
		}

		return sum % 10 === 0;
	};
	const countOf = (match: string, pattern: RegExp) => (match.match(pattern) ?? []).length;
	const rules: Record<Detector, (value: string) => string> = {
		card: (value) =>
			value.replace(/(?<!\d)\d{4}([ -]?)\d{4}\1\d{4}\1\d{4}(?!\d)/g, (match) =>
				passesLuhn(match.replace(/\D/g, '')) ? cover('card', match) : match
			),
		iban: (value) =>
			value.replace(
				/\b[A-Z]{2}\d{2}(?:[A-Z0-9]{11,30}|(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,3})?)(?![A-Za-z0-9])/g,
				(match) => {
					const rest = countOf(match, /[A-Z0-9]/g) - 4;

					return rest >= 11 && rest <= 30 ? cover('iban', match) : match;
				}
			),
		email: (value) =>
			value.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (match) => cover('email', match)),
		phone: (value) =>
			// Digits with one separator between groups, and a group may sit in parentheses: `+44 (0)20 7946 0958`.
			// A time after the digits (`01.12.2026 10:30`) is not part of a number.
			value.replace(/(?<![\w+])[+0](?:(?:[ \-./]?\(?|\)[ \-./]?)\d)+(?![:\d])/g, (match) =>
				countOf(match, /\d/g) >= 9 ? cover('phone', match) : match
			),
	};
	let result = text;

	for (const detector of ['card', 'iban', 'email', 'phone'] as const) {
		if (enabled.includes(detector)) result = rules[detector](result);
	}

	return { text: result, counts };
}

/**
 * Runs inside the page (its source is sent there), so it must not use anything outside its own
 * body. Makes the test for secret fields, shared by the masking and the outline (`outline.ts`) so
 * they can't disagree: a password input, one marked `current-password`, `new-password` or
 * `one-time-code` (a revealed password is a text input), one box per digit (4 to 8 of them), or a
 * text-like field of 4 to 8 characters among few others (at most 3 in its form) that is numeric or
 * named like a code. The code rules are worked out once per document or shadow root.
 * `probeLoginFields` (login-page.ts) holds a copy of the code rules for the login check; keep them in step.
 */
export function makeIsSecret(): (field: Element) => boolean {
	const textTypes = ['', 'text', 'search', 'tel', 'url', 'email', 'number', 'password'];
	const secretTokens = ['current-password', 'new-password', 'one-time-code'];
	const codeWords = /otp|one.?time|\bcode\b|\bpin\b|token|2fa|mfa|totp|verif|\[0-9\]|\\d/i;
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
			// The fields around it: those of its form, or of the whole page when it has none.
			const fieldsAround = (input: HTMLInputElement) =>
				input.form ? textLike.filter((other) => other.form === input.form).length : textLike.length;

			for (const input of inputs) {
				const numeric = input.inputMode === 'numeric' || input.type === 'number';
				// From the attribute: the element's `autocomplete` is empty when the tokens aren't a valid list.
				const tokens = (input.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/);
				const marked = tokens.some((token) => secretTokens.includes(token));
				const named = ['name', 'id', 'placeholder', 'aria-label', 'pattern'].some((attribute) =>
					codeWords.test(input.getAttribute(attribute) ?? '')
				);
				const short =
					textTypes.includes(input.type) &&
					input.maxLength >= 4 &&
					input.maxLength <= 8 &&
					(numeric || named) &&
					fieldsAround(input) <= 3;

				if (marked || short) found.add(input);
			}

			if (digitBoxes.length >= 4 && digitBoxes.length <= 8) for (const input of digitBoxes) found.add(input);

			codes.set(root, found);
		}

		return found.has(field);
	};
}

/**
 * Runs inside the page (its source is sent there, with `maskString` and `makeIsSecret`), so it must not
 * use anything outside its own body. Walks the page's text nodes, field values and the `title`, `aria-label`,
 * `placeholder` and `alt` attributes, through open shadow roots and same-origin frames. Elements
 * matching a selector are covered whole. Every change is kept as an undo function under a symbol
 * on `window`; calling it again first puts the page back.
 */
function applyMask(
	arg: { detectors: Detector[]; selectors: string[]; hidden: string | null },
	mask: (text: string, enabled: Detector[]) => { text: string; counts: Partial<Record<Detector, number>> },
	makeSecretTest: () => (field: Element) => boolean
): MaskReport {
	const isSecret = makeSecretTest();
	const key = Symbol.for('flow-photographer.mask');
	const record = window as unknown as Record<symbol, Array<() => void> | undefined>;

	for (const undo of (record[key] ?? []).reverse()) {
		try {
			undo();
		} catch {
			// The node is gone.
		}
	}

	const undos: Array<() => void> = [];

	record[key] = undos;

	const report: MaskReport = {
		counts: { card: 0, iban: 0, email: 0, phone: 0, secret: 0 },
		selectors: {},
		invalid: [],
		areas: [],
	};
	const attributes = ['title', 'aria-label', 'placeholder', 'alt'];
	const textTypes = new Set(['', 'text', 'search', 'tel', 'url', 'email']);
	const notText = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA']);
	const picture = new Set(['img', 'picture', 'video', 'canvas', 'svg', 'iframe', 'frame', 'object', 'embed']);
	const bullets = (text: string) => text.replace(/\S/g, '•');
	// Extra text to hide wherever it is: a pattern the caller gives, apart from the detectors and not counted in the report.
	const hidden = arg.hidden === null ? null : new RegExp(arg.hidden, 'g');
	const hide = (text: string, force: boolean) => {
		if (force) return bullets(text);

		const result = mask(text, arg.detectors);

		for (const [detector, count] of Object.entries(result.counts)) {
			report.counts[detector as Detector] += count;
		}

		return hidden ? result.text.replace(hidden, (match) => '•'.repeat(match.length)) : result.text;
	};
	const addArea = (rect: DOMRect, view: Window | null) => {
		let x = rect.left;
		let y = rect.top;
		let current = view;

		// Into page coordinates: each frame adds its own scroll and where it sits in its parent.
		for (let depth = 0; current && depth < 10; depth++) {
			x += current.scrollX;
			y += current.scrollY;

			const frame: Element | null = current.frameElement;

			if (!frame) break;

			const frameRect = frame.getBoundingClientRect();

			x += frameRect.left + frame.clientLeft;
			y += frameRect.top + frame.clientTop;
			current = current.parent;
		}

		if (rect.width > 0 && rect.height > 0 && report.areas.length < 500) {
			report.areas.push({ x, y, width: rect.width, height: rect.height });
		}
	};
	const addElementArea = (element: Element) =>
		addArea(element.getBoundingClientRect(), element.ownerDocument.defaultView);
	const blank = (element: HTMLElement) => {
		const original = element.getAttribute('style');

		element.style.visibility = 'hidden';
		undos.push(() => {
			if (original === null) element.removeAttribute('style');
			else element.setAttribute('style', original);
		});
	};
	const hideText = (node: Text, force: boolean) => {
		const original = node.data;

		if (!/\S/.test(original)) return;

		const next = hide(original, force);

		if (next === original) return;

		node.data = next;
		undos.push(() => {
			node.data = original;
		});

		if (!force) {
			const range = node.ownerDocument.createRange();

			range.selectNodeContents(node);
			addArea(range.getBoundingClientRect(), node.ownerDocument.defaultView);
		}
	};
	const hideValue = (field: HTMLInputElement | HTMLTextAreaElement, force: boolean) => {
		const type = field.localName === 'input' ? (field as HTMLInputElement).type : '';
		const secret = isSecret(field);

		if (!field.value || type === 'hidden' || type === 'file') return;

		if (secret && type !== 'password' && !textTypes.has(type)) {
			// A number field can't hold bullets.
			blank(field);
			report.counts.secret++;

			return;
		}

		if (!secret && !force && field.localName === 'input' && !textTypes.has(type)) return;

		const original = field.value;
		const next = secret ? bullets(original) : hide(original, force);

		if (next === original) return;

		if (secret) report.counts.secret++;

		field.value = next;
		undos.push(() => {
			field.value = original;
		});

		if (!force) addElementArea(field);
	};
	const process = (node: Node, force: boolean) => {
		if (node.nodeType === Node.TEXT_NODE) {
			const parent = node.parentElement;

			if (!parent || !notText.has(parent.tagName)) hideText(node as Text, force);

			return;
		}

		if (node.nodeType !== Node.ELEMENT_NODE) return;

		const element = node as Element;

		if (force) {
			const type = element.localName === 'input' ? (element as HTMLInputElement).type : null;
			// Pictures and fields that are not text can't be covered with bullets, so they are hidden.
			const notBullets =
				picture.has(element.localName) || (type !== null && type !== 'password' && !textTypes.has(type));

			if (notBullets) {
				blank(element as HTMLElement);

				return;
			}
		}

		for (const name of attributes) {
			const original = element.getAttribute(name);

			if (original === null) continue;

			const next = hide(original, force);

			if (next === original) continue;

			element.setAttribute(name, next);
			undos.push(() => element.setAttribute(name, original));

			if (name === 'placeholder' && !force) addElementArea(element);
		}

		if (element.localName === 'input' || element.localName === 'textarea') {
			hideValue(element as HTMLInputElement | HTMLTextAreaElement, force);
		}

		if (element.shadowRoot) visit(element.shadowRoot, force);

		if (element.localName === 'iframe' || element.localName === 'frame') {
			try {
				const inner = (element as HTMLIFrameElement).contentDocument;

				if (inner) visit(inner, force);
			} catch {
				// A frame from another origin is left alone.
			}
		}
	};
	const visit = (root: Node, force: boolean) => {
		const document = root.ownerDocument ?? (root as Document);
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);

		for (let node = walker.nextNode(); node; node = walker.nextNode()) process(node, force);
	};

	// Every place a selector can match: the document, each open shadow root and each same-origin frame.
	const roots: Array<Document | ShadowRoot> = [document];

	for (let index = 0; index < roots.length; index++) {
		for (const element of roots[index]?.querySelectorAll('*') ?? []) {
			if (element.shadowRoot) roots.push(element.shadowRoot);

			if (element.localName === 'iframe' || element.localName === 'frame') {
				try {
					const inner = (element as HTMLIFrameElement).contentDocument;

					if (inner) roots.push(inner);
				} catch {
					// Another origin.
				}
			}
		}
	}

	for (const selector of arg.selectors) {
		let hits = 0;

		for (const root of roots) {
			let found: Element[];

			try {
				found = [...root.querySelectorAll(selector)];
			} catch {
				if (!report.invalid.includes(selector)) report.invalid.push(selector);

				hits = -1;
				break;
			}

			hits += found.length;

			for (const element of found) {
				addElementArea(element);
				process(element, true);
				visit(element, true);
			}
		}

		if (hits >= 0) report.selectors[selector] = hits;
	}

	visit(document, false);

	return report;
}

/** Runs inside the page: puts back everything `applyMask` changed. */
function restore(): void {
	const key = Symbol.for('flow-photographer.mask');
	const record = window as unknown as Record<symbol, Array<() => void> | undefined>;
	const undos = record[key];

	if (!undos) return;

	delete record[key];

	for (const undo of undos.reverse()) {
		try {
			undo();
		} catch {
			// The node is gone.
		}
	}
}

/**
 * Covers personal data on the page, and says what it covered. Put it back with `unmaskPage`. `hidden` is the source of
 * a pattern whose matches are covered too, with or without the project's masking.
 */
export function maskPage(page: Page, masking: Masking, hidden: string | null = null): Promise<MaskReport> {
	const arg = {
		detectors: detectors.filter((detector) => masking.detectors[detector]),
		selectors: masking.selectors,
		hidden,
	};

	return page.evaluate(`(${applyMask})(${JSON.stringify(arg)}, ${maskString}, ${makeIsSecret})`);
}

export async function unmaskPage(page: Page): Promise<void> {
	await page.evaluate(restore);
}

/** A full-page screenshot with personal data covered. The page is put back even when the shot fails. */
export async function maskedScreenshot(
	page: Page,
	masking: Masking,
	hidden: string | null = null
): Promise<{ png: Buffer; report: MaskReport }> {
	try {
		const report = await maskPage(page, masking, hidden);
		const png = await page.screenshot({ fullPage: true, animations: 'disabled' });

		return { png, report };
	} finally {
		await unmaskPage(page).catch((error: unknown) => {
			// A closed page has nothing left to restore.
			if (!page.isClosed()) throw error;
		});
	}
}
