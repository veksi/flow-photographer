import type { Browser, Page } from 'playwright-core';
import { guardSentences } from '../../shared/guard-sentences.ts';
import { detectors } from '../../shared/types.ts';
import type { EndCheck, RecipeStep } from '../../shared/types.ts';
import { isSameHost } from '../address.ts';
import { connectBrowser } from '../browser.ts';
import { isLoginPage, probeLoginFields } from '../login-page.ts';
import { probeAddress } from '../probe.ts';
import { openFlowContext } from './context.ts';
import type { FlowContext } from './context.ts';
import type { Guard } from './guards.ts';
import { maskString, maskedScreenshot } from './mask.ts';
import {
	actionRefusal,
	filePickerRefusal,
	formatOutline,
	locate,
	loginPageRefusal,
	readOutline,
	secretFieldRefusal,
	submitRefusal,
} from './outline.ts';
import type { Action, OutlineItem } from './outline.ts';
import { endCheckOf, isLocalPath, isRecipe, maxSteps, maxWaitMs, pressKeys } from './recipe.ts';
import { appendLog, markExpired, writeBlocked, writeCapture } from './run-dir.ts';
import type { RunSettings } from './run-dir.ts';

/**
 * The nine tools Claude drives the browser with, and every guardrail of the spec, enforced here
 * rather than asked for in the prompt: one host, no login, no writes or submits unless allowed, no
 * file pickers, dialogs dismissed, a step budget, a session check when a step lands on a login page
 * or on another host, and personal data covered in everything Claude reads. A refusal is a result
 * with `isError` and one plain sentence, so Claude can try another way.
 */

export const toolNames = ['open', 'look', 'click', 'fill', 'choose', 'press', 'wait', 'back', 'capture'] as const;
export type ToolName = (typeof toolNames)[number];

export interface ToolDefinition {
	name: ToolName;
	description: string;
	inputSchema: object;
}

export interface ToolResult {
	text: string;
	isError: boolean;
}

export interface ToolSession {
	call(name: string, args: Record<string, unknown>): Promise<ToolResult>;
	close(): Promise<void>;
}

const refSchema = { type: 'string', description: 'A ref from look(), such as e3.' };

export const toolDefinitions: ToolDefinition[] = [
	{
		name: 'open',
		description: 'Goes to a path on the test address, such as /offers. Only paths starting with one / are taken.',
		inputSchema: {
			type: 'object',
			properties: { path: { type: 'string', description: 'A path starting with /.' } },
			required: ['path'],
			additionalProperties: false,
		},
	},
	{
		name: 'look',
		description:
			'Lists the headings, links, fields and buttons on the page, each with a ref (e1, e2, …) for click, fill and choose. Call it again after the page changes.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
	},
	{
		name: 'click',
		description: 'Clicks an element from look().',
		inputSchema: { type: 'object', properties: { ref: refSchema }, required: ['ref'], additionalProperties: false },
	},
	{
		name: 'fill',
		description: 'Types text into a field from look(), replacing what is in it. Use made-up test data.',
		inputSchema: {
			type: 'object',
			properties: { ref: refSchema, text: { type: 'string' } },
			required: ['ref', 'text'],
			additionalProperties: false,
		},
	},
	{
		name: 'choose',
		description: 'Picks an option, by its label, in a select from look().',
		inputSchema: {
			type: 'object',
			properties: { ref: refSchema, option: { type: 'string' } },
			required: ['ref', 'option'],
			additionalProperties: false,
		},
	},
	{
		name: 'press',
		description: 'Presses one key in the focused element: Enter, Escape, Tab or an arrow key.',
		inputSchema: {
			type: 'object',
			properties: { key: { type: 'string', enum: [...pressKeys] } },
			required: ['key'],
			additionalProperties: false,
		},
	},
	{
		name: 'wait',
		description: `Waits until some text shows on the page, or for a number of milliseconds (at most ${maxWaitMs}). Give one of the two.`,
		inputSchema: {
			type: 'object',
			properties: { text: { type: 'string' }, ms: { type: 'number' } },
			additionalProperties: false,
		},
	},
	{
		name: 'back',
		description: 'Goes back one page.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
	},
	{
		name: 'capture',
		description:
			'Takes the screenshot of one of the screens to take, on the page as it is now. Personal data is covered first.',
		inputSchema: {
			type: 'object',
			properties: { screenId: { type: 'string', description: 'The id of a screen to take.' } },
			required: ['screenId'],
			additionalProperties: false,
		},
	},
];

const sentences = {
	openPath: 'Use a path on the test address, starting with /.',
	press: 'Press only Enter, Escape, Tab or an arrow key.',
	budget: `${guardSentences.tooManySteps}. Return this screen as couldn't reach with the reason "${guardSentences.tooManySteps}", then open() the next one.`,
	expired: guardSentences.expired,
	nothingOpen: 'Nothing is open yet. Call open() with a path first.',
	offHost: guardSentences.offHost,
	tooLong: `This screen is more than ${maxSteps} steps from the flow's start, too many to keep. ${guardSentences.tooManySteps}: return it as couldn't reach with that reason.`,
} as const;

/**
 * What a step is refused with when a guardrail stopped it: another host, a pop-up, a gone login, a login page, a
 * password field, a form submit that is off, a file picker. Such a refusal starts with one of these. Any other
 * refusal (no such element, a text never seen, the step budget) is a step that just didn't work.
 */
export const guardRefusals: readonly string[] = [
	sentences.offHost,
	sentences.openPath,
	sentences.expired,
	guardSentences.popup,
	loginPageRefusal,
	secretFieldRefusal,
	submitRefusal,
	filePickerRefusal,
];

/** Each action gets this long to find its element, act, and for its page to load. */
const actionTimeoutMs = 10_000;
/** How long the guard gets to bring a page back from another host. */
const recoverMs = 10_000;

/** Text from the page or Claude, on one line and short enough to quote. */
const short = (text: string, max = 100) => {
	const line = text.replace(/\s+/g, ' ').trim();

	return line.length > max ? `${line.slice(0, max)}…` : line;
};
const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));
const isHttp = (url: string) => /^https?:/i.test(url);

/** A page's path for Claude, with a hash route: never the query, which may carry personal data. */
function pathOf(address: string): string {
	const url = new URL(address);
	const route = url.hash.startsWith('#/') ? `#${url.hash.slice(1).split('?')[0]}` : '';

	return `${url.pathname}${route}`;
}

/** What one tool call did: the result, the step to record when it went through, and the log's detail. */
interface Outcome {
	text: string;
	isError: boolean;
	step?: RecipeStep;
	detail: string;
}

const refused = (text: string, detail: string): Outcome => ({ text, isError: true, detail });

type Actions = Exclude<ToolName, 'look' | 'capture'>;

export function createToolSession(options: {
	browser: Browser;
	/** The browser server's endpoint, for the default session check's own connection. */
	endpoint: string;
	base: string;
	runDir: string;
	sessionPath: string | null;
	settings: RunSettings;
	/** True while the saved session is still good. Default: `probeAddress` over its own connection. */
	checkSession?: () => Promise<boolean>;
}): ToolSession {
	const { browser, base, runDir, sessionPath, settings } = options;
	const origin = new URL(base).origin;
	const usesSession = settings.flow.usesSession;
	const enabled = detectors.filter((detector) => settings.masking.detectors[detector]);
	const rules = { testAddress: base, allowFormSubmit: settings.allowFormSubmit };
	// Its own connection: closing the probe must not close this session's contexts. Only a login page
	// says the session is gone; a check that can't reach the address says nothing about it.
	const checkSession =
		options.checkSession ??
		(async () => {
			const result = await probeAddress({ url: base, testAddress: base, storageStatePath: sessionPath }, () =>
				connectBrowser(options.endpoint)
			);

			return !(result.ok && result.loginPage);
		});

	let opened: Promise<FlowContext> | null = null;
	let closing: Promise<void> | null = null;
	let queue: Promise<unknown> = Promise.resolve();
	/** The last outline, so refs resolve. */
	let outline: OutlineItem[] = [];
	/** Every action that went through since the flow's start: what a capture's recipe is made of. */
	const steps: RecipeStep[] = [];
	let actions = 0;
	let overBudget = false;
	let expired = false;
	let lastCapture: string | null = null;

	/** True when the session check says the saved session is gone; then every later call is refused. */
	async function sessionGone(): Promise<boolean> {
		if (await checkSession().catch(() => true)) return false;

		expired = true;
		await markExpired(runDir);

		return true;
	}

	function open() {
		opened ??= openFlowContext(browser, {
			variant: settings.variant,
			storageStatePath: usesSession ? sessionPath : null,
			guard: { base, allowFormSubmit: settings.allowFormSubmit, allowedWritePaths: settings.allowedWritePaths },
		}).catch((error: unknown) => {
			opened = null;
			throw error;
		});

		return opened;
	}

	/** Loaded, and no request in flight for a moment, so late data is on the page. */
	async function settle(): Promise<void> {
		await (await open()).settle();
	}

	/**
	 * The guard takes a page that landed on another host back on its own, without telling anyone when
	 * it is done. Nothing reads the page until then. False when it never came back.
	 */
	async function backOnHost(page: Page): Promise<boolean> {
		const away = () => isHttp(page.url()) && !isSameHost(page.url(), base);

		if (!away()) return true;

		for (const start = Date.now(); away(); await delay(100)) {
			if (Date.now() - start > recoverMs) return false;
		}

		await settle();

		return !away();
	}

	/** Null when it can't be told (the page is between documents). */
	async function onLoginPage(page: Page): Promise<boolean | null> {
		if (!isHttp(page.url())) return false;

		try {
			return isLoginPage({ url: page.url(), ...(await page.evaluate(probeLoginFields)) }, base);
		} catch {
			return null;
		}
	}

	/** Where the page is and its status, for Claude. */
	const where = (page: Page, guard: Guard) =>
		isHttp(page.url()) ? `${pathOf(page.url())} (${guard.status()})` : 'an empty page';

	/** Dialogs dismissed since the last call, as sentences for Claude. */
	const dialogNotes = (guard: Guard) =>
		guard.takeDialogs().map((message) => `A dialog said: "${short(message, 300)}". It was dismissed.`);

	function lookUp(ref: unknown): { item: OutlineItem } | { refusal: string } {
		if (typeof ref !== 'string' || !/^e[1-9]\d{0,5}$/.test(ref)) {
			return { refusal: 'Use a ref from look(), such as e1.' };
		}

		const item = outline.find((candidate) => candidate.ref === ref);

		return item ? { item } : { refusal: `No element ${ref} on this page. Call look() again.` };
	}

	const described = (item: OutlineItem) => `${item.role} "${short(item.name)}"`;

	/** click, fill and choose: the outline item, its element found again, the shared check, then the act. */
	async function onElement(
		page: Page,
		ref: unknown,
		action: Exclude<Action, 'enter'>,
		act: (locator: NonNullable<Awaited<ReturnType<typeof locate>>>['locator'], item: OutlineItem) => Promise<void>,
		value?: string
	): Promise<Outcome> {
		const found = lookUp(ref);

		if ('refusal' in found) return refused(found.refusal, short(String(ref)));

		const { item } = found;
		const detail = `${item.ref} ${described(item)}`;

		// The outline already says what it is: no need to find it again to refuse. A secret field has no
		// role a locator could use, so it would only read as "no element" otherwise.
		if (action === 'click' && item.file) return refused(filePickerRefusal, detail);
		if (action === 'fill' && item.secret) return refused(secretFieldRefusal, detail);

		const located = await locate(page, item).catch(() => null);

		if (!located) return refused(`No element ${item.ref} on this page. Call look() again.`, detail);

		let refusal: string | null;

		try {
			refusal = await actionRefusal(page, located.locator, action, rules);
		} catch {
			// The check could not look at the element: never act without it.
			return refused(`No element ${item.ref} on this page. Call look() again.`, detail);
		}

		if (refusal) return refused(refusal, detail);

		try {
			await act(located.locator, item);
		} catch {
			const verb = { click: 'click', fill: 'type into', choose: 'choose in' }[action];

			return refused(`Couldn't ${verb} ${described(item)}. Call look() again.`, detail);
		}

		const done = {
			click: `Clicked ${described(item)}.`,
			fill: `Typed into ${described(item)}.`,
			choose: `Chose "${short(value ?? '')}" in ${described(item)}.`,
		}[action];
		const step: RecipeStep =
			action === 'click'
				? { do: 'click', target: located.target }
				: { do: action, target: located.target, value: value ?? '' };

		// A typed value is logged only once it went in: a secret field's never is, since it is refused.
		return { text: done, isError: false, step, detail: value === undefined ? detail : `${detail} "${short(value)}"` };
	}

	/** The actions, each without the budget, settling or the expiry rule: `act()` adds those. */
	const actionTools: Record<Actions, (page: Page, guard: Guard, args: Record<string, unknown>) => Promise<Outcome>> = {
		async open(page, guard, { path }) {
			if (!isLocalPath(path)) return refused(sentences.openPath, short(String(path ?? '')));

			const url = new URL(path, origin);

			try {
				await page.goto(url.href, { timeout: actionTimeoutMs, waitUntil: 'load' });
			} catch {
				// A page that arrived but kept loading is open. A navigation the guard stopped has its own
				// sentence, which `act()` picks up.
				const landed =
					isHttp(page.url()) && isSameHost(page.url(), base) && new URL(page.url()).pathname === url.pathname;

				if (!landed) return { text: `Couldn't open ${short(path)}.`, isError: true, detail: short(path) };
			}

			return {
				text: `Opened ${where(page, guard)}.`,
				isError: false,
				step: { do: 'open', value: path },
				detail: short(path),
			};
		},

		click: (page, _guard, { ref }) =>
			onElement(page, ref, 'click', (locator) => locator.click({ timeout: actionTimeoutMs })),

		fill(page, _guard, { ref, text }) {
			if (typeof text !== 'string' || text.length > 2000) {
				return Promise.resolve(refused('fill() needs the text to type, at most 2000 characters.', short(String(ref))));
			}

			return onElement(page, ref, 'fill', (locator) => locator.fill(text, { timeout: actionTimeoutMs }), text);
		},

		choose(page, _guard, { ref, option }) {
			if (typeof option !== 'string' || option.length > 2000) {
				return Promise.resolve(refused("choose() needs the option's label.", short(String(ref))));
			}

			const found = lookUp(ref);
			const options = 'item' in found ? found.item.options : undefined;

			// The outline lists at most 50 options; a longer list is left to the browser to search.
			if (options && options.length < 50 && !options.includes(option.replace(/\s+/g, ' ').trim())) {
				return Promise.resolve(
					refused(`That list has no option "${short(option)}". Call look() to see its options.`, short(String(ref)))
				);
			}

			return onElement(
				page,
				ref,
				'choose',
				(locator) => locator.selectOption({ label: option }, { timeout: actionTimeoutMs }).then(() => undefined),
				option
			);
		},

		async press(page, _guard, { key }) {
			const pressed = pressKeys.find((allowed) => allowed === key);

			if (!pressed) return refused(sentences.press, short(String(key ?? '')));

			if (pressed === 'Enter') {
				const refusal = await actionRefusal(page, null, 'enter', rules).catch(
					() => "Couldn't tell what Enter would do here, so it was not pressed."
				);

				if (refusal) return refused(refusal, pressed);
			}

			await page.keyboard.press(pressed);

			return { text: `Pressed ${pressed}.`, isError: false, step: { do: 'press', value: pressed }, detail: pressed };
		},

		async wait(page, _guard, { text, ms }) {
			if (typeof text === 'string' && text.trim() !== '' && text.length <= 2000 && ms === undefined) {
				const seen = await page
					.getByText(text)
					.first()
					.waitFor({ state: 'visible', timeout: actionTimeoutMs })
					.then(
						() => true,
						() => false
					);

				return seen
					? {
							text: `Saw "${short(text)}".`,
							isError: false,
							step: { do: 'wait', value: text },
							detail: `"${short(text)}"`,
						}
					: refused(`Never saw "${short(text)}".`, `"${short(text)}"`);
			}

			if (typeof ms === 'number' && Number.isFinite(ms) && text === undefined) {
				const pause = Math.min(maxWaitMs, Math.max(0, Math.round(ms)));

				await page.waitForTimeout(pause);

				return { text: `Waited ${pause} ms.`, isError: false, step: { do: 'wait', ms: pause }, detail: `${pause} ms` };
			}

			return refused('Give wait() either a text to see or a number of ms.', '');
		},

		async back(page, guard) {
			const before = page.url();

			await page.goBack({ timeout: actionTimeoutMs, waitUntil: 'load' }).catch(() => null);

			if (page.url() === before) return refused('There is no page to go back to.', '');

			if (!isHttp(page.url())) return refused('That went back to an empty page. Call open() with a path.', '');

			// Not a step kind of its own: recorded as opening the page it went back to. The address came
			// from the app, and its query or hash may hold a token or a code Claude never saw, so only text
			// Claude typed itself (an earlier open of this very address) is kept whole; otherwise the path.
			const landed = page.url();
			const typed = steps.findLast(
				(step) => step.do === 'open' && new URL(step.value ?? '', origin).href === landed
			)?.value;
			const path = typed ?? pathOf(landed);

			if (!isLocalPath(path)) {
				return refused("That page's address can't be kept in a recipe. Call open() with a path.", '');
			}

			return {
				text: `Went back to ${where(page, guard)}.`,
				isError: false,
				step: { do: 'open', value: path },
				detail: '',
			};
		},
	};

	/**
	 * An action with everything around it: the budget, waiting for the page and the guard, the
	 * guard's refusal, dialogs, the expiry rule (decision 6), and recording what went through.
	 */
	async function act(name: Actions, args: Record<string, unknown>): Promise<Outcome> {
		const { page, guard } = await open();

		// Arguments that can never work are refused before they count against the budget.
		const malformed =
			(name === 'open' && !isLocalPath(args['path'])) ||
			(name === 'press' && !pressKeys.some((key) => key === args['key']));

		if (malformed) return actionTools[name](page, guard, args);

		if (name === 'open' && overBudget) {
			overBudget = false;
			actions = 0;
		}

		if (overBudget || actions >= settings.stepBudget) {
			overBudget = true;

			return refused(sentences.budget, '');
		}

		actions++;

		const wasLogin = await onLoginPage(page);

		guard.takeRefusal();

		const outcome = await actionTools[name](page, guard, args);

		if (name !== 'wait') await settle();

		const recovered = await backOnHost(page);
		const guardRefusal = guard.takeRefusal() ?? (recovered ? null : sentences.offHost);
		const notes = dialogNotes(guard);
		const withNotes = (text: string) => [text, ...notes].join(' ');

		// In a session flow, a page on another host may be the login of a gone session (single sign-on).
		if (guardRefusal === guardSentences.offHost && usesSession && (await sessionGone())) {
			return refused(sentences.expired, outcome.detail);
		}

		if (guardRefusal) return refused(withNotes(guardRefusal), outcome.detail);

		if (outcome.isError) return { ...outcome, text: withNotes(outcome.text) };

		const isLogin = await onLoginPage(page);
		const landedOnOwnPath =
			name === 'open' &&
			isHttp(page.url()) &&
			new URL(page.url()).pathname === new URL(String(args['path']), origin).pathname;

		// With a good session, the page is an in-app page (Change password), and the step goes through.
		if (usesSession && wasLogin === false && isLogin === true && !landedOnOwnPath && (await sessionGone())) {
			return refused(sentences.expired, outcome.detail);
		}

		if (outcome.step) steps.push(outcome.step);

		const now = name === 'open' || name === 'back' ? '' : ` Now on ${where(page, guard)}.`;

		return { ...outcome, text: withNotes(`${outcome.text}${now}`) };
	}

	async function look(): Promise<Outcome> {
		const { page, guard } = await open();
		const recovered = await backOnHost(page);
		const notes = dialogNotes(guard);
		const refusal = guard.takeRefusal();

		if (!recovered) return refused(sentences.offHost, '');

		// A page the guard gave up on is left on about:blank: say why rather than that nothing is open.
		if (!isHttp(page.url())) return refused(refusal ?? sentences.nothingOpen, '');

		let items: OutlineItem[];

		try {
			items = await readOutline(page);
		} catch {
			// The page was between documents; once it has loaded, look again.
			await settle();
			items = await readOutline(page);
		}

		outline = items;

		const text = formatOutline(
			items,
			{ path: pathOf(page.url()), title: await page.title(), status: guard.status() },
			enabled
		);

		return { text: [text, ...(refusal ? [refusal] : []), ...notes].join('\n'), isError: false, detail: '' };
	}

	async function capture(args: Record<string, unknown>): Promise<Outcome> {
		const { screenId } = args;
		const index = settings.screens.findIndex((screen) => screen.id === screenId);
		const detail = short(String(screenId ?? ''));

		if (typeof screenId !== 'string' || index < 0) {
			return refused(`"${detail}" is not one of the screens to take.`, detail);
		}

		const { page, guard } = await open();

		if (!(await backOnHost(page))) return refused(sentences.offHost, detail);

		await settle();

		const status = guard.status();
		const refusal = guard.takeRefusal();

		// A page that went to another host during the settle is never photographed, even once the guard
		// took it back or gave up on it (about:blank). In a session flow, it may have been the login of a
		// gone session.
		if (refusal === guardSentences.offHost || (isHttp(page.url()) && !isSameHost(page.url(), base))) {
			return refused(usesSession && (await sessionGone()) ? sentences.expired : sentences.offHost, detail);
		}

		// Anything else the guard stopped meanwhile (a pop-up) is refused for what it is.
		if (refusal) return refused(refusal, detail);

		if (!isHttp(page.url()) || status === 0) return refused(sentences.nothingOpen, detail);

		if (status >= 400 || status < 200) {
			return refused(`This page answered with an error (${status}), so it isn't the screen.`, detail);
		}

		const login = await onLoginPage(page);

		if (login === null) return refused("Couldn't read this page. Call capture() again.", detail);

		// A login page is a screen of its own (a flow's Log in page). In a session flow it may instead
		// mean the session is gone, and only the session check can tell.
		if (login && usesSession && (await sessionGone())) return refused(sentences.expired, detail);

		if (steps.length > maxSteps) return refused(sentences.tooLong, detail);

		const at = new Date().toISOString();
		let end: EndCheck;

		try {
			end = { ...(await endCheckOf(page, status)), loginPage: login };
		} catch {
			return refused("Couldn't read this page. Call capture() again.", detail);
		}

		const recipe = {
			steps: structuredClone(steps),
			end,
			language: settings.variant.language,
			savedAt: at,
			broken: null,
		};

		// Never hand main a recipe its own check would drop.
		if (!isRecipe(recipe)) return refused("This screen's steps can't be kept as a recipe.", detail);

		let shot: Awaited<ReturnType<typeof maskedScreenshot>>;

		try {
			shot = await maskedScreenshot(page, settings.masking);
		} catch {
			return refused("Couldn't take the screenshot. Call capture() again.", detail);
		}

		await writeCapture(runDir, { screenId, index, at, recipe, report: shot.report }, shot.png);
		lastCapture = screenId;
		actions = 0;
		overBudget = false;

		return { text: [`Took the screenshot of "${screenId}".`, ...dialogNotes(guard)].join(' '), isError: false, detail };
	}

	async function handle(name: string, args: Record<string, unknown>): Promise<Outcome> {
		if (!toolNames.includes(name as ToolName)) return refused(`Unknown tool: ${short(name)}.`, '');

		if (expired) return refused(sentences.expired, '');

		try {
			if (name === 'look') return await look();
			if (name === 'capture') return await capture(args);

			return await act(name as Actions, args);
		} catch {
			return refused(`Couldn't ${name}: the browser did not answer. Call look() to see where the page is.`, '');
		}
	}

	async function call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
		const afterCapture = lastCapture;
		const outcome = await handle(name, args ?? {});
		// What Claude reads goes through the same detectors as look(): names, dialogs, quoted text.
		const text = maskString(outcome.text, enabled).text;

		await appendLog(runDir, {
			tool: short(name, 40),
			detail: maskString(outcome.detail, enabled).text,
			refused: outcome.isError ? text : null,
			afterCapture,
		});

		if (opened) {
			const { guard } = await opened.catch(() => ({ guard: null }));

			if (guard) await writeBlocked(runDir, guard.blockedWrites());
		}

		return { text, isError: outcome.isError };
	}

	return {
		call(name, args) {
			if (closing) return Promise.resolve({ text: 'The tools are closed.', isError: true });

			// One at a time: the tools share one page.
			const result = queue.then(() => call(name, args));

			queue = result.catch(() => undefined);

			return result;
		},

		close() {
			closing ??= (async () => {
				await queue;

				const flow = await opened?.catch(() => null);

				await writeBlocked(runDir, flow ? flow.guard.blockedWrites() : []);
				await flow?.context.close().catch(() => undefined);
			})();

			return closing;
		},
	};
}
