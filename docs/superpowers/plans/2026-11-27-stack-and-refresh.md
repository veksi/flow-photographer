# Stack detection, Refresh that only adds, hidden flows and possible duplicates: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app works out a project's frontend stack by itself, and a Refresh only ever adds to the designer's flow list: ignored and deleted items stay hidden but restorable, and a possible duplicate of a hidden item is asked about once.

**Architecture:** Three parts, each leaving a working app, so the work can stop after any of them. Part 1 (Tasks 1–4) reads `package.json` files in the main process, stores the stack on the project and feeds hints to the scan prompt. Part 2 (Tasks 5–8) changes the flow store: nothing is thrown away, a save never deletes by omission, and the merge never changes an existing item. Part 3 (Tasks 9–11) keeps suspected duplicates out of the list as pending conflicts, which a modal resolves.

**Tech Stack:** Electron 45 main process in TypeScript run as is (`node:test`), React 19 + Tailwind 4 + TanStack Query window (Vitest, Testing Library).

**Spec:** `docs/superpowers/specs/2026-11-27-stack-and-refresh-design.md`. The look follows the design canvas named there; the values a task needs are copied into the task.

## Global Constraints

- `pnpm typecheck`, `pnpm lint`, `pnpm format:check` and `pnpm test` pass after every task. Run `pnpm format` before each commit.
- Main-process code is erasable TypeScript, imports name `.ts` files, and has no build step. Tests sit next to the code.
- Detection reads only `package.json` files. It never reads `.env` files, never enters `node_modules`, and never throws: anything missing, unreadable or broken means "not detected".
- A scan never changes an existing flow or screen (name, start path, kind, order, state). The one exception: a flow's access that is still `unknown` and was not set by the designer may be filled in.
- A scan never re-adds a deleted flow or screen, and adds no screens to an ignored or deleted flow.
- Saving never deletes by leaving something out.
- A stored list holds at most 500 flows and 100 screens per flow, hidden items included.
- The window shows values as text in JSX. No `dangerouslySetInnerHTML`, no `href` or `src` built from data. No framework logos.
- Everything the window sends is checked in `src/main/ipc-input.ts` before a handler uses it.
- The scan's `claude` arguments keep the read-only tools, the deny rules and `--setting-sources user`.
- No new dependency. No project-specific data in the repo: fixtures use made-up names and `example.com`.
- Commit messages are plain English with no attribution lines. Never push.

## Review Focus

Each line has its test in the task named.

1. A `package.json` that is a folder, is not an object, or has `dependencies` as text or a list: detection answers `[]` and the project still saves (Task 1).
2. A save from a window whose list is older than the last scan (it lacks the flows the scan added): those flows are still there afterwards (Task 5).
3. Claude's `similarTo` naming a flow that is active, or an id that doesn't exist: no conflict, the item is added as usual (Task 9).
4. The same suspected duplicate returned by two scans in a row before the designer decides, or two new flows pointing at the same hidden flow: each scanned item is pending once (Task 9).
5. Resolving a conflict that is gone (decided in another window, its hidden flow restored, an unknown id): the list comes back unchanged and nothing throws (Task 10).

## File Structure

| File                                                                                                                           | Responsibility                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `src/shared/types.ts`                                                                                                          | `Stack`, `FlowState`, the new `Flow`/`Screen`/`FlowList` fields, `FlowEdit`/`ScreenEdit`, `Conflict`, `ConflictChoice` |
| `src/main/stack.ts` (new)                                                                                                      | `detectStacks`                                                                                                         |
| `src/main/flow-ids.ts` (new)                                                                                                   | `slug`, `uniqueId`, moved out of `flows.ts`                                                                            |
| `src/main/merge-scan.ts` (new)                                                                                                 | `mergeScan`, conflict detection, `ScanSummary`; moved out of `flows.ts`                                                |
| `src/main/flows.ts`                                                                                                            | parsing Claude's answer, the editor's save path, the store                                                             |
| `src/main/scan.ts`                                                                                                             | stack hints, the prompt, the `detecting` step, the done message                                                        |
| `src/main/projects.ts`                                                                                                         | `stacks` on the project, `setStacks`                                                                                   |
| `src/renderer/features/projects/stackLabels.ts` (new)                                                                          | labels and the "Stack:" text                                                                                           |
| `src/renderer/features/flows/flowStatus.ts` (new)                                                                              | which status pill a flow row shows                                                                                     |
| `src/renderer/features/flows/useSetFlowState.ts` (new, replaces `useDeleteFlow.ts`)                                            | delete, ignore, restore a flow                                                                                         |
| `src/renderer/features/flows/DuplicatesBanner.tsx`, `DuplicatesModal.tsx`, `DuplicateCard.tsx`, `useDuplicatesReview.ts` (new) | possible duplicates                                                                                                    |

---

## Part 1: Stack

### Task 1: Detect the stack

**Files:**

- Modify: `src/shared/types.ts`
- Create: `src/main/stack.ts`
- Test: `src/main/stack.test.ts`

**Interfaces:**

- Produces: in `src/shared/types.ts`, `export const stacks = ['next', 'nuxt', 'react', 'angular', 'vue'] as const;` and `export type Stack = (typeof stacks)[number];`. In `src/main/stack.ts`, `export async function detectStacks(appRepo: string): Promise<Stack[]>`.

- [ ] **Step 1: Write the failing tests**

Each test builds a temp repo with a helper `repo(files: Record<string, string>)` that writes the given relative paths (creating folders) and returns the root. `pkg(deps, devDeps = {})` is `JSON.stringify({ dependencies: deps, devDependencies: devDeps })`.

| Test name                                                            | Files                                                                                                                                                                                  | `detectStacks` returns                                        |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `finds each stack from the root package.json`                        | one repo each: `{react}`, `{'@angular/core'}`, `{vue}`, `{next, react}`, `{nuxt, vue}`                                                                                                 | `['react']`, `['angular']`, `['vue']`, `['next']`, `['nuxt']` |
| `reads devDependencies too`                                          | `pkg({}, { vue: '3' })`                                                                                                                                                                | `['vue']`                                                     |
| `looks one level down only when the root has no match`               | root `pkg({ lodash })`, `apps/site/package.json` `{next, react}`, `apps/admin/package.json` `{'@angular/core'}`, `packages/ui/package.json` `{vue}`, `frontend/package.json` `{react}` | `['next', 'react', 'angular', 'vue']`                         |
| `a root match stops the search`                                      | root `{react}`, `apps/admin/package.json` `{'@angular/core'}`                                                                                                                          | `['react']`                                                   |
| `never reads node_modules or hidden folders`                         | root `pkg({})`, `node_modules/x/package.json` `{vue}`, `apps/node_modules/package.json` `{vue}`, `apps/.cache/package.json` `{vue}`                                                    | `[]`                                                          |
| `a repo without package.json, or with a broken one, is not detected` | empty repo; then root `package.json` = `{oops`                                                                                                                                         | `[]`, `[]`                                                    |
| `odd package.json shapes are not detected` (Review Focus 1)          | `package.json` as a folder; `"[]"`; `"null"`; `{"dependencies":"react"}`; `{"dependencies":["react"]}`                                                                                 | `[]` each                                                     |
| `a folder that does not exist is not detected`                       | `detectStacks('/nope/nowhere')`                                                                                                                                                        | `[]`                                                          |

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/stack.test.ts`
Expected: FAIL, module `./stack.ts` not found.

- [ ] **Step 3: Implement `detectStacks`**

- A package matches: `next` → `'next'`, else `react` → `'react'`; `nuxt` → `'nuxt'`, else `vue` → `'vue'`; `@angular/core` → `'angular'`. A key counts when it is an own key of an object-valued `dependencies` or `devDependencies`.
- Read `<appRepo>/package.json`. Only if it yields nothing, read `package.json` in `frontend`, `web`, `client`, and in each direct sub-folder of `apps` and `packages` (directories only, skipping names that start with `.` and `node_modules`, at most 50 per parent, in name order).
- Return the distinct matches in the order of `stacks`. Every read and parse failure is "no match".

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/stack.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/main/stack.ts src/main/stack.test.ts
git commit -m "feat: detect a project's frontend stack from its package.json files"
```

### Task 2: Store the stack on the project

**Files:**

- Modify: `src/shared/types.ts`, `src/main/projects.ts`, `src/renderer/test/fakeBridge.ts`
- Test: `src/main/projects.test.ts`

**Interfaces:**

- Consumes: `detectStacks`, `Stack`, `stacks` (Task 1).
- Produces: `Project.stacks: Stack[] | null` (null: not checked yet). `createProjectStore({ dataDir, picturesDir, detect })` where `detect?: (appRepo: string) => Promise<Stack[]>` defaults to `detectStacks`. Store method `setStacks(id: string, stacks: Stack[]): Promise<Project>`, through the store's queue; it throws `'No such project.'` for an unknown id.

- [ ] **Step 1: Write the failing tests** (in `projects.test.ts`; `setup()` gains an optional `detect` passed to the store)

```ts
test('saving a project with an app repo detects its stack, and again only when the repo changes', async () => {
	const calls: string[] = [];
	const { root, store } = await setup(async (repo) => (calls.push(repo), repo.endsWith('one') ? ['next'] : ['vue']));
	const one = path.join(root, 'one');
	const two = path.join(root, 'two');

	await mkdir(one);
	await mkdir(two);

	const first = saved(await store.save({ name: 'Shop', testAddress: 'https://example.com', appRepo: one }));

	assert.deepEqual(first.stacks, ['next']);
	assert.deepEqual(
		saved(await store.save({ id: first.id, name: 'Shop 2', testAddress: 'https://example.com', appRepo: one })).stacks,
		['next']
	);
	assert.deepEqual(calls, [one]);
	assert.deepEqual(
		saved(await store.save({ id: first.id, name: 'Shop 2', testAddress: 'https://example.com', appRepo: two })).stacks,
		['vue']
	);
	assert.deepEqual(
		saved(await store.save({ id: first.id, name: 'Shop 2', testAddress: 'https://example.com', appRepo: null })).stacks,
		null
	);
	assert.deepEqual(calls, [one, two]);
});
```

Also:

- `a project saved without an app repo has no stacks yet`: `stacks === null`, `detect` never called.
- `projects saved before stacks existed read as not checked`: write a `projects.json` entry without `stacks` → `list()` gives `stacks: null` and no notice; an entry with `stacks: ['vue', 'cobol', 7]` reads as `['vue']`; `stacks: 'vue'` reads as `null`.
- `setStacks changes only the stacks`: after `writeSession`, `setStacks(id, ['angular'])` returns the project with `stacks: ['angular']` and every other field, `session` included, deep-equal to before; `setStacks` with an unknown UUID rejects with `/No such project/`.
- `a detection that throws still saves the project`: `detect` rejects → the save is `ok` with `stacks: []`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/projects.test.ts`
Expected: FAIL (`stacks` undefined, `setStacks` is not a function).

- [ ] **Step 3: Implement**

In `save`: `stacks` is `null` without an app repo, the detected list when the app repo is new or differs from the stored one, otherwise the stored value. `ProjectInput` does not change, so `stacks` from the window is refused by `projectInput` as an unknown field (already tested). Reads normalise `stacks` as the tests say. Add `stacks: null` to `projectFixture` in `src/renderer/test/fakeBridge.ts`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/projects.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/main/projects.ts src/main/projects.test.ts src/renderer/test/fakeBridge.ts
git commit -m "feat: keep the detected stack on the project"
```

### Task 3: Refresh checks the stack first, and the scan gets stack hints

**Files:**

- Modify: `src/shared/types.ts`, `src/main/scan.ts`
- Test: `src/main/scan.test.ts`

**Interfaces:**

- Consumes: `detectStacks`, `setStacks`.
- Produces: `ScanEvent['state']` gains `'detecting'`. `scanArgs(list: FlowList, stacks: Stack[]): string[]`. `createScanManager({ …, detect })` with `detect?: (appRepo: string) => Promise<Stack[]>` defaulting to `detectStacks`.

- [ ] **Step 1: Write the failing tests**

- `scanArgs adds a hint for each stack and nothing for the others`: with `['angular']` the prompt matches `/Angular/` and `/canActivate/` and does not match `/middleware\.ts|vue-router|createBrowserRouter|definePageMeta/`; with `['next', 'vue']` it matches `/middleware\.ts/` and `/vue-router/`; with `[]` the prompt has no line starting with `This project uses`.
- `a scan checks the stack first, saves it, and passes it to Claude`: `setup({ detect: async () => ['nuxt'] })`; after `manager.start`: events are `['detecting', 'scanning', 'checking', 'done']`, the first event's message is `'Checking the stack…'`, `(await projects.get(id)).stacks` is `['nuxt']`, and `calls[0].args[1]` matches `/definePageMeta/`.
- `cancelling while the stack is checked stops before Claude runs`: `detect` waits on a gate; `manager.cancel()` then release → events end with `'cancelled'`, `calls.length === 0`.
- Update the existing event-order assertions to start with `'detecting'`, and `setup` to pass `detect: async () => []` by default.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/scan.test.ts`
Expected: FAIL on the new tests and the event order.

- [ ] **Step 3: Implement**

In `start`, after the app-repo check: emit `detecting`, detect (a rejection counts as `[]`), `setStacks`, stop with `cancelled` if aborted, then continue as today with `scanArgs(before, stacks)`. The hints are one short paragraph per stack, after the `Rules:` paragraph, each starting `This project uses <Label>.`:

| Stack   | The hint names                                                                                                 |
| ------- | -------------------------------------------------------------------------------------------------------------- |
| next    | the `app/` and `pages/` folders, `middleware.ts` for guards                                                    |
| nuxt    | the `pages/` folder, `middleware/`, `definePageMeta`                                                           |
| react   | the `react-router` route config, `createBrowserRouter`, `<Route>`, guard components                            |
| angular | `Routes` arrays, `RouterModule.forRoot`/`forChild`, `provideRouter`, `canActivate` guards, lazy `loadChildren` |
| vue     | the `vue-router` `routes` array, `beforeEach` guards                                                           |

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/scan.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/main/scan.ts src/main/scan.test.ts
git commit -m "feat: check the stack before each scan and tell Claude where its routes live"
```

### Task 4: Show the stack, and call the button Refresh

**Files:**

- Create: `src/renderer/features/projects/stackLabels.ts`
- Modify: `src/renderer/features/projects/ProjectHeader.tsx`, `src/renderer/features/flows/ScanButton.tsx`, `src/renderer/features/flows/ScanStatus.tsx`, `src/renderer/features/flows/useFlowScan.ts`, `src/renderer/app/ProjectNavItem.tsx`, `src/renderer/lib/events.ts`, `README.md`
- Test: `src/renderer/features/projects/ProjectPage.test.tsx`, `src/renderer/features/flows/FlowsCard.test.tsx`, `src/renderer/app/Sidebar.test.tsx`, `src/renderer/lib/events.test.tsx`

**Interfaces:**

- Consumes: `Project.stacks`, the `detecting` scan state.
- Produces: `stackLabels: Record<Stack, string>` (`Next`, `Nuxt`, `React`, `Angular`, `Vue`) and `stackText(project: Pick<Project, 'appRepo' | 'stacks'>): string`.

- [ ] **Step 1: Write the failing tests**

- `ProjectPage`: with `stacks: ['next', 'angular']` and an app repo, the header shows the tags `Next` and `Angular` (inside the `<header>`, as elements separate from the settings line) and the line `Stack: Next, Angular`. `stackText` cases as its own `test.each`: no app repo → `Not set`; repo and `stacks: null` → `Not checked yet`; repo and `[]` → `Not detected`; `['vue']` → `Vue`.
- `FlowsCard` (the harness holds `ScanButton`): the button reads `Refresh` once `list.scannedAt` is set (rename the existing "Scan again" test), and `Scan project` before. A pushed `{ state: 'detecting', message: 'Checking the stack…' }` event shows that text with Cancel and disables the button.
- `Sidebar`: a project with `stacks: ['angular']` and `appRepo: '/tmp/alpha-app'` has the description `Angular · alpha-app`; with `stacks: null` it stays `alpha-app`.
- `events`: a `scanning` or `done` scan event invalidates `keys.projects` (assert `bridge.listProjects` is called again), so the tag shows the stack the scan just saved.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/renderer/features/projects src/renderer/features/flows/FlowsCard.test.tsx src/renderer/app/Sidebar.test.tsx src/renderer/lib/events.test.tsx`
Expected: FAIL on the new tests.

- [ ] **Step 3: Implement**

- Tags go right after the `<h1>`, one `<span>` per stack: `inline-flex h-[26px] items-center rounded-full bg-red-tint px-2.5 text-xs font-medium text-red-ink`.
- `Stack:` is the first entry of the header's settings line.
- `scanning` in `useFlowScan` and the running branch of `ScanStatus` include `detecting`.
- README, section "Projects and logging in": one line saying the app works out the stack from the app repo and checks it again on each Refresh.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer README.md
git commit -m "feat: show the project's stack and rename Scan again to Refresh"
```

---

## Part 2: Refresh only adds, and hidden items

### Task 5: Nothing is thrown away, and a save never deletes by omission

**Files:**

- Create: `src/main/flow-ids.ts`
- Modify: `src/shared/types.ts`, `src/main/flows.ts`, `src/renderer/features/flows/toEdits.ts`, `useDeleteFlow.ts`, `useScreenRows.ts`, `FlowEditor.tsx`, `ScreenRows.tsx`, and every test fixture that builds a `Flow`, `Screen` or `FlowEdit`
- Test: `src/main/flows.test.ts`, `src/renderer/features/flows/toEdits.test.ts`, `FlowsCard.test.tsx`, `FlowEditor.test.tsx`

**Interfaces:**

- Produces, in `src/shared/types.ts`:

```ts
export const flowStates = ['active', 'ignored', 'deleted'] as const;
export type FlowState = (typeof flowStates)[number];
// Screen gains:  deleted: boolean
// Flow gains:    state: FlowState; hiddenAt: string | null; addedAt: string | null
export interface ScreenEdit {
	id?: string;
	name: string;
	kind: ScreenKind;
	deleted: boolean;
}
export interface FlowEdit {
	id?: string;
	name: string;
	start: string;
	access: Access;
	state: FlowState;
	screens: ScreenEdit[];
}
```

`FlowEdit` is no longer an alias of `ScannedFlow`. `hiddenAt` is the ISO time the flow left `active`; `addedAt` is the ISO time of the scan that added it, or null.

- Produces: `slug` and `uniqueId` exported from `src/main/flow-ids.ts` (moved, unchanged). `saveEdits(projectId: string, edits: FlowEdit[], now?: string)` on the flow store, `now` defaulting to the current ISO time.

- [ ] **Step 1: Write the failing store tests** (`flows.test.ts`)

```ts
const edit = (flow: Flow, change: Partial<FlowEdit> = {}): FlowEdit => ({
	id: flow.id,
	name: flow.name,
	start: flow.start,
	access: flow.access,
	state: flow.state,
	screens: flow.screens.map(({ id, name, kind, deleted }) => ({ id, name, kind, deleted })),
	...change,
});

test('a save that leaves flows out keeps them, in their place', async () => {
	// Review Focus 2
	const store = await freshStore();
	const { flows } = await scanned(store, ['a', 'b', 'c', 'd']); // four scanned flows, ids a–d
	const result = await store.saveEdits(projectId, [edit(flows[2], { name: 'C!' }), edit(flows[0])]);

	assert.ok(result.ok);
	assert.deepEqual(
		result.list.flows.map((f) => [f.id, f.name]),
		[
			['c', 'C!'],
			['d', 'Flow d'],
			['a', 'Flow a'],
			['b', 'Flow b'],
		]
	);
	assert.deepEqual(result.list.dismissed, []);
});
```

The rule under test: sent flows come first in the order sent; each stored flow that was not sent goes right after the flow that precedes it in the stored order (or first, when it was the first).

- `deleting or ignoring a flow keeps it, with its state and the time`: `saveEdits(id, [edit(a, { state: 'deleted' })], t1)` → flow `a` is still in `flows` with `state: 'deleted'`, `hiddenAt: t1`, its screens intact, and `dismissed` stays `[]`. Then `{ state: 'ignored' }` at `t2` → `hiddenAt: t2`. Then `{ state: 'active' }` → `hiddenAt: null`, same position as at the start.
- `a screen left out of its flow's edit is kept; a screen sent as deleted is marked`: flow with screens `x, y, z`; send `[z, x(deleted: true)]` → stored order `z, x, y`, `x.deleted === true`, `y` unchanged.
- `files from before states existed read as active`: write a flows file whose flows lack `state`, `hiddenAt`, `addedAt` and whose screens lack `deleted` → `get` returns `'active'`, `null`, `null`, `false`; `dismissed` is kept.
- `saveEdits refuses a state or deleted flag it does not know`: `state: 'archived'` → error key `0.state`; `deleted: 'yes'` on a screen → `0.screens.0.deleted`.
- `a save that would grow the list past 500 flows is refused`: 500 stored flows plus one new edit → `{ ok: false, errors: { list: 'The list is full: it holds at most 500 flows.' } }`, and nothing is written.
- Update the existing "dismisses" expectations: a deleted scanned flow is no longer added to `dismissed`.

- [ ] **Step 2: Write the failing window tests**

- `toEdits`: carries `state` and each screen's `deleted`.
- `FlowsCard`, "Delete flow asks first…": `saveFlows` is called with the whole list, where the deleted flow has `state: 'deleted'` and the others `state: 'active'`. New test `a deleted or ignored flow is not listed`: a list with one active, one ignored and one deleted flow shows one row, and the summary reads `1 active · …`.
- `FlowEditor`, "adds, renames, reorders and removes screens, then saves": the removed scanned screen is sent last with `deleted: true`; a screen added by hand and then removed is not sent. New test `screens deleted earlier are not shown and not sent`: a flow with a `deleted: true` screen opens without that row, and the save's screens don't contain its id.

- [ ] **Step 3: Run to verify they fail**

Run: `node --test src/main/flows.test.ts; npx vitest run src/renderer/features/flows`
Expected: FAIL on the new and changed tests.

- [ ] **Step 4: Implement**

- Store: defaults applied on read; `applyEdits(list, edits, now)` and `validateEdits` as the tests say. A new flow (no id, or an id not in the list) gets `origin: 'designer'`, `addedAt: null`, an id unique among all stored flows and `dismissed`. `dismissed` is no longer appended to.
- Window, the smallest change that keeps delete working: `useDeleteFlow` sends the flow with `state: 'deleted'`; `useScreenRows.remove` moves a row that has an `id` into a returned `removed` list, and the editor sends `rows` (with `deleted: false`) followed by `removed` (with `deleted: true`); the editor opens without the screens stored as deleted. The Flows panel and its counts list only `state === 'active'` flows.
- Fixtures: every `Flow` gains `state: 'active', hiddenAt: null, addedAt: null`; every `Screen` gains `deleted: false`.

- [ ] **Step 5: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add -A src
git commit -m "feat: keep deleted and ignored flows and deleted screens, and never delete by omission"
```

### Task 6: A scan only adds

**Files:**

- Create: `src/main/merge-scan.ts`, `src/main/merge-scan.test.ts` (the `mergeScan` tests move here from `flows.test.ts`)
- Modify: `src/main/flows.ts`, `src/main/scan.ts`
- Test: `src/main/merge-scan.test.ts`, `src/main/scan.test.ts`, `src/main/flows.test.ts`

**Interfaces:**

- Consumes: `slug`, `uniqueId`, the Task 5 fields.
- Produces, in `src/main/merge-scan.ts`:

```ts
export interface ScanSummary {
	flows: number;
	screens: number;
	leftOut: number;
	conflicts: number;
}
export function mergeScan(
	list: FlowList,
	scanned: ScannedFlow[],
	now: string
): { list: FlowList; summary: ScanSummary };
export function newFlow(item: ScannedFlow, id: string, addedAt: string | null): Flow;
export function newScreen(item: ScannedScreen, id: string): Screen;
```

`summary.flows` counts flows added, `summary.screens` counts screens added to flows that existed before, `summary.leftOut` counts new flows dropped at the 500 cap, `summary.conflicts` is 0 until Task 9. The store's `applyScan` returns the same `{ list, summary }`.

- Produces, in `src/main/scan.ts`: `export function doneMessage(summary: ScanSummary, firstScan: boolean): string`.

- [ ] **Step 1: Write the failing merge tests**

Start from `base`: one earlier scan at `t0` of flow `checkout` (`start: '/checkout'`, `access: 'unknown'`, screens `cart` page, `empty` state), then designer edits through `applyEdits`. Each test merges a second scan at `t1`.

| Test name                                                                                                         | Second scan returns                                                                               | Expected                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `an existing flow and its screens keep name, start, kind and order`                                               | `checkout` renamed `Pay`, start `/pay`, screens `empty` (now `page`, renamed) then `cart`         | name `Checkout`, start `/checkout`, screens `cart` page, `empty` state, both `edited: false`                                                                                                                                             |
| `a new screen goes at the end of its flow`                                                                        | `checkout` with `cart`, `address`, `empty`                                                        | screen ids `cart, empty, address`; summary `{ flows: 0, screens: 1, leftOut: 0, conflicts: 0 }`                                                                                                                                          |
| `a deleted screen stays deleted and is not added back`                                                            | `empty` deleted by the designer; scan returns `cart`, `empty`                                     | `empty.deleted === true`, 2 screens, `summary.screens === 0`                                                                                                                                                                             |
| `ignored and deleted flows keep their state and get no new screens`                                               | `checkout` ignored (then, in a second case, deleted); scan returns it with a new screen `address` | state unchanged, `hiddenAt` unchanged, 2 screens, summary all 0                                                                                                                                                                          |
| `a deleted flow is not added back`                                                                                | `checkout` deleted; scan returns `checkout`                                                       | one flow, `state: 'deleted'`                                                                                                                                                                                                             |
| `"Not sure" access is filled in; a set access is not`                                                             | scan returns `access: 'logged-in'`                                                                | `['logged-in', 'scan']`. With the access set to `logged-out` by the designer, or already `logged-in` from an earlier scan and the scan now saying `logged-out`: unchanged                                                                |
| `what a scan no longer finds is marked, and the mark clears when it is back; hidden items keep the mark they had` | scan returns nothing; then returns `checkout` with `cart`                                         | active flow and its screens that are not deleted: `missing: true`, then flow and `cart` `missing: false`, `empty` still `true`. An ignored or deleted flow (and all its screens) and a deleted screen: `missing` unchanged by both scans |
| `a new flow goes at the end, active, with the scan's time`                                                        | adds `log-in`                                                                                     | last flow, `state: 'active'`, `addedAt: t1`, `hiddenAt: null`; `summary.flows === 1`                                                                                                                                                     |
| `the first scan marks nothing as new`                                                                             | merge into an empty list                                                                          | every flow `addedAt: null`; `summary.flows` is the number of flows                                                                                                                                                                       |
| `legacy dismissed ids are never added back`                                                                       | list with `dismissed: ['old']`; scan returns `old`                                                | no flow `old`, `summary.flows === 0`                                                                                                                                                                                                     |
| `a scan stops adding at 500 flows and counts what it left out`                                                    | list of 499; scan returns 3 new                                                                   | 500 flows, `summary: { flows: 1, leftOut: 2, … }`                                                                                                                                                                                        |

Keep the moved tests for ids ("matches by name without ids", "two flows with the same name"), adjusting them to `.list`.

- [ ] **Step 2: Write the failing scan tests**

`doneMessage` cases, exact text:

| summary (`flows, screens, leftOut, conflicts`), `firstScan` | Text                                                            |
| ----------------------------------------------------------- | --------------------------------------------------------------- |
| `6, 0, 0, 0`, true                                          | `Found 6 flows.`                                                |
| `1, 0, 0, 0`, true                                          | `Found 1 flow.`                                                 |
| `2, 3, 0, 0`, false                                         | `Found 2 new flows and 3 new screens.`                          |
| `1, 0, 0, 0`, false                                         | `Found 1 new flow.`                                             |
| `0, 1, 0, 0`, false                                         | `Found 1 new screen.`                                           |
| `0, 0, 0, 0`, false                                         | `Nothing new.`                                                  |
| `1, 0, 3, 0`, false                                         | `Found 1 new flow. The list is full, so 3 flows were left out.` |
| `0, 0, 1, 0`, false                                         | `Nothing new. The list is full, so 1 flow was left out.`        |
| `0, 0, 0, 2`, false                                         | `Nothing new. 2 possible duplicates to review.`                 |
| `1, 0, 0, 1`, false                                         | `Found 1 new flow. 1 possible duplicate to review.`             |

Also: `the prompt lists hidden flows and deleted screens, and says not to return them` (the JSON after `Existing list` holds each flow's `state` and each screen's `deleted`; the prompt matches `/ignored or deleted/`); `the access check skips ignored and deleted flows` (an ignored flow with `unknown` access is not probed); and the manager's last event after a second scan with nothing new reads `Nothing new.`.

- [ ] **Step 3: Run to verify they fail**

Run: `node --test src/main/merge-scan.test.ts src/main/scan.test.ts src/main/flows.test.ts`
Expected: FAIL.

- [ ] **Step 4: Implement**

`mergeScan` moves to `merge-scan.ts` and follows the table. The id of a scanned item is still `uniqueId(item.id || slug(item.name), seen)`. `firstScan` in the manager is `before.scannedAt === null`. `flows.ts` re-exports nothing: callers import `mergeScan` from its new file.

- [ ] **Step 5: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/main
git commit -m "feat: a scan only adds new flows and screens, and never changes existing ones"
```

### Task 7: Hidden flows in the Flows panel

**Files:**

- Create: `src/renderer/features/flows/flowStatus.ts`, `flowStatus.test.ts`, `useSetFlowState.ts`
- Delete: `src/renderer/features/flows/useDeleteFlow.ts`
- Modify: `FlowsCard.tsx`, `FlowItem.tsx`, `FlowEditor.tsx` (its delete uses the new hook), `src/renderer/ui/Icon.tsx` (add `eyeOff`)
- Test: `FlowsCard.test.tsx`, `FlowEditor.test.tsx`, `flowStatus.test.ts`

**Interfaces:**

- Produces: `flowStatus(flow: Flow, scannedAt: string | null): { label: string; tone: PillTone }`. `useSetFlowState(projectId: string, { onSaved, onFailed }: { onSaved: (list: FlowList) => void; onFailed: (message: string) => void }): { setFlowState: (flow: Flow, state: FlowState) => Promise<void>; saving: boolean }`. It sends one edit: the flow with the new state.

- [ ] **Step 1: Write the failing tests**

`flowStatus`, first match wins:

| Flow                                      | Result                           |
| ----------------------------------------- | -------------------------------- |
| `state: 'deleted'`                        | `Deleted`, `bad`                 |
| `state: 'ignored'`                        | `Ignored`, `neutral`             |
| `missing: true`                           | `Not found in last scan`, `warn` |
| `addedAt` equal to a non-null `scannedAt` | `New`, `info`                    |
| anything else                             | `Ready`, `ok`                    |

`FlowsCard` (list: active `a`, `b`; ignored `c`; deleted `d`; `a` has one deleted screen):

- `shows active flows only, and counts only what is not deleted`: rows `Flow a`, `Flow b`; summary `2 active · N screens` where N leaves out `a`'s deleted screen; `a`'s Screens cell counts the same way.
- `the Show switch appears only when something is hidden`: radio group `Show` with `Active` and `Hidden · 2`; with no hidden flows there is no such group.
- `Hidden shows the ignored and deleted flows with their pill and how to bring them back`: rows `Flow c` (pill `Ignored`, button `Include again`) and `Flow d` (pill `Deleted`, button `Restore`); no `Edit flow`, `Ignore flow` or `Delete flow` button, and the flow name is not a button.
- `Ignore hides the flow without asking`: clicking `Ignore flow` on `a` calls `saveFlows('alpha', [<a with state 'ignored'>])` (one edit) and never calls `confirm`.
- `Restore and Include again save the flow as active`: each calls `saveFlows` with that one flow, `state: 'active'`.
- `Delete flow asks first and sends only that flow as deleted` (replaces the whole-list expectation of Task 5).
- `going back to Active is automatic when the last hidden flow is restored`: after the save returns a list with no hidden flows, the Active rows show and the switch is gone.
- `a flow added by the last Refresh shows New`.
- Failure texts: a rejected save shows `Couldn't delete the flow: <reason>`, `Couldn't ignore the flow: <reason>` or `Couldn't restore the flow: <reason>`; a refused one shows the first error, or `The flow couldn't be deleted.` / `ignored.` / `restored.`.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/renderer/features/flows`
Expected: FAIL.

- [ ] **Step 3: Implement**

- The switch is the existing `Segmented` (`label="Show"`, `size="small"`), before `Add flow`.
- Row actions for an active flow: `Edit flow`, `Ignore flow` (icon `eyeOff`), `Delete flow`. The actions column grows from `72px` to `104px`.
- A hidden row: text `text-muted`, the name as plain text, and one small secondary `Button` (`Restore` or `Include again`).
- `eyeOff` icon: box 16, stroke 1.3, paths `M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z`, circle `cx=8 cy=8 r=2`, `M2.5 2.5l11 11`.
- Only deleting asks, with today's text.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A src/renderer
git commit -m "feat: ignore flows, and show and restore hidden ones in the Flows panel"
```

### Task 8: Deleted screens in the editor, and the editor saves only its flow

**Files:**

- Delete: `src/renderer/features/flows/mergeEdit.ts`, `mergeEdit.test.ts`
- Modify: `FlowEditor.tsx`, `ScreensPanel.tsx`, `ScreenRows.tsx`, `useScreenRows.ts`, `filterScreens.ts`, `README.md`
- Test: `FlowEditor.test.tsx`, `filterScreens.test.ts`

**Interfaces:**

- Consumes: `ScreenEdit.deleted`, the store rule that unsent flows are kept.
- Produces: `KindFilter = 'all' | 'page' | 'state' | 'deleted'`. `ScreenRow` gains `deleted: boolean`. `useScreenRows` returns `{ rows, focusKey, addRow, move, change, remove, restore }`, where `rows` holds every screen of the flow, deleted ones included, and `removed` is gone.

- [ ] **Step 1: Write the failing tests**

- `filterScreens`: `all`, `page` and `state` never return a deleted row; `deleted` returns only deleted rows (the text filter still applies).
- `the editor sends only its own flow`: with a list of flows `a`, `b`, editing `a` calls `saveFlows('alpha', [<a>])`; a new flow is sent alone, with `state: 'active'`; a refused save with `{ '0.name': 'Enter a name.' }` shows under Name (the index is always 0).
- `the filter offers Deleted · N only when the flow has deleted screens`: a flow with one stored deleted screen shows `Deleted · 1`; removing a second scanned screen makes it `Deleted · 2`; a flow with none has no such choice.
- `Deleted lists the deleted screens with Restore, and a restored screen goes back to its place`: screens `x, y(deleted), z` → under `Deleted · 1` one row, name `y` as text, a `Restore` button and no Page/State switch or move buttons; after Restore and back to `All`, the names read `x, y, z`; the save sends `y` with `deleted: false`.
- `numbers count only the screens that are not deleted`: with `y` deleted, `x` is 1 and `z` is 2; the count line reads `2 screens · …`.
- `Add screen and Move up and Move down are not offered under Deleted`.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/renderer/features/flows`
Expected: FAIL.

- [ ] **Step 3: Implement**

`remove` sets `deleted: true` on a row with an `id` and drops a row without one; `restore(key)` clears it. Moving steps over deleted rows, as it steps over rows a filter hides. When the last deleted row is restored, the filter goes back to `All`. README, section "Flows and screens": two lines, that ignored and deleted flows and deleted screens are hidden and can be brought back, and that screens deleted before this version may come back once on the next Refresh.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A src/renderer README.md
git commit -m "feat: restore deleted screens in the flow editor, which now saves only its flow"
```

---

## Part 3: Possible duplicates

### Task 9: Keep suspected duplicates out of the list

**Files:**

- Modify: `src/shared/types.ts`, `src/main/merge-scan.ts`, `src/main/flows.ts`, `src/main/scan.ts`, and every fixture that builds a `FlowList` (`src/renderer/test/fakeBridge.ts` and the window tests), which gains `conflicts: []` and `resolved: []`
- Test: `src/main/merge-scan.test.ts`, `src/main/flows.test.ts`, `src/main/scan.test.ts`

**Interfaces:**

- Produces, in `src/shared/types.ts`:

```ts
/** The hidden item a scanned one may duplicate, as Claude sees it. */
export interface Similar {
	id: string;
	reason: string;
}
// ScannedFlow and ScannedScreen gain:  similarTo?: Similar
export type Conflict =
	| { id: string; kind: 'flow'; item: ScannedFlow; hiddenId: string; reason: string; from: 'claude' | 'app' }
	| {
			id: string;
			kind: 'screen';
			flowId: string;
			item: ScannedScreen;
			hiddenId: string;
			reason: string;
			from: 'claude' | 'app';
	  };
// FlowList gains:  conflicts: Conflict[]; resolved: string[]
```

`Conflict.id` is the item's key: `JSON.stringify(['flow', id, start])` for a flow and `JSON.stringify(['screen', flowId, id, name])` for a screen, where `id` is the id the merge would give the item. `Conflict.item` carries that `id` and no `similarTo`. `resolved` holds the keys of items the designer chose to drop. Old files read both as `[]`.

- Produces, in `merge-scan.ts`: `export function flowKey(id: string, start: string): string` and `export function screenKey(flowId: string, id: string, name: string): string`.

- [ ] **Step 1: Write the failing tests**

Base: scanned flows `sign` (`/contracts/1/sign`, deleted by the designer) and `checkout` (active, with screen `empty` deleted).

| Test name                                                                                   | Scan returns                                                                                                          | Expected                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Claude's similarTo keeps a new flow out as a pending conflict`                             | new flow `signature`, `similarTo: { id: 'sign', reason: 'The route moved.' }`                                         | no flow `signature`; one conflict `{ kind: 'flow', hiddenId: 'sign', reason: 'The route moved.', from: 'claude', id: flowKey('signature', '/contracts/1/signature') }`; `summary.flows === 0`, `summary.conflicts === 1` |
| `the app flags a new flow with a hidden flow's start path`                                  | new flow `sign-2` at `/contracts/1/sign/` (trailing slash, no `similarTo`)                                            | conflict `from: 'app'`, `reason: 'Same start path'`, `hiddenId: 'sign'`                                                                                                                                                  |
| `the app flags a new screen with a deleted screen's name in the same flow`                  | `checkout` with new screen `{ id: 'no-items', name: ' empty CART ' }` where the deleted `empty` is named `Empty cart` | conflict `kind: 'screen'`, `flowId: 'checkout'`, `hiddenId: 'empty'`, `reason: 'Same name'`; the screen is not added; `summary.screens === 0`                                                                            |
| `Claude's reason wins when both checks match`                                               | same start path and a `similarTo`                                                                                     | one conflict, `from: 'claude'`                                                                                                                                                                                           |
| `a similarTo that names an active flow or an unknown id is not a conflict` (Review Focus 3) | new flows with `similarTo.id` `'checkout'` and `'nope'`                                                               | both added as active; no conflicts                                                                                                                                                                                       |
| `the same suspect on the next scan is pending once` (Review Focus 4)                        | the first row's scan, twice                                                                                           | one conflict                                                                                                                                                                                                             |
| `two new flows pointing at one hidden flow are two conflicts` (Review Focus 4)              | `signature` and `e-sign`, both `similarTo: sign`                                                                      | two conflicts with different ids; neither added                                                                                                                                                                          |
| `a dropped item is dropped again without asking`                                            | list with `resolved: [flowKey('signature', '/contracts/1/signature')]`; first row's scan                              | no conflict, no flow `signature`                                                                                                                                                                                         |
| `the same item coming back changed is asked about again`                                    | same `resolved`; scan returns it at `/contracts/1/e-signature`                                                        | one conflict                                                                                                                                                                                                             |
| `a pending conflict the scan no longer returns is gone`                                     | list with the first row's conflict; scan returns nothing new                                                          | `conflicts: []`                                                                                                                                                                                                          |
| `restoring the hidden flow ends its conflict`                                               | first row's list; `saveEdits` restores `sign`                                                                         | `conflicts: []` right after the save; the next scan adds `signature` as a new active flow                                                                                                                                |
| `legacy dismissed ids raise no conflict`                                                    | `dismissed: ['old']`; scan returns `old`                                                                              | no conflict, not added                                                                                                                                                                                                   |
| `a brand-new flow keeps its screens whatever their similarTo says`                          | new flow `log-in` whose screen has `similarTo: { id: 'empty', … }`                                                    | flow added with that screen                                                                                                                                                                                              |

`parseScanResult`: reads `similarTo` when `id` and `reason` are non-empty text (the reason cut to 200 characters); drops a `similarTo` that is not an object or lacks either part, keeping the item.

`scan.test.ts`: the schema's flow and screen items have an optional `similarTo` with required `id` and `reason`; the prompt matches `/similarTo/`; after a scan with one conflict the last event reads `Nothing new. 1 possible duplicate to review.`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/merge-scan.test.ts src/main/flows.test.ts src/main/scan.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `mergeScan` rebuilds `conflicts` on every scan: only what this scan found and `resolved` does not hold.
- A start path is compared trimmed and without trailing slashes (`'/'` stays `'/'`); a screen name trimmed and in lower case. Hidden flows are those with a state other than `active`; hidden screens are the deleted screens of the same active flow.
- `applyEdits` ends by dropping every conflict whose hidden item is no longer hidden, and every screen conflict whose flow is no longer active.
- The prompt asks Claude to compare each new flow and screen with the hidden ones and to fill in `similarTo` (the hidden item's id and a one-line reason) when they look like the same thing: the same purpose, the same page, a renamed route.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src
git commit -m "feat: hold back scanned items that look like hidden ones, as pending conflicts"
```

### Task 10: Resolve a conflict

**Files:**

- Modify: `src/shared/types.ts`, `src/shared/bridge.ts`, `src/preload/preload.ts`, `src/main/main.ts`, `src/main/ipc-input.ts`, `src/main/flows.ts`, `src/renderer/test/fakeBridge.ts`
- Test: `src/main/flows.test.ts`, `src/main/ipc-input.test.ts`

**Interfaces:**

- Consumes: `Conflict`, `newFlow`, `newScreen`.
- Produces: `export const conflictChoices = ['new', 'old'] as const;` and `export type ConflictChoice = (typeof conflictChoices)[number];` in `types.ts`. Store method `resolveConflict(projectId: string, conflictId: string, choice: ConflictChoice): Promise<FlowList>`. Bridge function `resolveConflict: (id: string, conflictId: string, choice: ConflictChoice) => Promise<FlowList>` on channel `'flows:resolve-conflict'`. In `ipc-input.ts`: `conflictId(value: unknown): string` (text of 1 to 400 characters, else it throws `'Not a conflict id.'`) and `conflictChoice(value: unknown): ConflictChoice` (else `'Not a choice.'`).

- [ ] **Step 1: Write the failing tests**

Store, starting from Task 9's first-row list (flow `sign` deleted, conflict for `signature`) scanned at `t1`:

- `choosing the new one adds it as active and keeps the hidden one hidden`: `resolveConflict(id, key, 'new')` → last flow is `signature`, `state: 'active'`, `origin: 'scan'`, `addedAt: t1`, with the scanned screens; `sign` is still `deleted`; `conflicts: []`; `resolved: []`. A following scan that returns `signature` again changes nothing and raises no conflict.
- `choosing the old one drops the new item and remembers it`: `'old'` → no flow `signature`; `conflicts: []`; `resolved: [key]`; a following scan returning it raises no conflict.
- `a screen conflict's new screen goes at the end of its flow`: `'new'` → the flow's last screen is the scanned one, `deleted: false`, `origin: 'scan'`.
- `resolving a conflict that is gone changes nothing` (Review Focus 5): an unknown id; a conflict resolved twice; a screen conflict whose flow was deleted meanwhile → each returns the stored list and never rejects.
- `the new one is refused when the list is full`: 500 stored flows → rejects with `/The list is full: it holds at most 500 flows\./`, and the conflict stays pending.

`ipc-input`: `conflictId` passes `flowKey('a', '/a')` and refuses `''`, a 401-character text, `42`, `null`, an object; `conflictChoice` passes `'new'` and `'old'` and refuses `'both'`, `1`, `undefined`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/flows.test.ts src/main/ipc-input.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

The handler in `main.ts`: `flows.resolveConflict(projectId(id), conflictId(key), conflictChoice(choice))`. `fakeBridge` gets `resolveConflict: vi.fn(async () => emptyFlows)`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src
git commit -m "feat: resolve a possible duplicate by adding the new item or dropping it for good"
```

### Task 11: The possible-duplicates banner and modal

**Files:**

- Create: `src/renderer/features/flows/DuplicatesBanner.tsx`, `DuplicatesModal.tsx`, `DuplicateCard.tsx`, `useDuplicatesReview.ts`, `Duplicates.test.tsx`
- Modify: `src/renderer/features/projects/ProjectPage.tsx`, `src/renderer/styles.css`, `src/renderer/styles.test.ts` (only if a token rule needs it), `src/renderer/ui/Icon.tsx` (add `duplicate`), `src/renderer/test-setup.ts`, `README.md`
- Test: `Duplicates.test.tsx`, `ProjectPage.test.tsx`

**Interfaces:**

- Consumes: `FlowList.conflicts`, `bridge.resolveConflict`, `flowStatus`'s wording for hidden states, `timeAgo`, `screensSummary`.
- Produces: `useDuplicatesReview(project: Project): { list: FlowList | undefined; conflicts: Conflict[]; open: boolean; review: () => void; close: () => void }`. `<DuplicatesBanner count onReview />`, `<DuplicatesModal project list onClose />`.

- [ ] **Step 1: Write the failing tests**

Fixture: flow `sign` (`Contract signing`, `/contracts/1/sign`, deleted, `hiddenAt` three days before a fixed `Date.now`), and a list with two conflicts: flow `Sign the contract` at `/contracts/1/signature` with 6 screens (reason `The route moved.`, `from: 'claude'`), and a screen conflict in `checkout` (`from: 'app'`, reason `Same name`).

- `the banner counts the pending duplicates and opens the review`: text `2 possible duplicates from the last scan are waiting for you.`, with one conflict `1 possible duplicate from the last scan is waiting for you.`; `Review` opens the dialog. No banner without conflicts.
- `the modal opens by itself when a scan ends with duplicates, not when the page is just opened`: a page rendered with pending conflicts shows the banner and no dialog; after a pushed `done` scan event and a reloaded list with conflicts, the dialog is open.
- `the modal shows one conflict: both cards, the reason, and the new one selected`: caption `Duplicate 1 of 2`; heading `Which one should stay?`; text `The last scan found a flow that looks like one you deleted. Select the one to keep. The app remembers your choice for later scans.`; `Why Claude flagged it: The route moved.`; a radio group with two radios, the first checked; first card: pill `New from the scan`, `Sign the contract`, `/contracts/1/signature`, `6 screens`, its first four screen names and `+2 more`, note `Adds it as an active flow. The deleted one stays deleted.`; second card: pill `Deleted 3 days ago`, `Contract signing`, `/contracts/1/sign`, note `Keeps your list as it is. The new one is dropped.`; footer `Keeps: Sign the contract`.
- `selecting the old card and pressing Select drops the new one, then shows the next conflict`: click the second radio → footer `Keeps: Contract signing`; `Select` calls `resolveConflict('alpha', <first conflict's id>, 'old')`; the returned list (one conflict left) is put in the flows query and the dialog shows `Duplicate 1 of 1`.
- `Select with the new card sends 'new', and the modal closes after the last conflict`.
- `a screen conflict says screen, shows Page or State, and the app's own reason`: text starts `The last scan found a screen that looks like one you deleted.`; `Why it was flagged: Same name`; cards show the screen names and `Page` or `State`; the old card's pill is `Deleted`; the new card's note is `Adds it to the flow. The deleted one stays deleted.`.
- `an ignored flow reads ignored`: `…looks like one you ignored.`, pill `Ignored 3 days ago`, note `Adds it as an active flow. The ignored one stays ignored.`.
- `Decide later and Escape close without deciding`: `resolveConflict` is not called, the banner stays.
- `a failed Select says why and keeps the dialog open`: a rejected call shows `Couldn't save your choice: <reason>` in the dialog.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/renderer/features/flows/Duplicates.test.tsx src/renderer/features/projects`
Expected: FAIL.

- [ ] **Step 3: Implement**

- The modal is a `<dialog>` opened with `showModal()` and labelled by its heading. `cancel` (Escape) and a click on the backdrop (the click's target is the dialog itself) call `onClose`. `test-setup.ts` gives `HTMLDialogElement.prototype` a `showModal` and `close` that set and remove `open`, only when jsdom lacks them.
- `open` in `useDuplicatesReview`: true after `review()`, or after the project's scan state turns `done` while the page is shown, and only while there are conflicts.
- Banner (above the Flows panel, `role="status"`): `flex flex-wrap items-center gap-3.5 rounded-xl border border-warn-line bg-warn-bg px-4 py-3`; icon tile `size-7 rounded-lg bg-warn-chip text-warn-ink`; text `text-warn-ink` with the count in `font-medium text-text`; button `h-[34px] rounded-full bg-warn-btn px-3.5 font-medium text-warn-btn-ink`.
- Tokens to add back to `styles.css`, with their `@theme` lines: `--c-warn-bg: light-dark(#fdf6ea, #1d1810)`, `--c-warn-line: light-dark(#ecd3a6, #4a3a20)`, `--c-warn-chip: light-dark(#f8e6c4, #3a2d17)`, `--c-warn-btn: light-dark(#6b4e22, #eacaa0)`, `--c-warn-btn-ink: light-dark(#ffffff, #1d1810)`. The backdrop is a plain rule, not a token: `dialog::backdrop { background: light-dark(rgb(15 19 32 / 0.45), rgb(0 0 0 / 0.6)); }`.
- Dialog: `w-[min(880px,calc(100vw-48px))] rounded-[18px] border border-line bg-panel p-7 text-text`. Cards sit in a two-column grid that falls to one column under 640px. A card: `rounded-[14px] border bg-card p-[18px] text-left`, with `border-accent` and `shadow-[0_0_0_4px_color-mix(in_srgb,var(--c-accent)_14%,transparent)]` when selected, `border-line` otherwise. Screen tags: `h-6 rounded-md bg-track px-2 text-xs text-soft`; the `+N more` tag is dashed and `text-muted`.
- `duplicate` icon: box 20, stroke 1.3, two rects `x=2.5 y=4.5 w=9 h=11` and `x=8.5 y=2.5 w=9 h=11`.
- README, section "Flows and screens": two lines on what a possible duplicate is and that the choice is remembered.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test`
Expected: PASS.

- [ ] **Step 5: Look at it in the real window**

Build (`pnpm build`), then start with a throwaway `FLOW_USER_DATA` folder holding a made-up project and a flows file with hidden flows and two conflicts: `FLOW_SNAPSHOT=<file>.png FLOW_VIEW=project FLOW_THEME=dark pnpm start`, and again with `light`.
Expected: the stack tag, the banner, the `Hidden · N` switch and the status pills show in both themes, with no text clipped or overlapping.

- [ ] **Step 6: Commit**

```bash
git add -A src README.md
git commit -m "feat: review possible duplicates in a modal, one at a time"
```
