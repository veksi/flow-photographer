# Flows Search and Filter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Flows panel gets a search box and filters, and **Take screenshots** takes exactly the screens the filter shows.

**Architecture:** One pure function matches flows and screens against a filter, from records the window already loads. The filter is kept per project in the query cache, so the header's button and the Flows panel read the same one and it outlives a visit to another project. A run for a filter is a `screens` scope, which main already checks. Nothing changes in main, the bridge or storage.

**Tech Stack:** React 19 window with Vitest and Testing Library, TanStack Query, Tailwind tokens from `src/renderer/styles.css`.

**Spec:** `docs/superpowers/specs/2026-12-08-flows-filter-design.md`

## Global Constraints

- Window code only: no file under `src/main/`, `src/preload/` or `src/shared/` changes.
- Erasable TypeScript only (no `enum`, `namespace`, parameter properties); `.ts` / `.tsx` in imports.
- Values as text in JSX. No `dangerouslySetInnerHTML`, never an `href` or `src` from data.
- Colours only through the tokens in `styles.css`, the font is Inter. Both themes must read well.
- Dependencies: none added.
- New tests at the top level of a test file (plain `test(...)`, no new `describe`), also in files whose older tests sit in `describe`.
- Copy (exact):
  - search box placeholder and `aria-label`: `Search flows and screens`
  - menus: `Access`, `Status`, `Screenshots`, `Design`, `More`
  - Access: the labels of `accessLabels` (`Logged in`, `Logged out`, `Not sure`). Ruling: the spec says "Unknown", the app's own label wins.
  - Status: `Ready`, `New`, `Not found in last scan`, `Ignored`, `Deleted`
  - Screenshots: `No screenshot`, `Couldn't reach`, `Changed`, `Outdated`
  - Design: `Linked to a design`, `Not linked`
  - More, in three groups: `Kind` (`Page`, `State`), `Figma` (`Placed`, `Not placed`), `Added by` (`Scan`, `You`)
  - a menu item: `<label> · <count>`, e.g. `Ignored · 3`
  - chip remove button: `aria-label` `Remove filter: <label>`
  - summary: `5 of 48 flows · 14 screens` (`1 screen`), and the button `Clear`
  - row: `2 of 9 screens match`
  - nothing matches: `No flows match these filters.` with the button `Clear filters`
  - no active flow, no filter, hidden ones exist: `No active flows. Choose Ignored or Deleted under Status to bring one back.`
  - header button with a filter: `Take screenshots (14 screens)`, `Take screenshots (1 screen)`
  - run sheet line: `Only the screens that match your filter.`
  - row camera, partly matching flow: `aria-label` `Take the 2 matching screens of this flow` (`Take the 1 matching screen of this flow`)
  - outdated link: text `14 outdated`, `aria-label` `Show the 14 outdated screens` (`Show the 1 outdated screen`)
- Gate per task: `pnpm format && pnpm typecheck && pnpm lint && pnpm format:check && pnpm test`, with no skipped and no cancelled test.
- Commits: no attribution lines, no `Co-Authored-By`. Stage only the task's files by name; never `git add -A` or `.`; never stage `docs/superpowers/plans/*`, `review-handoff.md` or `brief.md`. Never push, never merge.

## Review Focus

1. **A record that hasn't loaded yet.** The screenshot record, the outdated report, the design links or the Figma frames are still `undefined` while a filter that reads them is set. Expected: that filter matches no screen and the Take button is off, never a run on a guess ("No screenshot" must not match every screen). Test in Task 1.
2. **Search text that looks like a pattern.** `(`, `[a-`, `\`, `.*`, an emoji, `Š` against `š`. Expected: plain text search, no error, case ignored. Test in Task 1.
3. **The Figma page is removed while a Figma choice is set.** The Figma menu group is gone, so the choice can't be seen or removed. Expected: the choice is dropped, the table is not narrowed by it. Test in Task 2.
4. **The "outdated" count and the rows disagree.** The outdated report can name a deleted screen or a screen of a hidden flow. Expected: the link's number is the number of screens the Outdated filter then shows and takes. Test in Task 5.
5. **The list changes under a set filter.** A run ends or a scan adds flows while "No screenshot" is set. Expected: the rows, the summary and the button's count follow the new records with no click. Test in Task 4.

---

## File Structure

| File                                                                  | What it is for                                                         |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `src/renderer/features/flows/flowFilter.ts` (new)                     | The filter's shape, the matching, the counts. No React.                |
| `src/renderer/features/flows/flowStatus.ts`                           | Gains the status key behind the pill.                                  |
| `src/renderer/features/flows/useFlowsView.ts` (new)                   | The project's filter in the query cache, and what it matches.          |
| `src/renderer/lib/queries.ts`                                         | The filter's query key.                                                |
| `src/renderer/ui/CheckMenu.tsx` (new)                                 | A button that opens a list of ticked choices.                          |
| `src/renderer/features/flows/FlowsFilterBar.tsx` (new)                | The search box, the menus, the chips and the summary line.             |
| `src/renderer/features/flows/FlowsCard.tsx`                           | Shows the bar and the matching flows; the Active / Hidden switch goes. |
| `src/renderer/features/flows/FlowsTable.tsx`, `FlowItem.tsx`          | The row's match count and its camera button.                           |
| `src/renderer/features/projects/ProjectHeader.tsx`, `ProjectPage.tsx` | The Take button's count, the outdated link.                            |
| `src/renderer/features/capture/CaptureSheet.tsx`                      | The line that says a run is narrowed.                                  |
| `src/renderer/features/capture/outdated.ts` (+ test)                  | Deleted: the filter replaces it.                                       |
| `README.md`                                                           | Flows, Screenshots and Keeping screenshots up to date.                 |

---

### Task 1: The matching

**Files:**

- Create: `src/renderer/features/flows/flowFilter.ts`
- Modify: `src/renderer/features/flows/flowStatus.ts`
- Test: `src/renderer/features/flows/flowFilter.test.ts`, `src/renderer/features/flows/flowStatus.test.ts`

**Interfaces:**

- Produces, in `flowStatus.ts`:

```ts
export const statusChoices = ['ready', 'new', 'missing', 'ignored', 'deleted'] as const;
export type StatusChoice = (typeof statusChoices)[number];
export const statusLabels: Record<StatusChoice, string>; // the Status copy above
/** The same order of checks `flowStatus` has today: deleted, ignored, missing, new, else ready. */
export function statusChoice(flow: Flow, scannedAt: string | null): StatusChoice;
```

`flowStatus` keeps its signature and result, and is built on `statusChoice` and `statusLabels`.

- Produces, in `flowFilter.ts`:

```ts
export const shotChoices = ['none', 'couldnt', 'changed', 'outdated'] as const;
export type ShotChoice = (typeof shotChoices)[number];
export const designChoices = ['linked', 'unlinked'] as const;
export type DesignChoice = (typeof designChoices)[number];
export const figmaChoices = ['placed', 'unplaced'] as const;
export type FigmaChoice = (typeof figmaChoices)[number];

export interface FlowFilter {
	text: string;
	access: Access[];
	status: StatusChoice[];
	kind: ScreenKind[];
	shots: ShotChoice[];
	design: DesignChoice[];
	figma: FigmaChoice[];
	origin: Screen['origin'][];
}
export const emptyFilter: FlowFilter;
/** Any text besides spaces, or any choice. */
export function isFiltering(filter: FlowFilter): boolean;

/** What the matching reads. A record is `undefined` until its query has loaded. */
export interface FilterData {
	list: FlowList;
	captures: CaptureRecord | undefined;
	outdated: OutdatedReport | undefined;
	links: Record<string, DesignLink> | undefined;
	frames: FigmaFrames | undefined;
}
/** A flow to show: its matching live screens, in order, and how many live screens it has. */
export interface FlowMatch {
	flow: Flow;
	screens: Screen[];
	live: number;
}
export function matchFlows(data: FilterData, filter: FlowFilter): FlowMatch[];
/** The matching screens of the active flows, in list order: what a run takes. */
export function matchRefs(matches: FlowMatch[]): ScreenRef[];

export interface ChoiceCounts {
	access: Record<Access, number>;
	status: Record<StatusChoice, number>;
	kind: Record<ScreenKind, number>;
	shots: Record<ShotChoice, number>;
	design: Record<DesignChoice, number>;
	figma: Record<FigmaChoice, number>;
	origin: Record<Screen['origin'], number>;
}
/** How many there are of each choice in the whole project, whatever the filter is. */
export function countChoices(data: FilterData): ChoiceCounts;
```

**Rules the tests pin** (key = `screenStoreKey(flow.id, screen.id)`):

- `none`: `captures.screens[key]` is missing or has no entry in `captures`.
- `couldnt`: `captures.screens[key].last?.outcome` is `couldnt` or `recipe-broke`.
- `changed`: any entry of `captures.screens[key].captures` has `compare?.result === 'changed'`.
- `outdated`: `outdated.screens[key]?.state` is `outdated` or `maybe-outdated`.
- `linked` / `unlinked`: `key` is or isn't in `links`.
- `placed` / `unplaced`: `frames[key]` has or hasn't at least one variant.
- A screen can carry several Screenshots choices at once. It passes when any chosen one applies.
- A set screen filter whose record is `undefined` passes no screen.
- `status: []` passes the flows whose `state` is `active`. With choices, it passes the flows whose `statusChoice` is chosen.
- Text is trimmed and compared lower-cased with `includes`. Found in `flow.name` or `flow.start`: every live screen of the flow passes. Otherwise a screen passes when its `name` holds it.
- A deleted screen never matches and is not in `live`.
- A flow with no matching screen is left out, except: a flow with no live screens stays while `kind`, `shots`, `design`, `figma` and `origin` are all empty and the text is empty or found in its name or start.
- `countChoices`: `access` and `status` count flows (all of them, hidden too). The others count live screens of active flows. A count whose record is `undefined` is 0.

- [ ] **Step 1: Write the failing tests** in `flowStatus.test.ts` (append at the top level) and a new `flowFilter.test.ts`.

`flowStatus.test.ts`, with a local `flow(overrides)` helper if the file has none:

```ts
test.each([
	[{ state: 'deleted' as const, missing: true }, 'deleted'],
	[{ state: 'ignored' as const }, 'ignored'],
	[{ missing: true }, 'missing'],
	[{ addedAt: '2026-11-01T10:00:00.000Z' }, 'new'],
	[{}, 'ready'],
])('statusChoice: %j is %s', (overrides, expected) => {
	expect(statusChoice(flow(overrides), '2026-11-01T10:00:00.000Z')).toBe(expected);
});

test('statusLabels: the labels the pill shows, in the order of statusChoices', () => {
	expect(statusChoices.map((choice) => statusLabels[choice])).toEqual([
		'Ready',
		'New',
		'Not found in last scan',
		'Ignored',
		'Deleted',
	]);
});
```

`flowFilter.test.ts`: a fixture of four flows, built with small local helpers `flow(id, overrides, screens)` and `screen(id, overrides)`:

| Flow | Name, start               | Access     | State   | Screens (id: name, kind, origin)                                                  |
| ---- | ------------------------- | ---------- | ------- | --------------------------------------------------------------------------------- |
| `a`  | `Create offer`, `/offers` | logged-in  | active  | `a0`: Offer list, page, scan · `a1`: Empty list, state, scan · `a2`: Old, deleted |
| `b`  | `Log in`, `/login`        | logged-out | active  | `b0`: Login, page, scan · `b1`: Wrong password, state, designer                   |
| `c`  | `Reports`, `/reports`     | unknown    | ignored | `c0`: Report, page, scan                                                          |
| `d`  | `Empty`, `/empty`         | logged-in  | active  | none                                                                              |

Records: `a0` has a capture with `compare.result: 'changed'` and is `outdated`; `a1` has `last.outcome: 'couldnt'` and no capture; `b0` has a capture with `compare.result: 'same'`, is `maybe-outdated`, is linked and has a frame; `b1` has nothing; `a2` (deleted) is `outdated`; `c0` is `outdated`.

Write a helper `ids(matches)` that returns `matches.map(({ flow, screens }) => [flow.id, screens.map((s) => s.id)])`. Tests, each with these assertions:

```ts
test('matchFlows: no filter shows the active flows with their live screens', () => {
	expect(ids(matchFlows(data, emptyFilter))).toEqual([
		['a', ['a0', 'a1']],
		['b', ['b0', 'b1']],
		['d', []],
	]);
	expect(matchFlows(data, emptyFilter)[0].live).toBe(2);
});
test('matchFlows: choices in one filter add up', () => {
	expect(ids(matchFlows(data, { ...emptyFilter, access: ['logged-out', 'unknown'] }))).toEqual([['b', ['b0', 'b1']]]);
});
test('matchFlows: different filters narrow each other', () => {
	expect(ids(matchFlows(data, { ...emptyFilter, access: ['logged-in'], shots: ['outdated'] }))).toEqual([
		['a', ['a0']],
	]);
});
test('matchFlows: a screen filter keeps only its screens, and the flow still shows', () => {
	const [a] = matchFlows(data, { ...emptyFilter, kind: ['state'], access: ['logged-in'] });
	expect([a.screens.map((s) => s.id), a.live]).toEqual([['a1'], 2]);
});
test.each([
	[
		{ shots: ['none'] },
		[
			['a', ['a1']],
			['b', ['b1']],
		],
	],
	[{ shots: ['couldnt'] }, [['a', ['a1']]]],
	[{ shots: ['changed'] }, [['a', ['a0']]]],
	[
		{ shots: ['outdated'] },
		[
			['a', ['a0']],
			['b', ['b0']],
		],
	],
	[{ shots: ['changed', 'couldnt'] }, [['a', ['a0', 'a1']]]],
	[{ design: ['linked'] }, [['b', ['b0']]]],
	[
		{ design: ['unlinked'] },
		[
			['a', ['a0', 'a1']],
			['b', ['b1']],
		],
	],
	[{ figma: ['placed'] }, [['b', ['b0']]]],
	[
		{ figma: ['unplaced'] },
		[
			['a', ['a0', 'a1']],
			['b', ['b1']],
		],
	],
	[{ origin: ['designer'] }, [['b', ['b1']]]],
] as const)('matchFlows: %j', (part, expected) => {
	expect(ids(matchFlows(data, { ...emptyFilter, ...part }))).toEqual(expected);
});
test('matchFlows: text in a flow name or start passes all its screens, text in a screen name only that screen', () => {
	expect(ids(matchFlows(data, { ...emptyFilter, text: '  OFFERS ' }))).toEqual([['a', ['a0', 'a1']]]);
	expect(ids(matchFlows(data, { ...emptyFilter, text: 'password' }))).toEqual([['b', ['b1']]]);
	expect(ids(matchFlows(data, { ...emptyFilter, text: 'list' }))).toEqual([['a', ['a0', 'a1']]]);
});
test('matchFlows: Status with choices shows hidden flows, and only the chosen', () => {
	expect(ids(matchFlows(data, { ...emptyFilter, status: ['ignored'] }))).toEqual([['c', ['c0']]]);
	expect(ids(matchFlows(data, { ...emptyFilter, status: ['ready', 'ignored'] })).map(([id]) => id)).toEqual([
		'a',
		'b',
		'c',
		'd',
	]);
});
test('matchFlows: a flow with no screens hides once a screen filter or a text that is not its own is set', () => {
	expect(ids(matchFlows(data, { ...emptyFilter, kind: ['page'] })).map(([id]) => id)).toEqual(['a', 'b']);
	expect(ids(matchFlows(data, { ...emptyFilter, text: 'empty' }))).toEqual([
		['a', ['a1']],
		['d', []],
	]);
});
test('matchFlows: a filter whose record has not loaded matches nothing', () => {
	const loading = { ...data, captures: undefined, outdated: undefined, links: undefined, frames: undefined };
	for (const part of [
		{ shots: ['none'] },
		{ shots: ['outdated'] },
		{ design: ['unlinked'] },
		{ figma: ['unplaced'] },
	] as const)
		expect(matchFlows(loading, { ...emptyFilter, ...part })).toEqual([]);
	expect(ids(matchFlows(loading, { ...emptyFilter, kind: ['state'] }))).toEqual([
		['a', ['a1']],
		['b', ['b1']],
	]);
});
test.each(['(', '[a-', '\\', '.*', '🙂'])('matchFlows: the text %s is plain text', (text) => {
	expect(matchFlows(data, { ...emptyFilter, text })).toEqual([]);
});
test('matchFlows: text ignores case beyond ASCII', () => {
	const named = { ...data, list: { ...data.list, flows: [flow('s', { name: 'Šifrarnik' }, [screen('s0')])] } };
	expect(ids(matchFlows(named, { ...emptyFilter, text: 'šIFRA' }))).toEqual([['s', ['s0']]]);
});
test('matchRefs: the matching screens of active flows only, in list order', () => {
	expect(matchRefs(matchFlows(data, { ...emptyFilter, status: ['ready', 'ignored'], shots: ['outdated'] }))).toEqual([
		{ flowId: 'a', screenId: 'a0' },
		{ flowId: 'b', screenId: 'b0' },
	]);
});
test('countChoices: flows for Access and Status, live screens of active flows for the rest', () => {
	const counts = countChoices(data);
	expect(counts.access).toEqual({ 'logged-in': 2, 'logged-out': 1, unknown: 1 });
	expect(counts.status).toEqual({ ready: 3, new: 0, missing: 0, ignored: 1, deleted: 0 });
	expect(counts.kind).toEqual({ page: 2, state: 2 });
	expect(counts.shots).toEqual({ none: 2, couldnt: 1, changed: 1, outdated: 2 });
	expect(counts.design).toEqual({ linked: 1, unlinked: 3 });
	expect(counts.figma).toEqual({ placed: 1, unplaced: 3 });
	expect(counts.origin).toEqual({ scan: 3, designer: 1 });
});
test('isFiltering: spaces alone are no filter', () => {
	expect(isFiltering({ ...emptyFilter, text: '  ' })).toBe(false);
	expect(isFiltering({ ...emptyFilter, kind: ['page'] })).toBe(true);
});
```

- [ ] **Step 2: Run them and see them fail.** `pnpm exec vitest run src/renderer/features/flows/flowFilter.test.ts src/renderer/features/flows/flowStatus.test.ts`. Expected: FAIL, `flowFilter.ts` not found and `statusChoice` not exported.
- [ ] **Step 3: Implement** `statusChoice`, `statusChoices` and `statusLabels` in `flowStatus.ts`, and `flowFilter.ts` as the Interfaces block says. One private helper that works out a screen's choices from the records serves both `matchFlows` and `countChoices`.
- [ ] **Step 4: Run them and see them pass**, same command. Then the gate.
- [ ] **Step 5: Commit.**

```bash
git add src/renderer/features/flows/flowFilter.ts src/renderer/features/flows/flowFilter.test.ts src/renderer/features/flows/flowStatus.ts src/renderer/features/flows/flowStatus.test.ts
git commit -m "feat: match flows and screens against a filter"
```

---

### Task 2: The project's filter and what it matches

**Files:**

- Create: `src/renderer/features/flows/useFlowsView.ts`
- Modify: `src/renderer/lib/queries.ts` (`keys`, `projectQueryKeys`)
- Test: `src/renderer/features/flows/useFlowsView.test.tsx`

**Interfaces:**

- Consumes: everything Task 1 produces; `useFlows`, `useCaptures`, `useOutdated(id, false)`, `useDesignLinks`, `useFigmaFrames`.
- Produces, in `queries.ts`: `keys.flowsFilter: (id: string) => ['flowsFilter', id]`, also listed in `projectQueryKeys`, so deleting a project drops its filter.
- Produces, in `useFlowsView.ts`:

```ts
export interface FlowsView {
	/** The filter in use. Its Figma choices are empty when the project has no Figma page. */
	filter: FlowFilter;
	setFilter: (next: FlowFilter) => void;
	filtering: boolean;
	/** Empty until the flow list has loaded. */
	matches: FlowMatch[];
	/** What a run for the filter takes. */
	refs: ScreenRef[];
	/** Null until the flow list has loaded. */
	counts: ChoiceCounts | null;
	/** How many flows the Status choice alone leaves: the "of 48" in the summary. */
	total: number;
}
export function useFlowsView(project: Project): FlowsView;
```

The filter is a query with `queryFn: skipToken` and `initialData: emptyFilter`, written with `client.setQueryData`, the way `useScan` keeps a scan's state. `total` is `matchFlows(data, { ...emptyFilter, status: filter.status }).length`.

- [ ] **Step 1: Write the failing tests** in `useFlowsView.test.tsx`, with a small `Probe` component that calls the hook and shows `refs.length`, `matches.length`, `total` and `filter.figma.join()` as text, plus buttons that call `setFilter`.

```tsx
test('useFlowsView: the filter is kept per project in the query cache', async () => {
	// Render Probe for project 'alpha' with a shared client, set { kind: ['state'] }, unmount.
	// Render Probe for project 'beta' with the same client: filtering is false.
	// Render Probe for 'alpha' again with the same client: kind is still ['state'].
});
test('useFlowsView: deleting the project drops its filter', () => {
	// After setFilter, expect projectQueryKeys('alpha') to contain keys.flowsFilter('alpha').
});
test('useFlowsView: a Figma choice is dropped when the project has no Figma page', async () => {
	// Project with figmaPage set: set { figma: ['placed'] } and see it in filter.figma.
	// Re-render with the same client and figmaPage: null: filter.figma is empty, filtering is false,
	// and matches are those of no filter.
});
test('useFlowsView: refs and total follow the records', async () => {
	// getFlows: two active flows of two screens; getCaptures: one screen captured.
	// Set { shots: ['none'] }: refs.length is 3, matches.length is 2, total is 2.
	// client.setQueryData(keys.captures('alpha'), <all four captured>): refs.length becomes 0 with no click.
});
```

Write each test's body in full from its comments, using `renderWithApp`, `fakeBridge` and `projectFixture` from `src/renderer/test/`.

- [ ] **Step 2: Run them and see them fail.** `pnpm exec vitest run src/renderer/features/flows/useFlowsView.test.tsx`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the key and `useFlowsView`.
- [ ] **Step 4: Run them and see them pass.** Then the gate.
- [ ] **Step 5: Commit.**

```bash
git add src/renderer/features/flows/useFlowsView.ts src/renderer/features/flows/useFlowsView.test.tsx src/renderer/lib/queries.ts
git commit -m "feat: keep a filter per project and work out what it matches"
```

---

### Task 3: A menu of ticked choices

**Files:**

- Create: `src/renderer/ui/CheckMenu.tsx`
- Test: `src/renderer/ui/CheckMenu.test.tsx`

**Interfaces:**

- Produces:

```tsx
export interface CheckOption {
	value: string;
	label: string;
	count: number;
	/** A heading shown before the first option that names it. */
	group?: string;
}
/**
 * A small secondary button that opens a list of choices, each ticked or not. Choosing one keeps the list open.
 * Escape, Tab or a click elsewhere closes it; the arrow keys move between the choices.
 */
export function CheckMenu(props: {
	label: string;
	options: CheckOption[];
	chosen: readonly string[];
	onToggle: (value: string) => void;
}): JSX.Element;
```

- The button shows `label`, then ` · N` when N choices are ticked, has `aria-haspopup="menu"` and `aria-expanded`.
- The list is `role="menu"` with `aria-label={label}`. Each choice is a `button` with `role="menuitemcheckbox"`, `aria-checked`, the text `<label> · <count>` and the `check` icon when ticked. A group heading is plain text in an element with `role="presentation"`.
- Keyboard and focus follow `ui/Menu.tsx` (first item takes the focus on open; Escape stops the event and returns the focus to the button). Do not change `ui/Menu.tsx`.

- [ ] **Step 1: Write the failing tests.**

```tsx
test('CheckMenu: opens a list of ticked and unticked choices with their counts', async () => {
	// options Ready(3) and Ignored(1), chosen ['ignored'].
	// Button name is 'Status · 1'. After a click: menuitemcheckbox 'Ready · 3' is not checked, 'Ignored · 1' is checked.
});
test('CheckMenu: choosing calls onToggle with the value and keeps the list open', async () => {});
test('CheckMenu: the arrow keys move between the choices, and Escape closes and gives the focus back', async () => {});
test('CheckMenu: a click elsewhere closes the list', async () => {});
test('CheckMenu: a group heading shows once, before its first choice', async () => {
	// options with group 'Kind' twice and 'Figma' twice: getAllByText('Kind') has length 1.
});
```

Write each body in full from its name and comments.

- [ ] **Step 2: Run them and see them fail.** `pnpm exec vitest run src/renderer/ui/CheckMenu.test.tsx`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `CheckMenu`.**
- [ ] **Step 4: Run them and see them pass.** Then the gate.
- [ ] **Step 5: Commit.**

```bash
git add src/renderer/ui/CheckMenu.tsx src/renderer/ui/CheckMenu.test.tsx
git commit -m "feat: a menu of ticked choices"
```

---

### Task 4: The filter bar in the Flows panel

**Files:**

- Create: `src/renderer/features/flows/FlowsFilterBar.tsx`
- Modify: `src/renderer/features/flows/FlowsCard.tsx`, `FlowsTable.tsx`, `FlowItem.tsx`
- Modify: `README.md` (Flows and screens)
- Test: `src/renderer/features/flows/FlowsFilterBar.test.tsx`, `src/renderer/features/flows/FlowsCard.test.tsx`

**Interfaces:**

- Consumes: `useFlowsView` (Task 2), `CheckMenu` (Task 3), `statusLabels`, `accessLabels`, `Pill`.
- Produces:

```tsx
/** The search box, the five menus, a chip per choice in use, and the summary line with Clear. */
export function FlowsFilterBar(props: {
	filter: FlowFilter;
	counts: ChoiceCounts;
	/** Whether the Figma group shows under More. */
	hasFigmaPage: boolean;
	/** Shown while a filter is set. */
	summary: { flows: number; total: number; screens: number } | null;
	onChange: (next: FlowFilter) => void;
}): JSX.Element;
```

- `FlowsTable` takes `matches: FlowMatch[]` in place of `flows: Flow[]`, and passes each row `matching: number` and `live: number`. `FlowItem` shows `2 of 9 screens match` under its screen count when `matching < live`.
- `FlowsCard` keeps its props for now (`onTake` changes in Task 5). It calls `useFlowsView(project)` and shows `view.matches`. The `Segmented` switch and the `show` state go. In `onSaved`, when every saved flow is active, it removes `ignored` and `deleted` from `filter.status` (what "going back to Active" did).
- The search box looks like the one in `ScreensFilterBar.tsx`. Under More, the option values are `kind:page`, `kind:state`, `figma:placed`, `figma:unplaced`, `origin:scan`, `origin:designer`.
- The `max` for the bars is the largest `live` among the shown matches.

- [ ] **Step 1: Write the failing tests.**

`FlowsFilterBar.test.tsx`:

```tsx
test('FlowsFilterBar: typing in the search box changes the text', async () => {});
test('FlowsFilterBar: ticking a choice adds it, and its chip removes it', async () => {
	// Tick 'Logged in' under Access: onChange gets access ['logged-in'].
	// With filter.access ['logged-in'] a chip 'Logged in' shows; its 'Remove filter: Logged in' button sends access [].
});
test('FlowsFilterBar: More holds Kind, Figma and Added by, and Figma only with a Figma page', async () => {});
test('FlowsFilterBar: the summary and Clear show only while a filter is set', async () => {
	// summary { flows: 5, total: 48, screens: 14 } reads '5 of 48 flows · 14 screens'; Clear sends emptyFilter.
	// summary { flows: 1, total: 48, screens: 1 } reads '1 of 48 flows · 1 screen'.
	// summary null: no Clear button.
});
```

`FlowsCard.test.tsx`, appended at the top level. The tests at lines 304, 324, 374, 391 and 593 use the **Show** switch: rewrite each to reach hidden flows through Status (tick `Ignored` and `Deleted`), keeping what they assert about pills, Restore and Include again. New tests:

```tsx
test('the filter: a partly matching flow says how many of its screens match', async () => {
	// Flow a with a page and a state; tick 'State' under More. Row 'Flow a' holds '1 of 2 screens match'.
});
test('the filter: nothing matching says so, and Clear filters brings the flows back', async () => {
	// Search 'zzz': 'No flows match these filters.' Click 'Clear filters': rows are back, the box is empty.
});
test('the filter: Status shows hidden flows with their count, and none are shown without it', async () => {
	// hiddenList(): rows a and b only. Status menu has 'Ignored · 1' and 'Deleted · 1'. Tick Ignored: only row c.
});
test('the filter: restoring the last hidden flow drops the hidden Status choices', async () => {});
test('the filter: with every flow hidden and no filter, the panel says where to find them', async () => {
	// 'No active flows. Choose Ignored or Deleted under Status to bring one back.'
});
test('the filter: the rows follow a run that ends while a filter is set', async () => {
	// Two flows, none captured. Tick 'No screenshot': both rows. Set keys.captures in the client so flow a's
	// screen has a capture: only row b is left, and the summary reads '1 of 2 flows · 1 screen'.
});
```

Write each body in full from its name and comments.

- [ ] **Step 2: Run them and see them fail.** `pnpm exec vitest run src/renderer/features/flows`. Expected: FAIL in the new and rewritten tests.
- [ ] **Step 3: Implement** `FlowsFilterBar`, the row's match line, and the changes in `FlowsCard` and `FlowsTable`.
- [ ] **Step 4: Update `README.md`.** In "Flows and screens": hidden flows are found under **Status** in the Flows panel (not "Hidden"), and one short paragraph says what the search box and the filters do. Plain sentences, no em dash.
- [ ] **Step 5: Run the folder's tests and see them pass.** Then the gate.
- [ ] **Step 6: Commit.**

```bash
git add src/renderer/features/flows/FlowsFilterBar.tsx src/renderer/features/flows/FlowsFilterBar.test.tsx src/renderer/features/flows/FlowsCard.tsx src/renderer/features/flows/FlowsCard.test.tsx src/renderer/features/flows/FlowsTable.tsx src/renderer/features/flows/FlowItem.tsx README.md
git commit -m "feat: search and filter the Flows panel"
```

---

### Task 5: Take screenshots follows the filter

**Files:**

- Modify: `src/renderer/features/projects/ProjectPage.tsx`, `ProjectHeader.tsx`
- Modify: `src/renderer/features/flows/FlowsCard.tsx`, `FlowsTable.tsx`, `FlowItem.tsx`
- Modify: `src/renderer/features/capture/CaptureSheet.tsx`
- Delete: `src/renderer/features/capture/outdated.ts`, `src/renderer/features/capture/outdated.test.ts`
- Modify: `README.md` (Screenshots, Keeping screenshots up to date)
- Test: `src/renderer/features/projects/ProjectPage.test.tsx`, `src/renderer/features/flows/FlowsCard.test.tsx`, `src/renderer/features/capture/CaptureSheet.test.tsx`

**Interfaces:**

- Consumes: `useFlowsView` (Task 2): `filtering`, `refs`, `matches`, `counts`, `filter`, `setFilter`.
- `CaptureSheet` gains `filtered?: boolean`. When true it shows `Only the screens that match your filter.` under the count line. `FlowEditorDialogs.tsx` does not pass it.
- `FlowsCard`'s `onTake` becomes `(scope: CaptureScope, filtered: boolean) => void`. For a row: all of the flow's live screens match gives `{ kind: 'flows', flowIds: [flow.id] }` and `false`; only some match gives `{ kind: 'screens', screens: <that flow's matching refs> }` and `true`.
- `ProjectPage` keeps `taking` as `{ scope: CaptureScope; filtered: boolean } | null`. The header's button opens `{ kind: 'project' }` and `false` with no filter, and `{ kind: 'screens', screens: view.refs }` and `true` with one.
- `ProjectHeader` takes `takeCount: number | null` (null with no filter), `outdatedCount: number` and `onShowOutdated: () => void` in place of `onRetakeOutdated`. `TakeButton` shows the count and is off when it is 0. `RetakeButton` is removed. The outdated link is a small ghost `Button` in its place, shown when `outdatedCount > 0`.
- `outdatedCount` is `view.counts?.shots.outdated ?? 0`. `onShowOutdated` sets the filter to `{ ...emptyFilter, shots: ['outdated'] }`.
- `ProjectPage` keeps calling `useOutdated(project.id, true)`, so the report is asked for again each time the page opens, and keeps showing `outdated.notice`.

- [ ] **Step 1: Write the failing tests.**

`ProjectPage.test.tsx`: in the `Re-take outdated` block, keep "asks what is outdated on render, and again after a scan and after a run end" as it is. Remove the other three tests of that block and add these at the top level, reusing that block's `report`, `variants` and bridge (move them to the top level):

```tsx
test('the outdated link counts what the Outdated filter shows, and sets it', async () => {
	// Header buttons read ['Edit project', 'Share', 'Take screenshots', '2 outdated', 'Refresh'].
	// Click 'Show the 2 outdated screens': the chip 'Outdated' shows, row 'Flow a' says '1 of 3 screens match', row 'Flow b' says '1 of 2 screens match',
	// and the header button reads 'Take screenshots (2 screens)'.
});
test('the outdated link leaves out deleted screens and hidden flows', async () => {
	// Report marks a0 outdated, a deleted screen of a outdated, and a screen of an ignored flow outdated.
	// The link reads '1 outdated'.
});
test('no outdated link when nothing is outdated, even with screens that can’t be told', async () => {});
test('with a filter, Take screenshots starts a run for exactly the matching screens', async () => {
	// Set the Outdated filter through the link, click 'Take screenshots (2 screens)'.
	// The sheet shows '2 flows · 2 screens × 2 variants = 4 screenshots' and 'Only the screens that match your filter.'
	// Start: startCapture('alpha', { kind: 'screens', screens: [{ flowId: 'a', screenId: 'a0' }, { flowId: 'b', screenId: 'b1' }] }, variants, false).
});
test('with no filter, Take screenshots starts a project run and the sheet has no filter line', async () => {});
test('a filter that shows only hidden flows turns Take screenshots off', async () => {
	// One active and one ignored flow. Tick 'Ignored' under Status: button 'Take screenshots (0 screens)' is disabled.
});
test('the filter is still set after a visit to another project', async () => {
	// Shared client. Render the page for 'alpha', search 'offer', unmount. Render for 'beta': the box is empty.
	// Render for 'alpha' again: the box holds 'offer'.
});
```

`FlowsCard.test.tsx`, at the top level:

```tsx
test('the camera of a partly matching flow takes its matching screens only', async () => {
	// Flow a with a page a-home and a state a-empty. Tick 'State'. The row's button is named
	// 'Take the 1 matching screen of this flow'; a click calls onTake({ kind: 'screens', screens: [{ flowId: 'a', screenId: 'a-empty' }] }, true).
});
test('the camera of a fully matching flow takes the flow, as before', async () => {
	// With the Access filter on: onTake({ kind: 'flows', flowIds: ['a'] }, false).
});
```

`CaptureSheet.test.tsx`, at the top level:

```tsx
test('says a filtered run is narrowed, and says nothing otherwise', () => {});
```

Write each body in full from its name and comments.

- [ ] **Step 2: Run them and see them fail.** `pnpm exec vitest run src/renderer/features/projects src/renderer/features/flows src/renderer/features/capture`. Expected: FAIL in the new tests.
- [ ] **Step 3: Implement** the changes of the Interfaces block. Delete `outdated.ts` and its test once nothing imports `outdatedRefs`.
- [ ] **Step 4: Update `README.md`.** "Screenshots": a run can also start from a filter, and then takes exactly the screens shown. "Keeping screenshots up to date": replace the **Re-take outdated** sentence with the outdated link, the Outdated filter and **Take screenshots**. Plain sentences, no em dash.
- [ ] **Step 5: Run the tests and see them pass.** Then the gate.
- [ ] **Step 6: Look at the window in both themes.** Needs a project with flows, so use your own data folder only if the app is closed; otherwise skip and say so in the report.

```bash
FLOW_SNAPSHOT=<scratch>/flows-dark.png FLOW_THEME=dark FLOW_VIEW=project pnpm start
FLOW_SNAPSHOT=<scratch>/flows-light.png FLOW_THEME=light FLOW_VIEW=project pnpm start
```

Expected: the project page opens with no filter set, the bar sits under the Flows heading, and nothing overlaps at the window's default width.

- [ ] **Step 7: Commit.**

```bash
git add src/renderer/features/projects/ProjectPage.tsx src/renderer/features/projects/ProjectHeader.tsx src/renderer/features/projects/ProjectPage.test.tsx src/renderer/features/flows/FlowsCard.tsx src/renderer/features/flows/FlowsCard.test.tsx src/renderer/features/flows/FlowsTable.tsx src/renderer/features/flows/FlowItem.tsx src/renderer/features/capture/CaptureSheet.tsx src/renderer/features/capture/CaptureSheet.test.tsx README.md
git rm src/renderer/features/capture/outdated.ts src/renderer/features/capture/outdated.test.ts
git commit -m "feat: Take screenshots follows the Flows filter"
```
