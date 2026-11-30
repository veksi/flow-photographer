# Keep screenshots up to date: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After each capture the app marks a screen Changed, Same or New by comparing pixels, shows Before / after on request, can have Claude explain the changes when asked, and marks screens Outdated when the files behind their flow changed in the app repo, with one button to re-take only those.

**Architecture:** Two halves on top of the screenshots work. Change detection (Tasks 1, 2, 5) lives in the capture store: every `saveImage` compares the new PNG with the one it replaces (`pixelmatch` on the Mac, no tokens) and records the result and a diff image; an optional `claude -p` run after the run writes one line per changed screen. Outdated screens (Tasks 3, 4) reuse the scan, which now lists the source files behind each flow, and plain `git diff` between the capture's commit and the fetched upstream. Tasks 6 and 7 are the window: pills, Re-take outdated, the Explain checkbox and the three-view viewer.

**Tech Stack:** Electron 45 main process in TypeScript run as is (`node:test`), `pixelmatch` 8.0.0 and `pngjs` 7.0.0, git through `run()`, Claude Code headless (`claude -p`), React 19 + Tailwind 4 + TanStack Query window (Vitest, Testing Library).

**Spec:** `docs/superpowers/specs/2026-11-30-keep-up-to-date-design.md`.

**Depends on:** `docs/superpowers/plans/2026-11-30-screenshots.md`, built in full first. Every task here starts from the state it leaves: `CaptureEntry`, `CaptureRecord`, `RunSummary`, `ImageKind` and `ScreenRef` in `src/shared/types.ts`; `screenStoreKey` / `parseScreenStoreKey` (`src/shared/screen-key.ts`); `variantList` (`src/shared/variants.ts`); `createCaptureStore`, `safeSegment` (`src/main/captures.ts`); `RunClaude`, `readOnlyArgs` (`src/main/claude.ts`); `createCaptureManager`, `doneMessage` (`src/main/capture.ts`); the bridge's `startCapture`, `getCaptures`, `getCaptureImage` and the checks `flag`, `imageKind` (`src/main/ipc-input.ts`); `ImageCanvas`, `CaptureSheet`, `useCapture`, `summaryLines` and the editor's status pills in the window. Where this plan changes one of them, the task says so.

## Global Constraints

- `pnpm typecheck`, `pnpm test`, `pnpm lint` and `pnpm format:check` pass after every task. Run `pnpm format` before each commit. Prettier: tabs, single quotes, 120 columns.
- Main-process code and `node:test` tests run as `.ts` straight from Electron and node, with no build. Erasable syntax only (no `enum`, `namespace` or constructor parameter properties); imports name `.ts` files. Tests sit next to the code.
- Run every command with `run()` (`src/main/run.ts`): no shell, arguments as an array. Git runs with `gitEnv` (`GIT_TERMINAL_PROMPT=0`, `GIT_SSH_COMMAND=ssh -o BatchMode=yes`) so it never waits for a password. The app runs only `git fetch --quiet`, `rev-parse`, `cat-file -e` and `diff --name-only` in the app repo: nothing that changes the working tree, the index or a local branch.
- The window has no Node access. Anything that touches the Mac goes through a named function in `src/preload/preload.ts`, handled in `src/main/`; main checks every value the window sends with `src/main/ipc-input.ts` before a handler uses it.
- The window shows values as text in JSX. Never `dangerouslySetInnerHTML`, never an `href` or `src` built from data. Pictures go to a `<canvas>` through `ImageCanvas`. The built `index.html` keeps exactly the strict CSP (`vite/csp.ts` checks it); nothing here changes it. Font: Inter only.
- Headless Claude runs use `readOnlyArgs`: `--tools Read,Grep,Glob`, deny rules for `.env` files, keys and `.auth/` plus the folders named, `--setting-sources user`, `--strict-mcp-config`, `--no-session-persistence`, `--permission-mode dontAsk`. Never a password, session, cookie, session path or folder path in a prompt.
- **Explain changes is off by default and not remembered**: the sheet opens with it off every time, main defaults it to false, and nothing stores the choice.
- Dependencies: `pixelmatch@8.0.0` (published 2026-10-06, ISC), `pngjs@7.0.0` (2023-02-20, MIT) and `@types/pngjs@6.0.5` (2024-05-02, MIT), all checked with `npm view <pkg> time --json`, none with an install script, added once with `pnpm add -D`. No other new dependency.
- The repo is public: no project-specific data in tests or fixtures. Test images are made in code (`src/main/testing/png.ts`), test repos are throwaway git repos with made-up files, names and `example.com`.
- Runs with Claude use a fake `RunClaude` in tests, never the real `claude`.
- Commit messages are plain English with a conventional prefix, no attribution lines, no `Co-Authored-By`. Never push.

## Decisions the spec left open

Each is applied in the task named; the executor does not need to revisit them.

1. **Where diff images live.** The screenshot folder is what goes to Figma, so diff images live beside the previous images in the app's data: `<dataDir>/captures/<project id>/diff/<safeSegment(flow)>/<safeSegment(screen)>/<variant>.png` (Task 2).
2. **Same bytes** (equal SHA-256) are Same with `changedShare: 0` and no pixel run. Same and New write no diff image and delete a stale one, so an old diff never shows (Task 2).
3. **A previous image that can't be read** (missing or damaged) makes the capture Changed with `changedShare: null`, never Same, following the anti-goal (Tasks 1, 2).
4. **Diff look:** `pixelmatch` default threshold, `alpha: 0.1` (the faded copy), `diffColor` the window's accent `#d82828` = `[216, 40, 40]` (Task 1).
5. **Which variant a screen's pill shows:** the most changed of its latest captures. A size change or an unknown share counts as most changed. New shows in the run summary and the viewer, not as a row pill ("Nothing else is added to the row") (Tasks 2, 6).
6. **Summary text:** `14 screens taken: 3 changed, 1 new.`, `14 screens taken: nothing changed. 2 couldn't be reached.`, `No screens taken. 3 couldn't be reached.`. One function, `takenText`, in `src/shared/` serves main's `doneMessage` and the window's `summaryLines` (Task 5).
7. **Explain changes:** only screens whose default variant (`variantList(project.variants)[0]`) was captured in this run and is Changed; ranked by share with size changes and unknown shares first; the first 20 go to Claude, the rest store the line `Not explained (limit of 20 per run).`. A cancelled run explains nothing. The temp folder is `mkdtemp(<os.tmpdir()>/flow-explain-)`, holds only `<n>-before.png` and `<n>-after.png`, and is removed afterwards. The prompt names files by number and gives each screen's flow and screen names, nothing else. Deny rules add the data folder, the app repo and the screenshot folder. Timeout 5 minutes (Task 5).
8. **Outdated states** are `outdated | maybe-outdated | cant-tell | fresh`: the spec's prose marks "Maybe outdated", so the bridge's list carries it. Each has a `reason` for the tooltip (Task 4).
9. **Matching files:** a listed path matches a changed file that is equal to it or lies under it as a folder. `git diff` runs with `--no-renames` (a renamed or deleted listed file still shows), `--relative` (paths relative to the app repo, which may be a subfolder of a monorepo) and `-z` (no quoting of unusual names) (Task 4).
10. **A flow with no `files`** is Can't tell, unless a shared file changed: then it is Maybe outdated, so Re-take outdated includes it (anti-goal) (Task 4).
11. **No mark** for a screen whose last attempt is `couldnt` or `recipe-broke`, a deleted screen, or a screen of a hidden flow (Task 4).
12. **The compared commit:** `git fetch --quiet` only when the current branch has an upstream; then `@{upstream}`, else `HEAD`. Two checks of one repo at the same time share one fetch, so a run's start and a page opening don't race for git's locks. The capture manager's default `commitOf` becomes this same commit (Task 4).
13. **No cache:** each check fetches and runs one `git diff` per distinct capture commit. The check runs only when the window asks: the project page asks on every mount, and after a scan's or a run's end; the flow editor reads what is cached (Tasks 4, 6).
14. **A capture commit must be a full hex SHA** (`/^[0-9a-f]{40}([0-9a-f]{24})?$/`) before it is passed to git; anything else (an edited record) is Can't tell (Task 4).
15. **Files from the scan** are cleaned: strings only, trimmed, a leading `./` dropped, no absolute path, no `..` segment, at most 300 characters, no repeats, at most 30 (Task 3).
16. **Re-take outdated** sends `{ kind: 'screens', screens }` in the report's order (flow order), and the sheet opens with all of the project's variants checked, as it always does (Task 6).
17. **`@types/pngjs`** is added beside the two packages the spec names: `pngjs` ships no types and typecheck must pass (Task 1).

## Review Focus

Each line has its test in the task named.

1. A capture commit in the record that isn't a hex SHA (`--output=/tmp/x`, an edited file): it never reaches git as an argument, and the screen is Can't tell (Task 4).
2. An app repo that is a subfolder of a bigger git repo (`<clone>/apps/web`): a change to `apps/web/src/pages/offers.tsx` marks a flow listing `src/pages/offers.tsx` (Task 4).
3. A listed file renamed or deleted since the screenshot, and a listed folder (`src/pages/offers/`) with a changed file inside: the screen is Outdated (Task 4).
4. A previous image that was deleted or damaged in the screenshot folder before the next capture: the capture is Changed with no share, nothing throws (Task 2).
5. A branch with no upstream, and a remote that can't be reached: no upstream means no fetch, comparison against `HEAD` and no notice; a failed fetch compares against the last fetched upstream and says "Couldn't fetch the app repo; using what was fetched last." (Task 4).

## File Structure

| File                                                                                                                | Responsibility                                                                    |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `src/shared/types.ts`                                                                                               | `CaptureCompare`, `Flow.files`, `FlowList.sharedFiles`, outdated types, summary   |
| `src/shared/changes.ts` (new)                                                                                       | `screenChange`, `countChanges`: a screen's change across variants, a run's counts |
| `src/shared/summary-text.ts` (new)                                                                                  | `takenText`: the run's first sentence, for main and the window                    |
| `src/main/compare-images.ts` (new)                                                                                  | `compareImages`: pixel comparison and the diff image                              |
| `src/main/captures.ts`                                                                                              | compares on every `saveImage`, keeps diff images, `setExplanations`               |
| `src/main/flows.ts`, `src/main/merge-scan.ts`, `src/main/scan.ts`                                                   | the scan asks for and keeps `files` and `sharedFiles`                             |
| `src/main/git.ts` (new)                                                                                             | `gitEnv` (moved from `updater.ts`), `comparedCommit`                              |
| `src/main/outdated.ts` (new)                                                                                        | `checkOutdated`                                                                   |
| `src/main/explain.ts` (new)                                                                                         | Explain changes: temp folder, prompt, schema, arguments, answer                   |
| `src/main/capture.ts`                                                                                               | the compared commit, change counts and the explain step                           |
| `src/main/testing/png.ts`, `src/main/testing/git-repos.ts` (new)                                                    | made-up PNGs and throwaway git repos for tests                                    |
| `src/shared/bridge.ts`, `src/preload/preload.ts`, `src/main/main.ts`, `src/renderer/test/fakeBridge.ts`             | `getOutdated`, `startCapture(…, explain)`                                         |
| `src/renderer/features/capture/` : `ScreenMarks.tsx`, `changeText.ts`, `outdated.ts`, `BeforeAfterViewer.tsx` (new) | pills, re-take scope, the three-view viewer                                       |

---

### Task 1: The dependencies and the pixel comparison

**Files:**

- Modify: `package.json`, `pnpm-lock.yaml` (through `pnpm add`)
- Create: `src/main/compare-images.ts`, `src/main/testing/png.ts`
- Test: `src/main/compare-images.test.ts`

**Interfaces:**

- Produces in `src/main/testing/png.ts`: `testPng(width: number, height: number, options?: { block?: { x: number; y: number; size: number }; deflateLevel?: number }): Buffer` (white, with an optional black square; `deflateLevel` changes the bytes but not the pixels) and `pixelAt(png: Buffer, x: number, y: number): [number, number, number]`.
- Produces in `src/main/compare-images.ts`:

```ts
export const sameBelow = 0.001; // under 0.1% of pixels is Same
export const diffColor: [number, number, number] = [216, 40, 40]; // the window's --c-accent, #d82828
export interface ImageComparison {
	result: 'same' | 'changed';
	changedShare: number | null; // null for a size change or an unreadable image
	sizeChanged: boolean;
	sizes: { before: { width: number; height: number }; after: { width: number; height: number } } | null;
	diff: Buffer | null; // a PNG, only for 'changed' with a pixel diff
}
export function compareImages(before: Buffer, after: Buffer): ImageComparison; // never throws
```

- [ ] **Step 1: Add the dependencies**

Run: `pnpm add -D pixelmatch@8.0.0 pngjs@7.0.0 @types/pngjs@6.0.5`
Expected: `package.json` lists the three exact versions under `devDependencies`; the install output shows no build or install script run (`pnpm-workspace.yaml` blocks them anyway).

- [ ] **Step 2: Write the failing tests** (`compare-images.test.ts`)

| Test                                              | Input                                                                              | Expected                                                                                                                                                          |
| ------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `the same pixels are Same`                        | `testPng(100, 100)` and `testPng(100, 100, { deflateLevel: 1 })` (different bytes) | `{ result: 'same', changedShare: 0, sizeChanged: false, diff: null }`                                                                                             |
| `one changed region gives Changed with its share` | `testPng(100, 100)` and the same with `block: { x: 20, y: 20, size: 10 }`          | `result: 'changed'`; `Math.abs(changedShare - 0.01) < 0.0005`; `diff` is a 100×100 PNG; `pixelAt(diff, 25, 25)` is `diffColor`; `pixelAt(diff, 80, 80)` is not    |
| `under 0.1% is Same`                              | `block: { x: 20, y: 20, size: 3 }` (9 of 10,000 pixels)                            | `result: 'same'`, `changedShare < sameBelow`, `diff: null`                                                                                                        |
| `a size change is reported without a pixel diff`  | `testPng(100, 100)` and `testPng(100, 120)`                                        | `{ result: 'changed', changedShare: null, sizeChanged: true, diff: null }`, `sizes` `{ before: { width: 100, height: 100 }, after: { width: 100, height: 120 } }` |
| `an image that can't be read counts as Changed`   | `Buffer.from('not a png')` and `testPng(10, 10)`, and the other way round          | `{ result: 'changed', changedShare: null, sizeChanged: false, sizes: null, diff: null }`; nothing throws                                                          |

- [ ] **Step 3: Run to verify they fail**

Run: `node --test src/main/compare-images.test.ts`
Expected: FAIL, module `./compare-images.ts` not found.

- [ ] **Step 4: Implement `compareImages` and the PNG helpers**

Decode with `pngjs` (`import pngjs from 'pngjs'; const { PNG } = pngjs;`, `PNG.sync.read` / `PNG.sync.write`) inside a `try`; any decode error gives the unreadable result. Same size: `pixelmatch(before.data, after.data, out.data, width, height, { alpha: 0.1, diffColor })`, share = count ÷ (width × height); under `sameBelow` is Same with that share and no diff.

- [ ] **Step 5: Run to verify they pass**

Run: `node --test src/main/compare-images.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add package.json pnpm-lock.yaml src/main/compare-images.ts src/main/compare-images.test.ts src/main/testing/png.ts
git commit -m "feat: compare two screenshots pixel by pixel and draw what changed"
```

### Task 2: Every capture is compared with the one it replaces

**Files:**

- Modify: `src/shared/types.ts`, `src/main/captures.ts`, `src/main/ipc-input.test.ts`, `src/renderer/test/fakeBridge.ts` (capture fixtures gain the fields)
- Create: `src/shared/changes.ts`
- Test: `src/main/captures.test.ts`, `src/main/changes.test.ts`, `src/main/ipc-input.test.ts`

**Interfaces:**

- Consumes: `compareImages` (Task 1); the capture store and `safeSegment` (screenshots Task 6).
- Produces in `src/shared/types.ts`:

```ts
export const compareResults = ['new', 'same', 'changed'] as const;
export type CompareResult = (typeof compareResults)[number];
export interface CaptureCompare {
	result: CompareResult;
	changedShare: number | null; // 0 for the same bytes; null for new, a size change or an unreadable previous image
	sizeChanged: boolean;
	explanation: string | null; // only after Explain changes
}
// CaptureEntry gains:
//   compare: CaptureCompare | null;  null only for captures saved before this change
//   diff: string | null;             the diff image (decision 1); null unless 'changed' with a pixel diff
export const imageKinds = ['current', 'previous', 'diff'] as const; // was ['current', 'previous']
```

- Produces in `captures.ts`: `saveImage` now returns the entry with `compare` and `diff` filled in; `image(projectId, ref, variant, 'diff')`; `setExplanations(projectId: string, lines: { ref: ScreenRef; variant: string; explanation: string }[]): Promise<void>` (through the queue; sets `compare.explanation` only where `compare.result` is `'changed'`).
- Produces in `src/shared/changes.ts`:

```ts
export interface ScreenChange {
	result: CompareResult;
	variant: string;
	changedShare: number | null;
	sizeChanged: boolean;
	explanation: string | null;
}
/** The screen's change over its latest captures (decision 5); null when none has a comparison. */
export function screenChange(captures: Record<string, CaptureEntry>): ScreenChange | null;
/** Screens with a capture taken at or after `since`: changed when any such capture is, else new when any is. */
export function countChanges(record: CaptureRecord, since: string): { changed: number; newScreens: number };
```

- [ ] **Step 1: Write the failing tests**

`captures.test.ts` (images from `testPng`; `ref = { flowId: 'offers', screenId: 'new-offer' }`, variant `default`):

- `the first capture is New`: `compare` is `{ result: 'new', changedShare: null, sizeChanged: false, explanation: null }`, `diff` null.
- `the same bytes again are Same`: `{ result: 'same', changedShare: 0, … }`, `diff` null.
- `a changed capture is Changed with its share and a diff image`: second save with a 10×10 block → `result: 'changed'`, share ≈ 0.01, `diff` starts with `<dataDir>/captures/<projectId>/diff/`; `image(…, 'diff')` returns PNG bytes.
- `a size change is Changed with no diff`: `sizeChanged: true`, `changedShare: null`, `diff` null.
- `a damaged or missing previous image counts as Changed` (Review Focus 4): write `not a png` over the first capture's file in the screenshot folder, save again → `{ result: 'changed', changedShare: null }`; delete the file instead → the same, and nothing throws.
- `a later Same removes the old diff`: changed, then the same bytes again → `diff` null, the old diff file no longer exists, `image(…, 'diff')` null.
- `a diff path the record does not own is never read`: edit the record so `diff` is `/etc/hosts` → `image(…, 'diff')` null.
- `captures saved before comparisons read with compare and diff null`: a record file whose entry lacks both fields.
- `setExplanations sets the line only on changed captures, and a new capture clears it`: lines for a changed and a same screen → only the changed one has it; saving that screen again → `explanation` null.
- `remove deletes the diff images too`: `<dataDir>/captures/<projectId>/diff` no longer exists.

`changes.test.ts`:

| Function       | Input (`captures` by variant)                                                                                                              | Expected                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `screenChange` | `1440` same, `390` changed 0.02                                                                                                            | `{ result: 'changed', variant: '390', changedShare: 0.02 }`     |
|                | `1440` changed 0.01 with explanation `A row is new.`, `390` changed with `sizeChanged: true`                                               | variant `390`, `sizeChanged: true`, explanation `A row is new.` |
|                | `1440` new, `390` same                                                                                                                     | `{ result: 'new', variant: '1440' }`                            |
|                | `{}`; every `compare` null                                                                                                                 | null; null                                                      |
| `countChanges` | `since = t1`; screen a: one changed at t1; b: new at t1; c: same at t1; d: changed before t1; e: `1440` same and `390` changed, both at t1 | `{ changed: 2, newScreens: 1 }`                                 |

`ipc-input.test.ts`: the screenshots plan's `imageKind` row flips: `diff` is now accepted; `before` is refused.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/captures.test.ts src/main/changes.test.ts src/main/ipc-input.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `saveImage` reads the old current file's bytes before moving it to the previous slot. No previous entry → New. Equal `sha256` → Same with share 0. Otherwise `compareImages(oldBytes, png)`, or the unreadable result when the old file can't be read. A `diff` buffer is written to the decision 1 path; any other result unlinks that path (`force: true`).
- `get` fills a missing `compare` or `diff` with null. `image(…, 'diff')` reads only paths under `<dataDir>/captures/<projectId>/diff/`, as `image` already does for the previous folder.
- Window fixtures of `CaptureEntry` gain `compare: null, diff: null` wherever typecheck asks.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/captures.test.ts src/main/changes.test.ts src/main/ipc-input.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared src/main/captures.ts src/main/captures.test.ts src/main/changes.test.ts src/main/ipc-input.test.ts src/renderer/test/fakeBridge.ts
git commit -m "feat: mark each capture new, same or changed and keep a diff image"
```

### Task 3: The scan lists the files behind each flow

**Files:**

- Modify: `src/shared/types.ts`, `src/main/flows.ts`, `src/main/merge-scan.ts`, `src/main/scan.ts`, every `Flow` and `FlowList` literal typecheck names (`src/main/*.test.ts`, `src/renderer/**/*.test.tsx`, `emptyFlows` in `src/renderer/test/fakeBridge.ts`)
- Test: `src/main/flows.test.ts`, `src/main/merge-scan.test.ts`, `src/main/scan.test.ts`

**Interfaces:**

- Produces in `types.ts`: `Flow.files: string[]` (repo-relative to the app repo; `[]` when unknown), `FlowList.sharedFiles: string[]`, `ScannedFlow.files?: string[]`. These are the shapes the sharing plan carries in its bundle.
- Produces in `flows.ts`: `maxFiles = 30`, `repoPaths(value: unknown): string[]` (decision 15), and `parseScanResult(stdout)` returning `{ ok: true; flows: ScannedFlow[]; sharedFiles: string[] } | { ok: false; message: string }`. `applyScan(projectId, scanned, now, sharedFiles: string[] = [])`.
- Produces in `merge-scan.ts`: `mergeScan(list, scanned, now, sharedFiles: string[] = [])`.

- [ ] **Step 1: Write the failing tests**

`flows.test.ts`:

- `parseScanResult reads files and sharedFiles`: a flow's `files` of `['src/pages/offers.tsx', './src/app.routes.ts', '/etc/passwd', '../x.ts', 'src/../x.ts', '', 5, 'src/pages/offers.tsx', 'a'.repeat(301)]` → `['src/pages/offers.tsx', 'src/app.routes.ts']`; 40 valid paths → the first 30; no `files` → `[]`; top-level `sharedFiles` cleaned the same way; none → `[]`.
- `lists saved before files read with empty ones`: a stored list without `sharedFiles` and flows without `files` → `[]` each.
- `saving edits keeps a flow's files`: a stored flow with `files: ['src/a.tsx']`, saved with a new name → `files` unchanged; a new designer flow gets `[]`.

`merge-scan.test.ts`:

- `Refresh updates files on an existing flow and changes nothing else`: an edited active flow (`name` changed by the designer, `files: ['src/old.tsx']`), scan returns it with another name and `files: ['src/new.tsx']` → the flow deep-equals the one before except `files: ['src/new.tsx']`.
- `an empty or missing list keeps the old files`: `files: []` and no `files` → `['src/old.tsx']` both times.
- `hidden flows keep their files`: an ignored and a deleted flow returned with new files → unchanged.
- `a new flow takes its files`, also when it is added from a conflict with choice `new` (through `resolveConflict` in `flows.test.ts` if simpler).
- `sharedFiles are replaced when returned and kept when empty`.

`scan.test.ts`:

- `the scan asks for files per flow and for sharedFiles`: the parsed `--json-schema` has `flows.items.properties.files` `{ type: 'array', items: { type: 'string' }, maxItems: 30 }` in `required`, and a top-level `sharedFiles` of the same shape, also required; the prompt contains `files` and `sharedFiles` and the words `route config` and `package.json`.
- `a failed scan keeps files and sharedFiles`: a stored list with both, a fake `runClaude` returning `{ ok: false }` → the stored list is unchanged.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/flows.test.ts src/main/merge-scan.test.ts src/main/scan.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- Prompt lines, added to the per-flow list and after it: `- files: up to 30 paths, relative to this repository, of the source files this flow's screens come from: its pages, the components they use, the route config and the guards.` and `Also return sharedFiles: up to 30 paths of files a change to which changes every screen, such as global styles, the theme, translation files, the main layout and package.json.`
- `mergeScan`: an active flow the scan found takes `item.files` when it is non-empty; anything else keeps `flow.files`. `newFlow` takes `item.files ?? []`. The list takes `sharedFiles` when non-empty. Add to the `mergeScan` doc comment: "The one exception to 'only adds': `files` and `sharedFiles` are replaced on active flows, because they are not the designer's and outdated marks need them current. An empty list keeps the old one."
- `withDefaults` fills `files` and `sharedFiles` with `[]` when they are not arrays of strings; `applyEdits` keeps `old?.files ?? []`; `emptyList` gains `sharedFiles: []`. `scan.ts` passes `parsed.sharedFiles` to `applyScan`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/flows.test.ts src/main/merge-scan.test.ts src/main/scan.test.ts && pnpm typecheck && npx vitest run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/main src/renderer
git commit -m "feat: the scan lists the source files behind each flow and those every screen uses"
```

### Task 4: Which screenshots no longer match the code

**Files:**

- Create: `src/main/git.ts`, `src/main/outdated.ts`, `src/main/testing/git-repos.ts`
- Modify: `src/main/updater.ts` (imports `gitEnv` from `git.ts`), `src/main/capture.ts`, `src/shared/types.ts`, `src/shared/bridge.ts`, `src/preload/preload.ts`, `src/main/main.ts`, `src/renderer/test/fakeBridge.ts`
- Test: `src/main/git.test.ts`, `src/main/outdated.test.ts`, `src/main/capture.test.ts`

**Interfaces:**

- Produces in `git.ts`:

```ts
export const gitEnv: NodeJS.ProcessEnv; // moved from updater.ts unchanged
export type Git = (cwd: string, args: string[]) => Promise<RunResult>;
export const git: Git; // run('git', args, { cwd, env: gitEnv, timeoutMs: 60_000 })
export interface ComparedCommit {
	commit: string | null;
	fetchFailed: boolean;
}
export const fetchFailedNotice = "Couldn't fetch the app repo; using what was fetched last.";
export function comparedCommit(appRepo: string, runGit?: Git): Promise<ComparedCommit>;
```

`comparedCommit`: `rev-parse --abbrev-ref --symbolic-full-name @{upstream}`; when that works, `fetch --quiet`, then `rev-parse --verify --quiet @{upstream}^{commit}`; otherwise `rev-parse --verify --quiet HEAD^{commit}` and no fetch. Calls for the same `appRepo` while one is running get the same promise.

- Produces in `types.ts`:

```ts
export const outdatedStates = ['outdated', 'maybe-outdated', 'cant-tell', 'fresh'] as const;
export type OutdatedState = (typeof outdatedStates)[number];
export interface ScreenOutdated {
	state: OutdatedState;
	reason: string | null;
}
export interface OutdatedReport {
	commit: string | null; // the commit compared against
	notice: string | null; // fetchFailedNotice, or null
	screens: Record<string, ScreenOutdated>; // by screenStoreKey, in flow order; screens with no mark are absent
}
```

- Produces in `outdated.ts`: `fileMatches(changed: string, listed: string): boolean` and

```ts
export function checkOutdated(options: {
	appRepo: string | null;
	list: FlowList;
	record: CaptureRecord;
	runGit?: Git;
	compared?: (appRepo: string) => Promise<ComparedCommit>;
}): Promise<OutdatedReport>;
```

Reasons:

| State            | Reason                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| `outdated`       | `<first matching changed file> changed.`                                                           |
| `maybe-outdated` | `<first matching shared file> changed.`                                                            |
| `cant-tell`      | `This screenshot has no commit to compare.` (null or not hex, decision 14)                         |
|                  | `The commit of this screenshot is no longer in the app repo.` (`cat-file -e <sha>^{commit}` fails) |
|                  | `Refresh the flows to list the files behind this flow.` (no `files`, no shared change)             |
|                  | `Git couldn't compare the commits.` (`diff` fails)                                                 |
|                  | `Git couldn't read the app repo.` (no compared commit)                                             |
| `fresh`          | null                                                                                               |

- Produces in `src/main/testing/git-repos.ts`: `createTestRepos(files: Record<string, string>)` returning `{ root, app, publisher, git(repo, ...args): Promise<string>, head(repo): Promise<string>, publish(changes: Record<string, string | null>): Promise<string> }` (`null` deletes the file; returns the new commit), built as in `updater.test.ts`: a bare `origin.git`, a publishing clone and the app's clone, with `GIT_CONFIG_GLOBAL=/dev/null` and a made-up author.
- Modifies `capture.ts`: the default `commitOf` is `async (appRepo) => (await comparedCommit(appRepo)).commit`.
- Produces in `FlowBridge`: `getOutdated: (projectId: string) => Promise<OutdatedReport>; // 'captures:outdated'`.

- [ ] **Step 1: Write the failing tests**

`git.test.ts` (files `src/pages/offers.tsx`, `README.md`; a recording wrapper around `git` keeps each call's args):

- `with an upstream it fetches and compares against it, and never touches the working tree`: `publish({ 'src/pages/offers.tsx': 'v2' })` → `commit` is that new commit, `fetchFailed` false; the app's `HEAD`, its `git status --porcelain` (empty) and the file's text are as before.
- `without an upstream it compares against HEAD and does not fetch` (Review Focus 5): `git checkout -b local` in the app → `commit` is the app's HEAD, no recorded `fetch`, `fetchFailed` false.
- `a failed fetch uses what was fetched last and says so` (Review Focus 5): publish a commit, then `git remote set-url origin <root>/missing.git` → `fetchFailed` true, `commit` is the upstream as cloned.
- `two checks at once share one fetch`: `Promise.all` of two calls → one recorded `fetch`.
- `a folder that is not a git repo has no commit`: a fresh temp folder → `{ commit: null, fetchFailed: false }`.
- `git never asks for a password`: `gitEnv.GIT_TERMINAL_PROMPT === '0'` and `gitEnv.GIT_SSH_COMMAND` contains `BatchMode=yes`.

`outdated.test.ts` (files `src/pages/offers.tsx`, `src/pages/people.tsx`, `src/pages/offers/list.tsx`, `src/styles.css`, `README.md`; list with flows `offers` (`files: ['src/pages/offers.tsx']`, screen `new-offer`) and `people` (`files: ['src/pages/people.tsx']`, screen `list`), `sharedFiles: ['src/styles.css']`; a `CaptureRecord` literal whose entries carry the app's HEAD as `commit`):

- `a change to a listed file marks the screen`: publish `src/pages/offers.tsx` → `offers/new-offer` is `{ state: 'outdated', reason: 'src/pages/offers.tsx changed.' }`, `people/list` is `fresh`.
- `a change elsewhere doesn't`: publish `README.md` → both `fresh`.
- `a shared file marks every captured screen maybe outdated`: publish `src/styles.css` → both `maybe-outdated`; with `src/pages/offers.tsx` too → `offers` outdated, `people` maybe.
- `an unknown commit gives Can't tell`: an entry with commit `'f'.repeat(40)` → the "no longer in the app repo" reason.
- `an empty files gives Can't tell`: `people` with `files: []` → the Refresh reason; with `src/styles.css` changed → `maybe-outdated`.
- `the oldest variant's commit counts`: `1440` taken at the first commit, `390` (later `takenAt`) after the offers change → `outdated`.
- `no mark without a capture, after couldn't reach, on deleted screens and hidden flows`: each absent from `screens`.
- `uncommitted changes are left out`: edit `src/pages/offers.tsx` in the app's working tree without committing → `fresh`.
- `one diff per distinct commit`: three screens at two commits → two recorded `diff` calls.
- `a commit that isn't a hex SHA never reaches git` (Review Focus 1): commit `--output=/tmp/x` → `cant-tell` with the "no commit" reason, and no recorded call contains it.
- `an app repo inside a bigger repo` (Review Focus 2): repos whose files sit under `apps/web/`, the app repo `<app>/apps/web`, list files relative to it → a change to `apps/web/src/pages/offers.tsx` marks `offers`.
- `renamed, deleted and folder entries still mark` (Review Focus 3): `git mv src/pages/offers.tsx src/pages/offer.tsx` published → outdated; deleting `src/pages/people.tsx` → `people` outdated; `offers` listing `src/pages/offers/` and `src/pages/offers/list.tsx` changed → outdated. `fileMatches('src/pages/offers-old.tsx', 'src/pages/offers')` is false.
- `git failures`: `compared` returning `{ commit: null, fetchFailed: false }` → every captured screen `cant-tell` with "Git couldn't read the app repo."; `fetchFailed: true` → `notice` is `fetchFailedNotice`; `appRepo: null` → `{ commit: null, notice: null, screens: {} }`.

`capture.test.ts`:

- `the capture commit is the compared one`: a manager without `commitOf`, the app repo from `createTestRepos` with a published commit the app has not merged → the fake `take` receives `deps.commit` equal to that published commit.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/git.test.ts src/main/outdated.test.ts src/main/capture.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `checkOutdated` walks active flows and their live screens in list order, takes screens with at least one capture whose `last?.outcome` is not `couldnt` or `recipe-broke`, picks the commit of the capture with the oldest `takenAt`, and runs per distinct valid commit: `cat-file -e <sha>^{commit}`, then `diff --name-only -z --no-renames --relative <sha> <compared>`, split on `\0`. Then decisions 9 and 10.
- `main.ts`: `getOutdated` checks `projectId(id)`, reads the project, its flows and its capture record, and returns `checkOutdated(...)`; an unknown project returns `{ commit: null, notice: null, screens: {} }`. `fakeBridge` default: the same empty report.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/git.test.ts src/main/outdated.test.ts src/main/capture.test.ts src/main/updater.test.ts && pnpm typecheck && pnpm lint`
Expected: PASS (the updater tests still pass with the moved `gitEnv`).

- [ ] **Step 5: Commit**

```bash
git add src/main/git.ts src/main/git.test.ts src/main/outdated.ts src/main/outdated.test.ts src/main/testing/git-repos.ts src/main/updater.ts src/main/capture.ts src/main/capture.test.ts src/shared src/preload/preload.ts src/main/main.ts src/renderer/test/fakeBridge.ts
git commit -m "feat: mark screenshots outdated when the files behind their flow changed upstream"
```

### Task 5: Change counts in the summary, and Explain changes

**Files:**

- Create: `src/main/explain.ts`, `src/shared/summary-text.ts`
- Modify: `src/shared/types.ts`, `src/main/capture.ts`, `src/main/captures.ts`, `src/shared/bridge.ts`, `src/preload/preload.ts`, `src/main/main.ts`, `src/renderer/test/fakeBridge.ts`, `src/renderer/features/capture/useCapture.ts`, `src/renderer/features/capture/CaptureSheet.tsx`, `src/renderer/features/capture/summaryText.ts`
- Test: `src/main/explain.test.ts`, `src/main/capture.test.ts`, `src/main/summary-text.test.ts`, `src/renderer/features/capture/summaryText.test.ts`, `src/renderer/features/capture/CaptureSheet.test.tsx`

**Interfaces:**

- Consumes: `readOnlyArgs`, `RunClaude` (screenshots Task 9), `countChanges` (Task 2), `setExplanations`, `variantList`.
- Produces in `types.ts`: `RunSummary` gains `changed: number; newScreens: number; explain: 'off' | 'done' | 'failed'` (the store reads a stored `lastRun` without them as `0`, `0`, `'off'`).
- Produces in `src/shared/summary-text.ts`: `takenText(summary: Pick<RunSummary, 'taken' | 'couldnt' | 'changed' | 'newScreens'>): string`.
- Produces in `explain.ts`:

```ts
export const maxExplained = 20;
export const notExplained = 'Not explained (limit of 20 per run).';
export const explainFailed = "Couldn't explain the changes.";
export interface ExplainItem {
	ref: ScreenRef;
	variant: string;
	flowName: string;
	screenName: string;
	changedShare: number | null;
	sizeChanged: boolean;
	before: Buffer;
	after: Buffer;
}
export function explainPrompt(screens: { n: number; flowName: string; screenName: string }[]): string;
export function explainArgs(prompt: string, denyFolders: string[]): string[]; // readOnlyArgs with the schema below
export function parseExplainResult(stdout: string, count: number): Map<number, string> | null; // null when unreadable
export function explainChanges(options: {
	items: ExplainItem[];
	denyFolders: string[];
	runClaude: RunClaude;
	signal: AbortSignal;
	tmpRoot?: string; // default os.tmpdir()
}): Promise<
	{ ok: true; lines: { ref: ScreenRef; variant: string; explanation: string }[] } | { ok: false; message: string }
>;
```

Schema: `{ type: 'object', properties: { screens: { type: 'array', items: { type: 'object', properties: { n: { type: 'integer' }, line: { type: 'string' } }, required: ['n', 'line'] } } }, required: ['screens'] }`.

- Modifies `capture.ts`: `start(projectId, scope, variants, explain: boolean = false)`; the summary gets `countChanges(record, startedAt)`; `doneMessage` is `takenText(summary)` plus the login sentence.
- Modifies the bridge: `startCapture: (projectId, scope, variants, explain: boolean) => Promise<void>`; main passes `flag(explain)`. `useCapture().start(scope, variants, explain)`; the sheet passes `false` until Task 6 adds the checkbox.

- [ ] **Step 1: Write the failing tests**

`summary-text.test.ts`:

| `{ taken, couldnt, changed, newScreens }` | `takenText`                                                 |
| ----------------------------------------- | ----------------------------------------------------------- |
| `14, 0, 3, 1`                             | `14 screens taken: 3 changed, 1 new.`                       |
| `14, 2, 0, 0`                             | `14 screens taken: nothing changed. 2 couldn't be reached.` |
| `1, 0, 0, 1`                              | `1 screen taken: 1 new.`                                    |
| `0, 3, 0, 0`                              | `No screens taken. 3 couldn't be reached.`                  |

`explain.test.ts` (items from `testPng`; a fake `RunClaude` that records `args`, `cwd`, and `readdir(cwd)` plus each file's bytes at call time):

- `Claude gets only a temp folder with the before and after images`: two items → `cwd` starts with `tmpRoot`; its listing is exactly `['1-after.png', '1-before.png', '2-after.png', '2-before.png']` with the items' bytes; after the call `cwd` no longer exists, also when the fake throws.
- `the arguments stay read-only and name no folder in the prompt`: `--tools` `Read,Grep,Glob`, `--setting-sources` `user`, `--no-session-persistence` and `--strict-mcp-config` present; deny has `Read(//<each deny folder>/**)`; the prompt holds both screens' flow and screen names, `1-before.png`, and none of the deny folders or `tmpRoot`.
- `at most 20, the most changed first`: 22 items with shares `0.01 … 0.22` and one more with `sizeChanged: true` → 40 files; `1-before.png` is the size-changed item, `2-…` the 0.22 one; the three least changed get `notExplained`.
- `the answer becomes one line per screen`: structured output `{ screens: [{ n: 1, line: '  The total moved below the table. ' }, { n: 9, line: 'x' }] }` → item 1 gets `The total moved below the table.`, `n: 9` is dropped, item 2 gets no line; a 300-character line is cut to 200.
- `a failure says so and sets nothing`: `{ ok: false }`, unreadable JSON, `is_error: true` → `{ ok: false, message: explainFailed }`.

`capture.test.ts` (the real capture store; the fake `take` saves images with `captures.saveImage`; before the run each screen already has a `default` capture of `testPng(100, 100)`):

- `the summary counts changed and new screens`: the fake saves a changed image for `a/x`, the same for `a/y`, a first image for `c/z` → `done` with `3 screens taken: 1 changed, 1 new.`, `summary.changed` 1, `newScreens` 1, `explain` `'off'`.
- `explain is off unless asked`: `start` without `explain` → `runClaude` never called.
- `explain runs once after the flows, for the changed default variants`: `explain: true` → `running` event `Claude is explaining 1 change…`; one `runClaude` call; the record's `a/x` `default` entry has the fake's line; `summary.explain` `'done'`; deny includes the data folder, the app repo and the screenshot folder.
- `a failure keeps the pills`: the fake returns `{ ok: false }` → `a/x` still `changed` with `explanation` null, `summary.explain` `'failed'`.
- `a cancelled run explains nothing`: cancel during `take` → `runClaude` never called.

Window: `summaryText.test.ts` first lines follow `takenText`, and `explain: 'failed'` adds `Couldn't explain the changes.`; the screenshots plan's `No screens taken, 3 couldn't be reached.` row becomes `No screens taken. 3 couldn't be reached.`. `CaptureSheet.test.tsx`: `Start` calls `startCapture('alpha', scope, { widths: [1440], themes: ['light'], languages: [] }, false)`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/summary-text.test.ts src/main/explain.test.ts src/main/capture.test.ts && npx vitest run src/renderer/features/capture`
Expected: FAIL.

- [ ] **Step 3: Implement**

- The prompt says, in plain words: each numbered pair is a screen before and after a code change, named by its flow and screen; look at both with Read; write one short line per screen on what visibly changed, in the words of the UI, such as "The total moved below the table; a 'Discount' row is new."; ignore pixel noise; return every number.
- The manager's explain step runs after the last flow when the run was not cancelled: candidates from decision 7, images from `captures.image(…, 'previous')` and `'current'` (a pair with a missing image is skipped), `explainChanges` (which calls `runClaude(args, { cwd, signal, timeoutMs: 5 * 60_000 })`), then `setExplanations` with Claude's lines and `notExplained` for the rest. No candidate leaves `explain` at `'off'`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared src/main/explain.ts src/main/explain.test.ts src/main/summary-text.test.ts src/main/capture.ts src/main/capture.test.ts src/main/captures.ts src/preload/preload.ts src/main/main.ts src/renderer
git commit -m "feat: count changed screens in the run summary and let Claude explain them on request"
```

### Task 6: Pills, Re-take outdated and the Explain checkbox

**Files:**

- Create: `src/renderer/features/capture/ScreenMarks.tsx`, `src/renderer/features/capture/changeText.ts`, `src/renderer/features/capture/outdated.ts`
- Modify: `src/renderer/lib/queries.ts`, `src/renderer/lib/events.ts`, `src/renderer/features/capture/CaptureSheet.tsx`, `src/renderer/features/flows/ScreenRows.tsx`, `src/renderer/features/flows/FlowEditor.tsx`, `src/renderer/features/projects/ProjectHeader.tsx`, `src/renderer/features/projects/ProjectPage.tsx`
- Test: `src/renderer/features/capture/changeText.test.ts`, `src/renderer/features/capture/CaptureSheet.test.tsx`, `src/renderer/features/flows/FlowEditor.test.tsx`, `src/renderer/features/projects/ProjectPage.test.tsx`, `src/renderer/lib/events.test.tsx`

**Interfaces:**

- Consumes: `getOutdated` (Task 4), `screenChange` (Task 2), `parseScreenStoreKey`.
- Produces: `keys.outdated(id)` and `useOutdated(projectId: string, check: boolean)` (`check` true: `refetchOnMount: 'always'`; false: reads the cache, fetching only when empty). `events.ts` invalidates `keys.outdated` on a scan's `done` and a capture's `done` and `cancelled`.
- Produces in `changeText.ts`: `changeLabel(change: ScreenChange): string`, `bestEffort` (the sentence below), `outdatedTitle(mark: ScreenOutdated): string` (`reason` then `bestEffort`, space-separated).
- Produces in `outdated.ts`: `outdatedRefs(report: OutdatedReport | undefined): ScreenRef[]` (outdated and maybe-outdated, in report order).
- Produces: `ScreenMarks({ change, outdated, onOpenChange }: { change: ScreenChange | null; outdated: ScreenOutdated | undefined; onOpenChange: () => void })`, rendered right after the capture status pill of each saved, live row in the editor. `onOpenChange` is wired to Task 7's viewer; until then the editor keeps the chosen screen in state.

Copy:

| Where                | Text                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| changed pill         | `Changed · 4%` (share ≥ 1%: whole percent), `Changed · 0.3%` (under 1%: one decimal), `Changed · new size`, `Changed` |
| outdated pills       | `Outdated` (warn tone), `Maybe outdated` (warn, dashed), `Can't tell` (muted text, not a pill)                        |
| `bestEffort`         | `Claude listed the files behind each flow, so a change deep in an import chain can be missed.`                        |
| header button        | `Re-take outdated (2)`                                                                                                |
| sheet checkbox, hint | `Explain changes with Claude` · `Uses Claude tokens: one short look per changed screen.`                              |

- [ ] **Step 1: Write the failing tests**

- `changeText.test.ts`: shares `0.0423` → `Changed · 4%`, `0.003` → `Changed · 0.3%`, `sizeChanged` → `Changed · new size`, `null` → `Changed`; `outdatedTitle({ state: 'outdated', reason: 'src/pages/offers.tsx changed.' })` → that reason, a space, `bestEffort`.
- `FlowEditor.test.tsx` (`getCaptures` gives `new-offer` a changed `default` capture with share 0.04 and explanation `A row is new.`, `offer-42` same, `offer-new` new; `getOutdated` gives `new-offer` outdated, `offer-42` cant-tell with the Refresh reason, `offer-new` maybe-outdated):
  - `new-offer`'s row has a button `Changed · 4%`, the text `A row is new.` and `Outdated` whose `title` ends with `bestEffort`;
  - `offer-42` has no changed pill and the text `Can't tell` with `title` `Refresh the flows to list the files behind this flow.`;
  - `offer-new` has `Maybe outdated` and no `New` pill;
  - with a report already in `keys.outdated('alpha')`, opening the editor does not call `getOutdated`.
- `ProjectPage.test.tsx` (`getOutdated` gives two outdated or maybe-outdated screens, one cant-tell, one fresh):
  - `getOutdated('alpha')` is called on render, again after `emitScan({ projectId: 'alpha', state: 'done' })` and after `emitCapture({ projectId: 'alpha', state: 'done', … })`;
  - the header shows `Re-take outdated (2)`; clicking it opens the sheet, whose `Start` calls `startCapture('alpha', { kind: 'screens', screens: [<the two refs in report order>] }, <all project variants>, false)`;
  - with none outdated the button is absent; while a run is going it is disabled;
  - a report with `notice` shows `Couldn't fetch the app repo; using what was fetched last.` under the header.
- `CaptureSheet.test.tsx`: the `Explain changes with Claude` checkbox is unchecked with its hint; checking it makes `Start` send `true`; closing and opening the sheet again shows it unchecked.
- `events.test.tsx`: a capture `cancelled` event invalidates `keys.outdated('alpha')`.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/renderer/features/capture src/renderer/features/flows src/renderer/features/projects src/renderer/lib`
Expected: FAIL.

- [ ] **Step 3: Implement**

- The changed pill is a `<button type="button">` around `Pill` with the focus outline classes of `Button`; the explanation sits under it as `text-xs text-muted`. `Can't tell` is `text-xs text-faint` with `title`.
- `ProjectPage` calls `useOutdated(project.id, true)` and gives `ProjectHeader` the count and an `onRetakeOutdated` that opens the `CaptureSheet` the Take screenshots button opens, with the `outdatedRefs` scope. The button is `variant="secondary" size="small"`, after Take screenshots. `FlowEditor` calls `useOutdated(project.id, false)`.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run && pnpm typecheck && pnpm lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer
git commit -m "feat: show changed and outdated screens, and re-take only the outdated ones"
```

### Task 7: Before / after viewer, README, and a look at the real window

**Files:**

- Create: `src/renderer/features/capture/BeforeAfterViewer.tsx`
- Modify: `src/renderer/ui/ImageCanvas.tsx`, `src/renderer/features/flows/FlowEditor.tsx`, `README.md`
- Test: `src/renderer/features/capture/BeforeAfterViewer.test.tsx`, `src/renderer/ui/ImageCanvas.test.tsx`

**Interfaces:**

- Consumes: `getCaptureImage(…, 'previous' | 'current' | 'diff')`, `screenChange`, `ImageCanvas`, `Segmented`.
- Produces: `ImageCanvas` gains `scroll?: boolean` (default true; false drops its own scrolling box so a parent can scroll several canvases together). `BeforeAfterViewer({ project, flow, screen, record, onClose }: { project: Project; flow: Flow; screen: Screen; record: CaptureRecord; onClose: () => void })`, opened by the changed pill.

- [ ] **Step 1: Write the failing tests** (`createImageBitmap` and `getContext` stubbed as in the screenshots plan's `ImageCanvas` test; `new-offer` has `1440` changed 0.04 with explanation `A row is new.`, `390` changed with `sizeChanged: true`, previous `1440×2100`, current `1440×2380`)

- `ImageCanvas.test.tsx`: `scroll={false}` renders no element with `overflow-auto` around the canvas.
- `BeforeAfterViewer.test.tsx`:
  - `opens on the most changed variant, side by side`: heading `New offer`; a variant switch with `1440` and `390`, `390` chosen (size change ranks first); a `Segmented` labelled `View` with `Side by side`, `Slider`, `Difference`, the first chosen; canvases labelled `Before` and `After` whose closest `.overflow-auto` ancestor is the same element (one scroll for both); `getCaptureImage` called with `'previous'` and `'current'` for `390`.
  - `the size change is said in words`: `Size changed: 1440×2100 → 1440×2380`; `Difference` shows `No difference image: the size changed.` and `getCaptureImage` is never called with `'diff'`.
  - `slider`: switch to `1440`, choose `Slider` → a range input `Slider position` at 50; set it to 30 → the `After` layer's `style.clipPath` is `inset(0 70% 0 0)`.
  - `difference`: choose `Difference` on `1440` → `getCaptureImage('alpha', 'offers', 'new-offer', '1440', 'diff')`, a canvas labelled `Difference`.
  - `the explanation shows`: on `1440`, the text `A row is new.`; a `Not explained (limit of 20 per run).` explanation shows as is.
  - `Escape closes`: `onClose` called. No `<img>` anywhere.
- `FlowEditor.test.tsx`: clicking `Changed · 4%` opens the viewer for that screen.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/renderer/ui src/renderer/features/capture src/renderer/features/flows`
Expected: FAIL.

- [ ] **Step 3: Implement**

- A `<dialog>` opened with `showModal()`, in the `DuplicatesModal` style at `w-[min(1040px,calc(100vw-48px))]`, like `CaptureViewer`. Side by side: one `max-h-[70vh] overflow-auto` box holding a two-column grid of `ImageCanvas scroll={false}`. Slider: both canvases stacked in one scrolling box, `After` on top clipped with `clipPath: inset(0 ${100 - position}% 0 0)`. Under the views: the explanation, the share (`4% of the screen changed`) and `Taken <time ago>` from the entry.
- README, a "Keeping screenshots up to date" section: Changed, Same and New after each run (under 0.1% counts as Same) at no token cost; the viewer; Explain changes is off by default, costs tokens, at most 20 screens per run, and Claude sees only copies of the default variant's images in a temp folder; Outdated, Maybe outdated and Can't tell, that the app runs `git fetch` in the app repo and compares with the upstream branch, never changing the checkout, and that the marks are best effort; when the check runs; diff images live in `captures/<project id>/diff/` next to `projects.json`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test`
Expected: PASS.

- [ ] **Step 5: Look at it in the real window**

`pnpm build`, then with a throwaway `FLOW_USER_DATA` holding a made-up project whose app repo is a throwaway git repo with two commits (the second changes a file one flow lists), a flows file with `files` and `sharedFiles`, and a capture record whose commits are the first commit, with one changed (with an explanation), one same and one new screen: `FLOW_SNAPSHOT=<file>.png FLOW_VIEW=flow FLOW_THEME=dark pnpm start`, again with `light`, and `FLOW_VIEW=project`.
Expected: the Changed, Outdated and Can't tell marks and `Re-take outdated (N)` show in both themes, with no text clipped or overlapping.

- [ ] **Step 6: Commit**

```bash
git add src/renderer README.md
git commit -m "feat: compare a changed screen before and after, side by side, with a slider or as a difference"
```

---

## Spec conflicts found while planning

- **The capture commit.** The screenshots spec and plan record `git rev-parse HEAD`; this spec wants the compared ref's commit (`@{upstream}` after a fetch), because the test environment runs what is pushed. Task 4 changes the capture manager's default `commitOf`; the screenshots plan's `commitOf` option and its test stay.
- **`getOutdated`'s states.** The spec lists `outdated | cant-tell | fresh` but also marks screens "Maybe outdated". The report carries `maybe-outdated` as a fourth state (decision 8).
- **Diff images "next to the capture".** The screenshot folder is what goes to Figma, so they live next to the previous images in the app's data instead (decision 1).
- **Summary wording.** The screenshots plan's `No screens taken, 3 couldn't be reached.` becomes `No screens taken. 3 couldn't be reached.` so that one sentence pattern holds the change counts (decision 6, Task 5 updates both tests).
- **`imageKind('diff')`.** The screenshots plan refuses it "until keep-up-to-date adds it"; Task 2 flips that test.
