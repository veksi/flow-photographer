import type { Browser, Frame, Page } from 'playwright-core';
import {
	cleanDesignerText,
	designerTextProblem,
	handSentences,
	maxHandNote,
	maxHandOvers,
	maxHandReason,
} from '../../shared/by-hand.ts';
import { guardSentences } from '../../shared/guard-sentences.ts';
import { detectors } from '../../shared/types.ts';
import type { BlockedWrite, EndCheck, HandStep, RecipeStep, Target } from '../../shared/types.ts';
import { isDeepStrictEqual } from 'node:util';
import { isSameHost } from '../address.ts';
import { connectBrowser, launchVisibleChromium } from '../browser.ts';
import { isLoginPage, probeLoginFields } from '../login-page.ts';
import { probeAddress } from '../probe.ts';
import { openFlowContext } from './context.ts';
import type { FlowContext } from './context.ts';
import { createCovered } from './covered.ts';
import { designerTurn } from './designer-turn.ts';
import type { TurnEnd } from './designer-turn.ts';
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
import {
	endCheckOf,
	isLocalPath,
	isRecipe,
	matchesEnd,
	maxSteps,
	maxWaitMs,
	normalizeHeading,
	pathPattern,
	pressKeys,
} from './recipe.ts';
import { playSteps } from './replay.ts';
import { appendLog, markExpired, writeBlocked, writeCapture } from './run-dir.ts';
import type { RunSettings } from './run-dir.ts';
import { openVisible } from './visible.ts';
import { takePause } from './wait-files.ts';

/**
 * The eleven tools Claude drives the browser with, and every guardrail of the spec, enforced here
 * rather than asked for in the prompt: one host, no login, no writes or submits unless allowed, no
 * file pickers, dialogs dismissed, a step budget, a session check when a step lands on a login page
 * or on another host, and personal data covered in everything Claude reads. A refusal is a result
 * with `isError` and one plain sentence, so Claude can try another way.
 *
 * `hand_over` stops the run at a step only a person can do. The page moves into a visible browser, the
 * guards are lifted for the designer's turn (`designer-turn.ts`) and the run goes on in that same page.
 * `replay` plays the stored steps of a screen in the live page, a step by hand included: the designer gets
 * their turn there too. Nothing the designer's step brought into an address (a token in the path, a query value) is ever
 * returned, logged or recorded: every address goes through `covered` first.
 */

export const toolNames = [
	'open',
	'look',
	'click',
	'fill',
	'choose',
	'press',
	'wait',
	'back',
	'capture',
	'hand_over',
	'replay',
] as const;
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
	{
		name: 'hand_over',
		description:
			'Asks the designer to do a step only a person can do: a code, a link from an SMS or an email, something made on another site. Give one line saying what is needed. The call waits for them.',
		inputSchema: {
			type: 'object',
			properties: {
				reason: { type: 'string', description: `One line saying what is needed, at most ${maxHandReason} characters.` },
			},
			additionalProperties: false,
		},
	},
	{
		name: 'replay',
		description:
			'Plays the stored steps of one of the screens to take, from where the page is now. Call capture() after it. When it fails, go on with the other tools.',
		inputSchema: {
			type: 'object',
			properties: { screenId: { type: 'string', description: 'The id of a screen to take.' } },
			required: ['screenId'],
			additionalProperties: false,
		},
	},
];

const sentences = {
	stillWaiting: 'Still waiting for the designer. Call hand_over again to keep waiting, and nothing else.',
	stillPlaying: (id: string) =>
		`The stored steps are still playing. Call replay("${id}") again to wait for them, and nothing else.`,
	handReason: `hand_over() needs one line saying what is needed, at most ${maxHandReason} characters.`,
	handLimit: `The designer was already asked ${maxHandOvers} times in this flow. Return the screens left as couldn't reach.`,
	skipped: `The designer skipped this step. Return the screens that need it as couldn't reach, with the reason "${handSentences.skipped}"`,
	timedOut: (reason: string) =>
		`Nobody answered in 10 minutes. Return the screens that need this step as couldn't reach, with the reason "${handSentences.timedOut(reason)}".`,
	closed: `${handSentences.closed} Return the screens left as couldn't reach, with the reason "${handSentences.closed}"`,
	closedTools: 'The tools are closed.',
	noSteps: (id: string) => `There are no stored steps for "${id}". Reach it with the other tools.`,
	noContinue: (id: string) => `The stored steps for "${id}" don't continue from here. Reach it with the other tools.`,
	goOn: 'Go on with the other tools.',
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
	'The designer skipped this step.',
	'Nobody answered in 10 minutes.',
	handSentences.closed,
	// A flow that used up its hand-overs is not retried: Opus would ask the designer again.
	sentences.handLimit,
];

/** A tool call waits for the designer this long, then says the wait goes on: Claude Code moves a call that runs past two minutes to the background and loses its result. */
const defaultWaitChunkMs = 90_000;
/** What an action may need after a wait: goto, settling, coming back from another host, a session check. */
const defaultActionReserveMs = 30_000;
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
/** A line a step by hand is kept with when Claude's own words can't be kept. */
const plainHandReason = 'A step by hand';

/** Text cut to `max` characters, a marker cut in half dropped. */
function cutCovered(text: string, max: number): string {
	if (text.length <= max) return text;

	const cut = text.slice(0, max);
	const open = cut.lastIndexOf('{');

	return (open >= 0 && !cut.includes('}', open) ? cut.slice(0, open) : cut).trimEnd();
}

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

type Actions = Exclude<ToolName, 'look' | 'capture' | 'hand_over' | 'replay'>;

/** One turn of the designer, kept by the session while tool calls look in on it. */
interface Turn {
	kind: 'asked' | 'paused';
	/** Claude's line; for a pause, the line a step by hand of it is kept with. */
	reason: string;
	/** Set when the turn is over, before anyone has answered for it. */
	end: TurnEnd | null;
	/** Settles, never rejects, once `end` is set. Covers the whole turn: becoming visible, then the designer's turn. */
	over: Promise<void>;
	/** Every address on the test host any tab of the context was on in the turn. Only in memory. */
	visited: Set<string>;
	/** Stops watching the tabs; safe to call again. */
	stopWatching: () => void;
}

/** A replay that is kept while the designer does a step of it: the call that started it may stop waiting for it. */
interface Replay {
	screenId: string;
	/** The steps still to play hold a step by hand. */
	hand: boolean;
	/** What the replay answers; set when it is over, before anyone has answered for it. */
	end: Outcome | null;
	/** Settles, never rejects, once `end` is set. */
	over: Promise<void>;
}

/** Blocked writes by method and path, a repeated one's count joined as given. */
function tallyBlocked(entries: BlockedWrite[], join: (first: number, second: number) => number): BlockedWrite[] {
	const tally = new Map<string, BlockedWrite>();

	for (const entry of entries) {
		const key = `${entry.method} ${entry.path}`;
		const known = tally.get(key);

		tally.set(key, { ...entry, count: known ? join(known.count, entry.count) : entry.count });
	}

	return [...tally.values()].toSorted(
		(a, b) => b.count - a.count || a.path.localeCompare(b.path) || a.method.localeCompare(b.method)
	);
}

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
	/** Starts the browser the designer works in. Default: `launchVisibleChromium`. */
	launchVisible?: () => Promise<Browser>;
	/** The longest a tool call stays open, from the moment it comes in: 90 seconds. */
	waitChunkMs?: number;
	/** A call that was waiting for a pause to end runs its own action only with this much of its time left: 30 seconds. */
	actionReserveMs?: number;
}): ToolSession {
	const { browser, base, runDir, sessionPath, settings } = options;
	const launchVisible = options.launchVisible ?? launchVisibleChromium;
	const chunkMs = options.waitChunkMs ?? defaultWaitChunkMs;
	const reserveMs = options.actionReserveMs ?? defaultActionReserveMs;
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

	const contextOptions = {
		variant: settings.variant,
		storageStatePath: usesSession ? sessionPath : null,
		guard: { base, allowFormSubmit: settings.allowFormSubmit, allowedWritePaths: settings.allowedWritePaths },
	};
	/** The parts of an address a step by hand brought in. Everything returned, logged or recorded goes through it. */
	const covered = createCovered();
	/** An address as it is kept: its parts as markers, also where they sit inside a longer word of the path. */
	const coverStored = (path: string) => covered.coverText(covered.coverPath(path));
	/** A target as it is kept: no text of the page in it holds a part of the designer's address. */
	const coverTarget = (target: Target): Target => {
		if ('testId' in target) return { ...target, testId: covered.coverText(target.testId) };

		return 'role' in target
			? { ...target, name: covered.coverText(target.name) }
			: { ...target, text: covered.coverText(target.text) };
	};

	let opened: Promise<FlowContext> | null = null;
	/** The browser the designer works in, once the run has moved into it. */
	let visibleBrowser: Browser | null = null;
	/** The designer closed the window: every call is answered so, and no page is touched. */
	let windowClosed = false;
	/** What the hidden pass blocked before the run moved into the visible browser. */
	let carriedBlocked: BlockedWrite[] = [];
	/** The visible page could not be brought exactly to where the run stopped; said by the next turn. */
	let inexact = false;
	let turn: Turn | null = null;
	/** The replay in progress that a call stopped waiting for. */
	let replaying: Replay | null = null;
	let handOvers = 0;
	/** Ends every wait of a call when `close()` starts. */
	let closeStarted: () => void = () => undefined;
	const closeSignal = new Promise<void>((done) => {
		closeStarted = done;
	});
	/** A turn has ended: pages Claude did not choose may be in the history. */
	let afterTurn = false;
	const taken = new Set<string>();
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

	/** The steps played again in a visible browser. */
	const playOptions = () => ({
		testAddress: base,
		language: settings.variant.language,
		allowFormSubmit: settings.allowFormSubmit,
		covered,
	});

	/** A flow's first context, in the visible browser when its settings say so. */
	async function openFirst(): Promise<FlowContext> {
		if (!settings.visible) return openFlowContext(browser, contextOptions);

		const made = await openVisible({ launch: launchVisible, context: contextOptions, steps: [], play: playOptions() });

		visibleBrowser = made.browser;

		return made.flow;
	}

	function open() {
		opened ??= openFirst().catch((error: unknown) => {
			opened = null;
			throw error;
		});

		return opened;
	}

	/**
	 * The blocked writes of the whole run so far, their paths covered. The visible pass plays the steps again, so a
	 * write the hidden pass blocked counts as the larger of the two passes.
	 */
	const blocked = (flow: FlowContext) => {
		const pass = (list: BlockedWrite[]) =>
			tallyBlocked(
				list.map((entry) => ({ ...entry, path: coverStored(entry.path) })),
				(first, second) => first + second
			);

		return tallyBlocked([...pass(carriedBlocked), ...pass(flow.guard.blockedWrites())], Math.max);
	};

	/**
	 * The page the steps so far lead to, in the visible browser: the same flow context options, the steps played
	 * again, and the hidden context closed. A page that keeps its place in memory is reached this way, not by address.
	 */
	async function makeVisible(): Promise<void> {
		if (visibleBrowser) return;

		const hidden = opened ? await opened.catch(() => null) : null;
		const made = await openVisible({
			launch: launchVisible,
			context: contextOptions,
			steps: hidden ? structuredClone(steps) : [],
			play: playOptions(),
		});

		// What the play said or stopped is not for Claude.
		made.flow.guard.takeDialogs();
		made.flow.guard.takeRefusal();
		visibleBrowser = made.browser;
		inexact = made.inexact;
		carriedBlocked = hidden ? hidden.guard.blockedWrites() : [];
		outline = [];
		opened = Promise.resolve(made.flow);
		await hidden?.context.close().catch(() => undefined);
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
		isHttp(page.url()) ? `${covered.coverPath(pathOf(page.url()))} (${guard.status()})` : 'an empty page';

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
		// What the page calls the element may hold a part of the designer's address: it is kept covered.
		const target = coverTarget(located.target);
		const step: RecipeStep = action === 'click' ? { do: 'click', target } : { do: action, target, value: value ?? '' };

		// A typed value is logged only once it went in: a secret field's never is, since it is refused.
		return { text: done, isError: false, step, detail: value === undefined ? detail : `${detail} "${short(value)}"` };
	}

	/** The actions, each without the budget, settling or the expiry rule: `act()` adds those. */
	const actionTools: Record<Actions, (page: Page, guard: Guard, args: Record<string, unknown>) => Promise<Outcome>> = {
		async open(page, guard, { path }) {
			// A marker stands for a part a step by hand brought in; the page is opened with the part itself.
			const filled = typeof path === 'string' ? covered.fill(path) : null;

			if (!isLocalPath(path) || filled === null || !isLocalPath(filled)) {
				return refused(sentences.openPath, covered.coverText(short(String(path ?? ''))));
			}

			const shown = short(covered.coverPath(filled));
			const url = new URL(filled, origin);

			try {
				await page.goto(url.href, { timeout: actionTimeoutMs, waitUntil: 'load' });
			} catch {
				// A page that arrived but kept loading is open. A navigation the guard stopped has its own
				// sentence, which `act()` picks up.
				const landed =
					isHttp(page.url()) && isSameHost(page.url(), base) && new URL(page.url()).pathname === url.pathname;

				if (!landed) return { text: `Couldn't open ${shown}.`, isError: true, detail: shown };
			}

			return {
				text: `Opened ${where(page, guard)}.`,
				isError: false,
				step: { do: 'open', value: coverStored(filled) },
				detail: shown,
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

			// After a step by hand, the history holds pages the designer went through, whose parts nobody learned.
			if (afterTurn) covered.learn(landed);

			const typed = steps.findLast(
				(step) =>
					step.do === 'open' && new URL(covered.fill(step.value ?? '') ?? step.value ?? '', origin).href === landed
			)?.value;
			const path = coverStored(typed ?? pathOf(landed));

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
			(name === 'open' && !(isLocalPath(args['path']) && covered.fill(args['path']) !== null)) ||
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

		// An address the page was on before a step by hand has nothing secret in it.
		if (isHttp(page.url())) covered.see(page.url());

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
			new URL(page.url()).pathname === new URL(covered.fill(String(args['path'])) ?? '/', origin).pathname;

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
			{ path: covered.coverPath(pathOf(page.url())), title: await page.title(), status: guard.status() },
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
			const seen = await endOfPage(page, status);

			end = { ...seen, path: coverStored(seen.path), loginPage: login };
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
			shot = await maskedScreenshot(page, settings.masking, covered.textPatternSource());
		} catch {
			return refused("Couldn't take the screenshot. Call capture() again.", detail);
		}

		const others: { variant: string; report: typeof shot.report }[] = [];
		const otherPngs: Buffer[] = [];

		// After a step by hand the page can't be reached again by a recipe replayed hidden, so every width and theme of
		// the pass is taken here, on this page.
		if (settings.variants.length > 1 && steps.some((step) => step.do === 'hand')) {
			for (const other of settings.variants.slice(1)) {
				try {
					await page.setViewportSize({ width: other.width, height: 900 });
					await page.emulateMedia({ colorScheme: other.theme });
					await settle();

					const extra = await maskedScreenshot(page, settings.masking, covered.textPatternSource());

					others.push({ variant: other.name, report: extra.report });
					otherPngs.push(extra.png);
				} catch {
					// This variant is left out; the capture still counts.
				}
			}

			try {
				await page.setViewportSize({ width: settings.variant.width, height: 900 });
				await page.emulateMedia({ colorScheme: settings.variant.theme });
				await settle();
			} catch {
				// A page that is gone has nothing to put back.
			}
		}

		await writeCapture(runDir, { screenId, index, at, recipe, report: shot.report, others }, shot.png, otherPngs);
		lastCapture = screenId;
		taken.add(screenId);
		actions = 0;
		overBudget = false;

		return { text: [`Took the screenshot of "${screenId}".`, ...dialogNotes(guard)].join(' '), isError: false, detail };
	}

	const stillWaiting = (): Outcome => ({ text: sentences.stillWaiting, isError: false, detail: '' });
	/** A kept replay that is not over at a call's deadline: waiting for the designer, or still playing. */
	const stillOpen = (kept: Replay): Outcome =>
		kept.hand ? stillWaiting() : { text: sentences.stillPlaying(kept.screenId), isError: false, detail: '' };
	const closedAnswer = (): Outcome => refused(sentences.closed, '');
	const closedEnd: TurnEnd = { how: 'skip', why: 'closed' };

	/** The flow context closed, and the visible browser with it when the run moved into one. */
	async function closeFlow(): Promise<void> {
		const flow = await opened?.catch(() => null);

		await flow?.context.close().catch(() => undefined);
		await visibleBrowser?.close().catch(() => undefined);
	}

	/** The window is gone: nothing runs unguarded in what is left, and no later call touches a page. */
	async function windowGone(): Promise<void> {
		windowClosed = true;
		await closeFlow();
	}

	/**
	 * The designer's turn, started and kept. What it keeps is the whole of it: the run moving into the visible
	 * browser, then the designer's turn. A call waits for it at most until its own deadline; whichever call is there
	 * when it ends, or the next one, answers for it. It never rejects: a turn that can't be kept ends as a closed
	 * window, and a closed window closes the flow right here, whether or not a call is waiting.
	 */
	function startTurn(
		kind: Turn['kind'],
		reason: string,
		/** For a turn of a replay: the screen being replayed and what the designer wrote there last time. */
		replayed?: { screenId: string; lastNote: string | null }
	): Turn {
		const started: Turn = {
			kind,
			reason,
			end: null,
			over: Promise.resolve(),
			visited: new Set(),
			stopWatching: () => undefined,
		};

		started.over = (async (): Promise<TurnEnd> => {
			await makeVisible();

			// Closed while the browser was starting: no window for the designer.
			if (closing) return closedEnd;

			const { page, guard } = await open();

			// An address the page was on before a step by hand has nothing secret in it.
			if (isHttp(page.url())) covered.see(page.url());

			const wasInexact = inexact;
			const context = page.context();
			const tabs = new Set<Page>();
			// Nothing but the address on the test host of each page of every tab the designer passes through, kept in memory.
			const visit = (url: string) => {
				if (isHttp(url) && isSameHost(url, base)) started.visited.add(url);
			};
			const watch = (frame: Frame) => {
				if (frame === frame.page().mainFrame()) visit(frame.url());
			};
			const watchTab = (tab: Page) => {
				if (tabs.has(tab)) return;

				tabs.add(tab);
				tab.on('framenavigated', watch);
				visit(tab.url());
			};

			started.stopWatching = () => {
				context.off('page', watchTab);

				for (const tab of tabs) tab.off('framenavigated', watch);

				tabs.clear();
			};
			inexact = false;
			context.pages().forEach(watchTab);
			context.on('page', watchTab);

			// The watch goes on after the turn, until the page has settled again (`takeBack`): a hop there is the designer's.
			return await designerTurn({
				runDir,
				page,
				guard,
				base,
				kind,
				reason: kind === 'asked' ? reason : '',
				screenId: replayed?.screenId ?? settings.screens.find((screen) => !taken.has(screen.id))?.id ?? null,
				lastNote: replayed?.lastNote ?? null,
				inexact: wasInexact,
				waitMs: kind === 'asked' ? settings.handWaitMs : null,
				seen: visit,
			});
		})()
			.catch(async (): Promise<TurnEnd> => {
				// Said without any address; the turn goes on as a closed window.
				await appendLog(runDir, {
					tool: 'hand_over',
					detail: 'turn failed',
					refused: null,
					afterCapture: lastCapture,
				}).catch(() => undefined);

				return closedEnd;
			})
			.then(async (end) => {
				if (end.how === 'skip' && end.why === 'closed') {
					started.stopWatching();
					await windowGone();
				}

				started.end = end;
			});
		turn = started;

		return started;
	}

	/** What a kept piece of work ends with, or null when it is still open after `ms` (null: no limit). A close of the session ends it as `closed`. */
	async function waitFor<T>(
		kept: { end: T | null; over: Promise<void> },
		ms: number | null,
		closed: T
	): Promise<T | null> {
		if (kept.end !== null) return kept.end;

		let timer: ReturnType<typeof setTimeout> | undefined;
		const end = await Promise.race([
			kept.over.then(() => kept.end),
			new Promise<null>((done) => {
				if (ms !== null) timer = setTimeout(() => done(null), Math.max(0, ms));
			}),
			closeSignal.then((): T => closed),
		]);

		clearTimeout(timer);

		return end;
	}

	/** The turn's end, or null when it is still open after `ms`. A close of the session ends it as a closed window. */
	const endOf = (waited: Turn, ms: number | null): Promise<TurnEnd | null> => waitFor(waited, ms, closedEnd);

	/**
	 * The page is the run's again: it has settled, and what is new in the addresses it was on is the designer's. The
	 * last address is learned first, so its parts keep the low marker numbers. False when the window is gone. The turn
	 * is not let go of here: a failure before the caller has the step recorded leaves it for the next call to answer.
	 */
	async function takeBack(ended: Turn, end: TurnEnd): Promise<boolean> {
		if (end.how === 'skip' && end.why === 'closed') return false;

		afterTurn = true;

		const { page } = await open();

		// A redirect from the designer's last action may still be on its way: wait for it, and for the guard to bring
		// back a page it took to another host, before the address is read.
		await settle();
		await backOnHost(page);

		if (isHttp(page.url()) && isSameHost(page.url(), base)) covered.learn(page.url());

		for (const url of ended.visited) covered.learn(url);

		// Only now: a hop during the settle was seen too.
		ended.stopWatching();

		return true;
	}

	/** The turn is answered for: the page is Claude's again. */
	function letGo(): void {
		turn = null;
		outline = [];
	}

	/**
	 * What the page shows now. The heading is covered before it is made lower case (a part a step by hand brought
	 * in is matched as it was written), so what is kept, compared or told never holds one.
	 */
	async function endOfPage(page: Page, status: number): Promise<EndCheck> {
		const seen = await endCheckOf(page, status);
		const heading = await page.evaluate(() => {
			const visible = [...document.querySelectorAll('h1')].find((element) => element.checkVisibility());

			return (visible?.textContent?.trim() || document.title).slice(0, 2000);
		});

		return { ...seen, heading: normalizeHeading(covered.coverText(heading).slice(0, 200)) };
	}

	/** What a step by hand is kept as: Claude's line, the designer's words, and where the page was after it. */
	async function handStepOf(waited: Turn, note: string, page: Page, guard: Guard): Promise<HandStep> {
		const heading = await endOfPage(page, guard.status()).then(
			(end) => end.heading,
			() => ''
		);
		const words = cleanDesignerText(note);
		// Covered, then cut: a covered text can grow, and a marker cut in half is dropped.
		const reason = cutCovered(covered.coverText(waited.reason), maxHandReason);
		const kept = cutCovered(designerTextProblem(words, 'note') === null ? covered.coverText(words) : '', maxHandNote);

		return {
			reason: reason !== '' && designerTextProblem(reason, 'note') === null ? reason : plainHandReason,
			note: kept,
			end: { path: coverStored(pathPattern(page.url())), heading },
		};
	}

	/** What a turn that ended is answered with, and the step it adds. */
	async function answerEnd(ended: Turn, end: TurnEnd): Promise<Outcome> {
		if (!(await takeBack(ended, end))) return closedAnswer();

		const { page, guard } = await open();

		if (end.how === 'skip') {
			letGo();

			return refused(end.why === 'skipped' ? sentences.skipped : sentences.timedOut(ended.reason), short(ended.reason));
		}

		if (end.how === 'continue') {
			letGo();

			return {
				text: `The designer let the run go on. Now on ${where(page, guard)}. Call look() again.`,
				isError: false,
				detail: '',
			};
		}

		// The step is recorded before the turn is let go of, and nothing after it can fail.
		const hand = await handStepOf(ended, end.note, page, guard);

		steps.push({ do: 'hand', hand });
		letGo();

		const now = where(page, guard);

		return {
			text:
				ended.kind === 'asked'
					? `The designer did the step. Now on ${now}. Call look().`
					: `The designer paused the run and did a step by hand. Now on ${now}. Call look() again.`,
			isError: false,
			detail: short(ended.reason),
		};
	}

	/** `hand_over`: the designer gets a turn in the visible browser; the call waits for it until its deadline. */
	async function handOver(args: Record<string, unknown>, deadline: number): Promise<Outcome> {
		const reason = typeof args['reason'] === 'string' ? args['reason'].trim() : '';

		if (reason === '' || reason.length > maxHandReason) return refused(sentences.handReason, '');

		if (handOvers >= maxHandOvers) return refused(sentences.handLimit, short(reason));

		if (closing) return refused(sentences.closedTools, '');

		handOvers++;

		const asked = startTurn('asked', reason);
		const end = await endOf(asked, deadline - Date.now());

		return end === null ? stillWaiting() : answerEnd(asked, end);
	}

	/** The steps taken so far are the first of the stored ones; a step by hand matches any step by hand. */
	const continuesFrom = (stored: RecipeStep[]): boolean =>
		stored.length >= steps.length &&
		steps.every((step, at) => {
			const other = stored[at];

			return step.do === 'hand' ? other?.do === 'hand' : other?.do !== 'hand' && isDeepStrictEqual(step, other);
		});

	/**
	 * Plays the stored steps still to play, from where the page is. A step by hand gets the designer's turn, the same
	 * one `hand_over` gives; every step played is added to the session's steps as it goes.
	 */
	async function playRecipe(
		screenId: string,
		stored: { steps: RecipeStep[]; end: EndCheck },
		rest: RecipeStep[]
	): Promise<Outcome> {
		const detail = short(screenId);
		/** What the play stopped with at a step by hand, when it did. */
		const hand: { stopped: Outcome | null } = { stopped: null };
		/** How many of `rest` are in the session's steps. */
		let added = 0;
		const addUpTo = (count: number) => {
			for (; added < count; added++) {
				const step = rest[added];

				if (step) steps.push(step);
			}
		};
		const failed = (why: string, notes: string[] = []) => refused([why, ...notes, sentences.goOn].join(' '), detail);

		const onHand = async (step: RecipeStep, at: number): Promise<string | null> => {
			const old = step.hand;
			const stop = (outcome: Outcome) => {
				hand.stopped = outcome;

				return outcome.text;
			};

			if (!old) return stop(failed('A step by hand has nothing to ask the designer.'));

			if (windowClosed || closing) return stop(closedAnswer());

			if (handOvers >= maxHandOvers) return stop(refused(sentences.handLimit, short(old.reason)));

			handOvers++;
			addUpTo(at);

			const asked = startTurn('asked', old.reason, { screenId, lastNote: old.note === '' ? null : old.note });
			const end = (await waitFor(asked, null, closedEnd)) ?? closedEnd;

			if (!(await takeBack(asked, end))) return stop(closedAnswer());

			if (end.how === 'skip') {
				letGo();

				return stop(
					refused(end.why === 'skipped' ? sentences.skipped : sentences.timedOut(old.reason), short(old.reason))
				);
			}

			const { page, guard } = await open();
			const made = await handStepOf(asked, end.note, page, guard);

			// The designer's new words, else the ones of last time.
			if (made.note === '') made.note = old.note;

			steps.push({ do: 'hand', hand: made });
			added = at + 1;
			letGo();

			if (made.end.path !== old.end.path || made.end.heading !== old.end.heading) {
				return stop(failed(`${handSentences.differs}.`));
			}

			return null;
		};

		// A step by hand needs the visible browser; the play goes on in the page it moves into.
		if (rest.some((step) => step.do === 'hand')) {
			if (closing) return refused(sentences.closedTools, '');

			await makeVisible();
		}

		const { page, guard, settle: settled } = await open();
		const played = await playSteps(page, rest, {
			...playOptions(),
			guard,
			settle: settled,
			onHand,
			...(usesSession ? { sessionGone } : {}),
		});

		if (windowClosed) return closedAnswer();

		const notes = dialogNotes(guard);

		if (!played.ok) {
			addUpTo(played.at);

			if (hand.stopped) return hand.stopped;

			if (played.expired) return refused(sentences.expired, detail);

			return failed(played.reason, notes);
		}

		addUpTo(rest.length);

		const recovered = await backOnHost(page);
		const refusal = guard.takeRefusal() ?? (recovered ? null : sentences.offHost);

		if (refusal) return failed(refusal, notes);

		const login = await onLoginPage(page);
		let why: string | null;

		try {
			const seen = await endOfPage(page, guard.status());

			why =
				login === null
					? "Couldn't read the page it ended on."
					: matchesEnd(stored.end, { ...seen, path: coverStored(seen.path), loginPage: login }, true);
		} catch {
			why = "Couldn't read the page it ended on.";
		}

		if (why !== null) return failed(`The stored steps ended on another page: ${why.replace(/\.$/, '')}.`, notes);

		return {
			text: [`Played the stored steps. Now on ${where(page, guard)}. Call capture("${screenId}").`, ...notes].join(' '),
			isError: false,
			detail,
		};
	}

	/**
	 * `replay`: the stored steps of a screen, played in the live page. When they hold a step by hand the play is kept, like
	 * a turn: the call waits for it until its deadline, and whichever call is there when it ends, or the next one, answers.
	 */
	async function replayTool(args: Record<string, unknown>, deadline: number): Promise<Outcome> {
		const { screenId } = args;
		const detail = short(String(screenId ?? ''));
		const stored =
			typeof screenId === 'string' &&
			settings.screens.some((screen) => screen.id === screenId) &&
			Object.hasOwn(settings.recipes, screenId)
				? settings.recipes[screenId]
				: undefined;

		if (typeof screenId !== 'string' || !stored) return refused(sentences.noSteps(detail), detail);

		if (!continuesFrom(stored.steps)) return refused(sentences.noContinue(detail), detail);

		if (overBudget || actions >= settings.stepBudget) {
			overBudget = true;

			return refused(sentences.budget, detail);
		}

		actions++;

		const rest = stored.steps.slice(steps.length);

		const kept: Replay = {
			screenId,
			hand: rest.some((step) => step.do === 'hand'),
			end: null,
			over: Promise.resolve(),
		};

		kept.over = playRecipe(screenId, stored, rest)
			.catch(() =>
				refused("Couldn't replay: the browser did not answer. Call look() to see where the page is.", detail)
			)
			.then((answer) => {
				kept.end = answer;
			});
		replaying = kept;

		const end = await waitFor(kept, deadline - Date.now(), closedAnswer());

		if (end === null) return stillOpen(kept);

		replaying = null;
		outline = [];

		return end;
	}

	async function handle(name: string, args: Record<string, unknown>, deadline: number): Promise<Outcome> {
		if (!toolNames.includes(name as ToolName)) return refused(`Unknown tool: ${short(name)}.`, '');

		if (expired) return refused(sentences.expired, '');

		if (windowClosed) return closedAnswer();

		try {
			// A window closed between two turns is as good as one closed in a turn.
			if (visibleBrowser && (await open()).page.isClosed()) {
				await windowGone();

				return closedAnswer();
			}

			let met: Turn | null = null;

			// A pause takes hold here, at the next call. One asked while the designer has the page is dropped.
			if (!replaying && (await takePause(runDir)) && !turn && !closing) {
				met = startTurn('paused', handSentences.pausedByYou);
			}

			// A replay with a step by hand is kept: only a call about the wait looks in on it, and whichever call is there
			// when it ends, or the next one, gets its answer.
			if (replaying) {
				const kept = replaying;

				// The designer's wait is looked in on by `hand_over`; a play that is not at one, by `replay` of the same screen.
				const own = (name === 'hand_over' && kept.hand) || (name === 'replay' && args['screenId'] === kept.screenId);

				if (kept.end === null && !own) return stillOpen(kept);

				const end = await waitFor(kept, deadline - Date.now(), closedAnswer());

				if (end === null) return stillOpen(kept);

				replaying = null;
				outline = [];

				return end;
			}

			if (turn) {
				const waited = turn;
				const own = name === 'hand_over' || waited === met;

				// While the designer has the page, a call that is not about the wait does nothing.
				if (waited.end === null && !own) return stillWaiting();

				const end = await endOf(waited, deadline - Date.now());

				if (end === null) return stillWaiting();

				if (!(waited === met && end.how === 'continue')) return await answerEnd(waited, end);

				// The pause ended while the call that met it was waiting: it runs as if nothing happened, if there is
				// time for it. If not, the turn is left as it is, for the next call to answer.
				if (deadline - Date.now() < reserveMs) return stillWaiting();

				if (!(await takeBack(waited, end))) return closedAnswer();

				letGo();
			}

			if (name === 'hand_over') return await handOver(args, deadline);
			if (name === 'look') return await look();
			if (name === 'capture') return await capture(args);
			if (name === 'replay') return await replayTool(args, deadline);

			return await act(name as Actions, args);
		} catch {
			return refused(`Couldn't ${name}: the browser did not answer. Call look() to see where the page is.`, '');
		}
	}

	async function call(name: string, args: Record<string, unknown>, deadline: number): Promise<ToolResult> {
		const afterCapture = lastCapture;
		const outcome = await handle(name, args ?? {}, deadline);
		// What Claude reads goes through the same detectors as look(): names, dialogs, quoted text. Then the parts
		// a step by hand brought into an address are covered; a path was covered where it was made.
		const shown = (text: string) => covered.coverText(maskString(text, enabled).text);
		const text = shown(outcome.text);

		await appendLog(runDir, {
			tool: short(name, 40),
			detail: shown(outcome.detail),
			refused: outcome.isError ? text : null,
			afterCapture,
		});

		const flow = await opened?.catch(() => null);

		if (flow) await writeBlocked(runDir, blocked(flow));

		return { text, isError: outcome.isError };
	}

	return {
		call(name, args) {
			// A call stays open this long from the moment it comes in, whatever it waits behind.
			const deadline = Date.now() + chunkMs;

			if (closing) return Promise.resolve({ text: sentences.closedTools, isError: true });

			// One at a time: the tools share one page.
			const result = queue.then(() =>
				closing ? { text: sentences.closedTools, isError: true } : call(name, args, deadline)
			);

			queue = result.catch(() => undefined);

			return result;
		},

		close() {
			closing ??= (async () => {
				const waiting = turn;

				// Every wait of a call ends; a turn in progress ends with its window.
				closeStarted();

				try {
					// A window the designer has closes at once. Any other call in flight finishes first, so a screenshot
					// being taken when Cancel came is kept; nothing after it, a failed write included, may skip the close.
					if (waiting && waiting.end === null) await closeFlow();

					await queue;

					const flow = await opened?.catch(() => null);

					// The run folder may be gone already (the run was cancelled): there is nothing to write to.
					await writeBlocked(runDir, flow ? blocked(flow) : []).catch(() => undefined);
				} finally {
					await closeFlow();
					await waiting?.over;
					await turn?.over;
					await replaying?.over;
					// A turn that was still starting its browser has closed it by now.
					await closeFlow();
				}
			})();

			return closing;
		},
	};
}
