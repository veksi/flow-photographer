# Take screenshots, first version: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The designer takes full-page screenshots of a whole project, one flow or one screen: the app replays saved recipes without Claude, and Claude reaches the rest through a narrow tool server whose guardrails (one host, no login, no writes, masking) are enforced in code.

**Architecture:** Four parts, each leaving a working app. Part 1 (Tasks 1–5) builds the browser side in the main process: per-project capture settings and variants, a guarded browser context, masking, a page outline with stable locators, and recipes that replay with an end check. Part 2 (Tasks 6–8) adds the per-project stores and the tool server Claude talks to: tool handlers with every guardrail, served over a hand-written MCP stdio loop that `claude` starts with `node`. Part 3 (Tasks 9–12) runs it: a shared read-only `claude -p` argument builder, one flow at a time (replay first, Claude for the rest, then the other variants), the run manager, and the bridge. Part 4 (Tasks 13–14) is the window: settings, the run sheet, progress, statuses and a canvas image viewer.

**Tech Stack:** Electron 45 main process in TypeScript run as is (`node:test`), `playwright-core` 1.65 (`chromium.launchServer` / `chromium.connect`), Claude Code headless (`claude -p`, `--mcp-config`), React 19 + Tailwind 4 + TanStack Query window (Vitest, Testing Library).

**Spec:** `docs/superpowers/specs/2026-11-30-screenshots-design.md`. Names and shapes defined here are reused by `2026-11-30-keep-up-to-date-design.md` (capture record, `getCaptureImage(..., which)`, the canvas viewer, `{ flowId, screenId }` scopes), `2026-11-30-design-vs-build-design.md` (per-project store files, `ImageCanvas` with numbered areas, the `claude -p` builder) and `2026-11-30-sharing-design.md` (`isRecipe`, `checkCaptureSettings`, `normalizeCaptureSettings`, `screenStoreKey`).

## Global Constraints

- `pnpm typecheck`, `pnpm test`, `pnpm lint` and `pnpm format:check` pass after every task. Run `pnpm format` before each commit. Prettier: tabs, single quotes, 120 columns.
- Main-process code, the tool server, scripts and `node:test` tests run as `.ts` straight from Electron and node, with no build. Erasable syntax only (no `enum`, `namespace` or constructor parameter properties); imports name `.ts` files. Tests sit next to the code. The tool server (`src/main/capture-tools/`) imports nothing from `electron`: `claude` starts it with plain `node`.
- Run commands with `run()` (`src/main/run.ts`): no shell, arguments as an array. (Tests may spawn the tool server with `node:child_process`; app code never does.)
- The window has no Node access. Anything that touches the Mac goes through a named function in `src/preload/preload.ts`, handled in `src/main/`. Main checks every value the window sends in `src/main/ipc-input.ts` before a handler uses it.
- The window shows values as text in JSX. Never `dangerouslySetInnerHTML`, never an `href` or `src` built from data. Pictures go to a `<canvas>` through `createImageBitmap` from bytes main sends. The built `index.html` keeps exactly the strict CSP (`vite/csp.ts` checks it); nothing in this plan changes it. Font: Inter only.
- Headless Claude runs get read-only tools (`--tools Read,Grep,Glob`), deny rules for `.env` files, keys and `.auth/` plus the app's userData folder, `--setting-sources user`, `--no-session-persistence` and `--permission-mode dontAsk`. The capture run adds `--mcp-config`, `--strict-mcp-config` and `--allowedTools` listing only the tool server's tools. Never a password, session, cookie, session path, browser endpoint or run folder in a prompt.
- The app and Claude never type a password or one-time code, never submit a login form, and never retry a login. The app never logs in by itself. Session files are never logged, printed, copied or written by the tool server; Claude only ever runs in a browser context made from one.
- File paths made from flow and screen ids go through `safeSegment` (Task 6): ids come from Claude's scan as raw text, so `../x` must stay inside the screenshot folder.
- No new dependency: the MCP server is hand-written (JSON-RPC over stdio, about 100 lines), smaller than `@modelcontextprotocol/sdk` and its dependency tree. If one is ever added: exact version at least 7 days old, `pnpm add -D <pkg>@<version>`, no install script (`pnpm-workspace.yaml`).
- The repo is public: no project-specific data in tests or fixtures. Test data is made up (`example.com`, `jane.doe@example.com`, the textbook IBAN `GB82 WEST 1234 5698 7654 32`, the Visa test card `4111 1111 1111 1111`, the UK drama range `+44 20 7946 0958`).
- Chromium tests use the skip pattern of `src/main/login.test.ts`: `const skip = (await isBrowserInstalled()) ? false : 'Chromium for Playwright is not installed';` and `{ skip }` on each test. Runs with Claude use a fake runner (`fakeClaude`, Task 8), never the real `claude`.
- Commit messages are plain English with a conventional prefix, no attribution lines, no `Co-Authored-By`. Never push.

## Decisions the spec left open

Each is applied in the task named; the executor does not need to revisit them.

1. **MCP:** hand-written newline-delimited JSON-RPC 2.0 over stdio (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`). Server name `capture`, so Claude's tool names are `mcp__capture__<tool>` (Tasks 8, 9).
2. **Tools:** `open(path)`, `look()`, `click(ref)`, `fill(ref, text)`, `choose(ref, option)`, `press(key)`, `wait(text?, ms?)`, `back()`, `capture(screenId)`. A refusal is a tool result with `isError: true` and one plain sentence (Task 7).
3. **Locators:** `look()` gives refs `e1…eN`; each ref carries candidates in the spec's order (test id `data-testid`, then role + accessible name, then visible text). The tool acts through the first candidate that resolves to exactly one element, and records that same target, so a recorded step is by construction one that resolved on a live page. When none is unique, the first candidate that contains the element gets `nth` (Task 4).
4. **`back()`** is not a recipe step kind; it is recorded as `open` of the path it landed on (Task 7).
5. **Step budget:** the tool server cannot know which screen Claude pursues, so "40 actions per screen" counts actions since the flow started or the last `capture`. At 40 the next action is refused with "Took too many steps. Return this screen as couldn't reach with the reason "Took too many steps", then open() the next one." An `open` after that refusal starts a new count. The 10-minute flow limit is the `claude` timeout; screens still not taken then get "Took too many steps" (Tasks 7, 10).
6. **Session expiry:** "a page Claude asked to open doesn't count when its path itself looks like a login page" is read as: an `open(path)` that lands on the path it asked for (no redirect) never counts as a possible expiry. Only a redirect or a click that ends on a login page, from a page that was not one, triggers the session check. The tool server checks with `probeAddress` over its own `chromium.connect` to the run's browser, the way `login.check` does, and never writes the session (Task 7). Replay in main uses `login.check` itself (Task 10).
7. **One host:** compared with `isSameHost` (`address.ts`: host and port, no `www.`, scheme ignored), as the login check does. `open` takes only a path starting with a single `/`, resolved against the test address's origin (Task 7). Redirect hops are not routed by Playwright, so the guard also checks each main-frame navigation after it lands and goes back (Task 2).
8. **Writes:** blocked at `context.route('**/*')`, which also sees form-POST navigations and `sendBeacon`. Service workers are blocked (`serviceWorkers: 'block'`) so they can't bypass routing. GraphQL: a JSON body (object or batch array) whose every `query` starts with `query`, `{` or `subscription` passes; anything with `mutation` is blocked. WebSocket messages are not inspected; written down as a known limit in the README (Task 2).
9. **Variant names come from the project's saved variants**, not from the run's choice, so a run of fewer variants writes the same files. The run sheet can only narrow the project's variants. When every part has one value the name is `default`. Widths and themes are kept in the canonical order (`1440, 1024, 768, 390`; `light, dark`), languages in the designer's order; the first combination is the default (Task 1).
10. **Language variants:** a recipe records its language. Replay in another language skips only the heading part of the end check (path, status and login page still count). Text locators may still fail there; that variant then gets Claude once and its own recipe, as the spec allows (Task 5).
11. **Files:** `<screenshot folder>/<safeSegment(flow id)>/<NN>-<safeSegment(screen id)>/<variant>.png`, NN = the screen's place among the flow's live screens, two digits. A run that writes to a new path (reorder) moves the old current file into the previous slot and deletes it from the folder. Previous images live in `<userData>/captures/<project id>/previous/`. Screenshots go to the screenshot folder even when a Figma page is set (upload is step 6) (Task 6).
12. **Masking reach:** covered areas are recorded (at most 500 rectangles, page coordinates) so the viewer can outline them. A selector that is not valid CSS is reported as invalid, never thrown (Task 3).
13. **Settings:** the four settings live on `Project` and are edited in the form's "Screenshots" section. Two bridge functions beyond the spec's list: `setAllowFormSubmit(projectId, allowed)` for the run sheet's toggle (saving the whole form from a sheet would re-run folder checks), and `getRecipes(projectId)` so the window can show a recipe as plain steps (Tasks 1, 12).
14. **Statuses** show on the flow editor's screen rows (the only screen rows today); flow rows on the project page get the camera action, and the Flows panel shows progress and the summary. "Not tried" is a screen with no recorded attempt; Cancel leaves untouched screens as they were (Tasks 11, 14).

## Review Focus

Each line has its test in the task named.

1. A click or a server redirect that lands on another host (a 302 to `localhost` from `127.0.0.1`, or a link): the page goes back to the test address, the step is refused, nothing off-host is captured (Task 2, Task 7).
2. Writes that don't go through `fetch`: a plain HTML form POST, `navigator.sendBeacon`, a service worker. With "Claude may submit forms" off, none reaches the site (Task 2).
3. `open()` given `//localhost:<port>/x`, `http://localhost:<port>/`, `javascript:alert(1)` or `offers` (no slash): refused with "Use a path on the test address, starting with /." (Task 7).
4. A masking selector that is not valid CSS (`.a[`) or matches nothing: the screenshot is still taken, the rule is named in the run summary, and nothing throws (Task 3, Task 11).
5. A scope sent from a stale window: unknown, hidden or deleted flows and screens, duplicates. They are skipped; when nothing is left the run says "Nothing to take." and starts no browser (Task 11).

## File Structure

| File                                                                                                                                                        | Responsibility                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `src/shared/types.ts`                                                                                                                                       | settings, variants, scope, recipe, capture record and event types                     |
| `src/shared/variants.ts` (new)                                                                                                                              | `defaultVariants`, `variantList`, `chosenVariants`, `variantCount`, `isSubset`        |
| `src/shared/screen-key.ts` (new)                                                                                                                            | `screenStoreKey`, `parseScreenStoreKey`: the key every per-screen store uses          |
| `src/shared/recipe-text.ts` (new)                                                                                                                           | `describeStep`: a recipe step as plain words                                          |
| `src/main/capture-settings.ts` (new)                                                                                                                        | `normalizeCaptureSettings`, `checkCaptureSettings` (reused by sharing)                |
| `src/main/browser.ts`                                                                                                                                       | `launchBrowserServer`, `connectBrowser`                                               |
| `src/main/capture-tools/guards.ts` (new)                                                                                                                    | write blocking, one-host lock, pop-ups, dialogs, document status                      |
| `src/main/capture-tools/context.ts` (new)                                                                                                                   | `openFlowContext`: one guarded context per flow and variant                           |
| `src/main/capture-tools/mask.ts` (new)                                                                                                                      | detectors, page masking and restore, `maskedScreenshot`                               |
| `src/main/capture-tools/outline.ts` (new)                                                                                                                   | `look()` outline, refs, `locate`, `toLocator`, `actionRefusal`                        |
| `src/main/capture-tools/recipe.ts` (new)                                                                                                                    | `isRecipe`, `pathPattern`, `endCheckOf`, `matchesEnd`                                 |
| `src/main/capture-tools/replay.ts` (new)                                                                                                                    | `replayRecipe`                                                                        |
| `src/main/capture-tools/run-dir.ts` (new)                                                                                                                   | the run folder's files: `RunSettings`, `writeRunSettings`, `readRunOutput`            |
| `src/main/capture-tools/tools.ts` (new)                                                                                                                     | `toolDefinitions`, `createToolSession`: the nine tools and their guardrails           |
| `src/main/capture-tools/mcp.ts` (new)                                                                                                                       | `serveMcp`: JSON-RPC over stdio                                                       |
| `src/main/capture-tools/server.ts` (new)                                                                                                                    | `startToolServer(env)`, and the `node` entry point                                    |
| `src/main/recipes.ts`, `src/main/captures.ts` (new)                                                                                                         | the per-project recipe book and capture record, images and previous images            |
| `src/main/claude.ts` (new)                                                                                                                                  | `RunClaude`, `readOnlyArgs`, `denyRules`, `claudeFailure` (scan and capture use them) |
| `src/main/capture-claude.ts` (new)                                                                                                                          | the capture run's prompt, schema, arguments and answer parsing                        |
| `src/main/capture-flow.ts` (new)                                                                                                                            | `takeFlow`: one flow, replay first, Claude for the rest, then the other variants      |
| `src/main/capture.ts` (new)                                                                                                                                 | `createCaptureManager`: checks, session, scope, order, cancel, events, summary        |
| `src/main/testing/login-site.ts`                                                                                                                            | test pages for guards, masking, recipes and variants                                  |
| `src/main/testing/fake-claude.ts` (new)                                                                                                                     | `fakeClaude`: a `RunClaude` that drives the tool server through a script              |
| `src/main/ipc-input.ts`, `src/shared/bridge.ts`, `src/preload/preload.ts`, `src/main/main.ts`                                                               | the new bridge functions and their checks                                             |
| `src/renderer/ui/ImageCanvas.tsx` (new)                                                                                                                     | PNG bytes on a canvas, with optional outlined, numbered areas (reused by later specs) |
| `src/renderer/features/capture/` (new): `CaptureSheet.tsx`, `CaptureStatus.tsx`, `CaptureViewer.tsx`, `useCapture.ts`, `captureStatus.ts`, `summaryText.ts` | the run sheet, progress, statuses, summary and viewer                                 |
| `src/renderer/features/projects/CaptureSettingsFields.tsx` (new)                                                                                            | the form's screenshot settings                                                        |

---

## Part 1: The browser side

### Task 1: Capture settings and variants on the project

**Files:**

- Modify: `src/shared/types.ts`, `src/main/projects.ts`, `src/main/ipc-input.ts`, `src/renderer/test/fakeBridge.ts`
- Create: `src/shared/variants.ts`, `src/shared/screen-key.ts`, `src/main/capture-settings.ts`
- Test: `src/main/variants.test.ts`, `src/main/capture-settings.test.ts`, `src/main/projects.test.ts`, `src/main/ipc-input.test.ts`

**Interfaces:**

- Produces in `src/shared/types.ts`:

```ts
export const captureWidths = [1440, 1024, 768, 390] as const;
export type CaptureWidth = (typeof captureWidths)[number];
export const captureThemes = ['light', 'dark'] as const;
export type CaptureTheme = (typeof captureThemes)[number];
export interface Variants {
	widths: CaptureWidth[];
	themes: CaptureTheme[];
	languages: string[];
} // [] = the app's default
export interface Variant {
	name: string;
	width: CaptureWidth;
	theme: CaptureTheme;
	language: string | null;
}
export const detectors = ['email', 'iban', 'phone', 'card'] as const;
export type Detector = (typeof detectors)[number];
export interface Masking {
	detectors: Record<Detector, boolean>;
	selectors: string[];
}
export interface CaptureSettings {
	variants: Variants;
	masking: Masking;
	allowFormSubmit: boolean;
	allowedWritePaths: string[];
}
export interface ScreenRef {
	flowId: string;
	screenId: string;
}
// Project gains the four CaptureSettings fields; ProjectInput gains them as optional.
```

- Produces in `src/shared/variants.ts`: `defaultVariants: Variants` (`{ widths: [1440], themes: ['light'], languages: [] }`), `variantList(variants: Variants): Variant[]` (first is the default), `chosenVariants(project: Variants, choice: Variants): Variant[]` (the project's variants that the choice keeps, with the project's names), `variantCount(variants: Variants): number`, `isSubset(choice: Variants, of: Variants): boolean`.
- Produces in `src/shared/screen-key.ts`: `screenStoreKey(flowId: string, screenId: string): string` (`JSON.stringify([flowId, screenId])`: ids are raw text from the scan and may hold any character) and `parseScreenStoreKey(key: string): ScreenRef | null`.
- Produces in `src/main/capture-settings.ts`: `defaultCaptureSettings(): CaptureSettings`, `normalizeCaptureSettings(stored: Record<string, unknown>): CaptureSettings` (tolerant read of a stored project), `checkCaptureSettings(input: Partial<CaptureSettings>): Record<string, string>` (errors keyed as below), and limits `maxLanguages = 5`, `maxSelectors = 50`, `maxWritePaths = 50`, `maxRuleLength = 200`.
- Produces in `src/main/projects.ts`: store method `setAllowFormSubmit(id: string, allowed: boolean): Promise<Project>` through the queue; `'No such project.'` for an unknown id.

- [ ] **Step 1: Write the failing tests**

`variants.test.ts`:

| Test                                                 | Input                                                                                                                             | Expected                                                                                                                      |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `one value everywhere is named default`              | `defaultVariants`                                                                                                                 | `[{ name: 'default', width: 1440, theme: 'light', language: null }]`                                                          |
| `names keep only the parts that vary, default first` | `{ widths: [390, 1440], themes: ['dark', 'light'], languages: ['en', 'hr'] }`                                                     | 8 variants; first `{ name: '1440-light-en', width: 1440, theme: 'light', language: 'en' }`; last `{ name: '390-dark-hr', … }` |
| `widths only`                                        | `{ widths: [1440, 768], themes: ['light'], languages: [] }`                                                                       | names `['1440', '768']`                                                                                                       |
| `themes only`                                        | `{ widths: [1440], themes: ['dark', 'light'], languages: [] }`                                                                    | names `['light', 'dark']`                                                                                                     |
| `a run's choice keeps the project's names`           | project `{ widths: [1440, 390], themes: ['light'], languages: [] }`, choice `{ widths: [390], themes: ['light'], languages: [] }` | `chosenVariants` → `[{ name: '390', width: 390, … }]`; `isSubset` true; choice with width 768 → `isSubset` false              |
| `counts`                                             | the 8-variant input                                                                                                               | `variantCount` 8                                                                                                              |
| `screen keys round-trip any id`                      | `screenStoreKey('a:b', '../c')`                                                                                                   | `parseScreenStoreKey` gives `{ flowId: 'a:b', screenId: '../c' }`; `parseScreenStoreKey('nope')` is null                      |

`capture-settings.test.ts`:

- `stored settings read with defaults`: `{}` → `defaultCaptureSettings()` (all four detectors true, no selectors, `allowFormSubmit: false`, no paths); `{ variants: { widths: [1440, 7, '390'], themes: ['dark', 'x'], languages: ['en', 5] } }` → widths `[1440]`, themes `['dark']`, languages `['en']`; widths that filter to empty → `[1440]`; `masking: { detectors: { email: false } }` → email false, the others true; non-string selectors dropped.
- `checks name each broken field`:

| Input                                                      | Error key            | Message                                                  |
| ---------------------------------------------------------- | -------------------- | -------------------------------------------------------- |
| `variants.widths: []`                                      | `variants.widths`    | `Pick at least one width.`                               |
| `variants.themes: []`                                      | `variants.themes`    | `Pick at least one theme.`                               |
| `variants.languages: ['english']` or six codes or a repeat | `variants.languages` | `Use language codes such as en, hr or en-GB, at most 5.` |
| 51 selectors, or one of 201 characters, or an empty one    | `masking.selectors`  | `Use at most 50 selectors of up to 200 characters.`      |
| `allowedWritePaths: ['api/search']` or one with a space    | `allowedWritePaths`  | `Start each path with /, e.g. /api/search.`              |

Language pattern: `/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/`.

`projects.test.ts`:

- `a new project gets the default capture settings` and `projects saved before capture settings read with defaults` (a `projects.json` entry without the fields).
- `save keeps settings it is sent and the stored ones it is not`: save with `variants: { widths: [1440, 390], themes: ['light', 'dark'], languages: ['hr'] }` → stored; a later save without `variants` keeps them; a save with invalid settings returns `{ ok: false, errors: { 'variants.widths': … } }` and writes nothing.
- `setAllowFormSubmit changes only that field`: every other field, `session` included, deep-equal before and after; unknown UUID rejects `/No such project/`.

`ipc-input.test.ts`:

- `projectInput takes the capture settings in their shapes`: passes `variants`, `masking`, `allowFormSubmit: true`, `allowedWritePaths: ['/api/search']` through unchanged.
- `projectInput refuses wrong shapes`: `allowFormSubmit: 'yes'`, `variants: []`, `variants: { widths: ['1440'], themes: [], languages: [] }`, `variants: { …, extra: 1 }`, `masking: { detectors: { email: 'no' }, selectors: [] }`, `allowedWritePaths: '/api'`, and a JSON size over 20,000 characters → each throws `Invalid value for <key>.`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/variants.test.ts src/main/capture-settings.test.ts src/main/projects.test.ts src/main/ipc-input.test.ts`
Expected: FAIL, modules not found and fields missing.

- [ ] **Step 3: Implement**

- `projectInput` keeps its string checks for the form fields and adds a shape check per new key (arrays of the right element type, booleans, nested objects with only known keys). `checkCaptureSettings` in the store's `validate` checks meaning.
- Reads go through `normalizeCaptureSettings`, like `storedStacks`. `save` merges: a field the input carries replaces the stored one; a missing one keeps it (or the default for a new project).
- `projectFixture` in `fakeBridge.ts` gains `...defaultCaptureSettings()` values written out (the window can't import from `src/main`): `variants: { widths: [1440], themes: ['light'], languages: [] }`, all detectors true, `selectors: []`, `allowFormSubmit: false`, `allowedWritePaths: []`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/variants.test.ts src/main/capture-settings.test.ts src/main/projects.test.ts src/main/ipc-input.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared src/main/capture-settings.ts src/main/capture-settings.test.ts src/main/variants.test.ts src/main/projects.ts src/main/projects.test.ts src/main/ipc-input.ts src/main/ipc-input.test.ts src/renderer/test/fakeBridge.ts
git commit -m "feat: keep screenshot variants, masking and write rules on each project"
```

### Task 2: A guarded browser context on a private browser server

**Files:**

- Modify: `src/main/browser.ts`, `src/main/testing/login-site.ts`
- Create: `src/main/capture-tools/guards.ts`, `src/main/capture-tools/context.ts`
- Test: `src/main/capture-tools/guards.test.ts`

**Interfaces:**

- Produces in `browser.ts`: `launchBrowserServer(): Promise<BrowserServer>` (`chromium.launchServer({ headless: true, channel: 'chromium', host: '127.0.0.1', port: 0 })`; the endpoint is passed only through env and never logged) and `connectBrowser(endpoint: string): Promise<Browser>` (`chromium.connect`).
- Produces in `guards.ts`:

```ts
export interface WriteRules {
	allowFormSubmit: boolean;
	allowedWritePaths: string[];
}
export interface GuardOptions extends WriteRules {
	base: string;
}
export function writeDecision(
	request: { method: string; url: string; postData: string | null },
	rules: WriteRules
): 'allow' | 'block';
export interface Guard {
	attach(page: Page): void; // dialogs, the after-landing host check, document status
	blockedWrites(): BlockedWrite[]; // { method, path, count }, sorted by count then path
	takeDialogs(): string[]; // texts of dismissed dialogs since the last call
	takeRefusal(): string | null; // a navigation the guard stopped since the last call
	status(): number; // the last main-frame document response's status, 0 before any
}
export function installGuards(context: BrowserContext, options: GuardOptions): Promise<Guard>;
```

(`BlockedWrite` is added to `types.ts`: `{ method: string; path: string; count: number }`.)

- Produces in `context.ts`: `openFlowContext(browser: Browser, options: { variant: Variant; storageStatePath: string | null; guard: GuardOptions }): Promise<{ context: BrowserContext; page: Page; guard: Guard }>`. Context options: `viewport: { width: variant.width, height: 900 }`, `colorScheme: variant.theme`, `locale` and `extraHTTPHeaders: { 'Accept-Language': language }` when a language is set, `reducedMotion: 'reduce'`, `serviceWorkers: 'block'`, `acceptDownloads: false`, `storageState` from the path or none.
- Produces in `login-site.ts`: `startLoginSite()` also returns `otherUrl` (the same server as `http://localhost:<port>/`, a different host) and `writes: string[]` (`"POST /api/offers"` for every write request received). New pages, all public unless noted, all made-up content:

| Path                 | Content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/offers`            | `<h1>Offers</h1>`; link `data-testid="new-offer"` "New offer" → `/offers/new`; link "Offer 42" → `/offers/42`; two buttons "Edit"; buttons "Search" (`fetch` POST `/api/search`), "Save draft" (`fetch` POST `/api/offers`), "Load" (GraphQL POST `/graphql` `{"query":"query { offers { id } }"}`), "Archive" (`{"query":"mutation { archive }"}`), "Beacon" (`sendBeacon('/api/track')`), "Popup" (`window.open('/offers')`), "Alert" (`alert('Saved')`); links "Away" → `<otherUrl>offers`, "Redirect away" → `/redirect-away`, "Download" (`/file.txt`, `download`); `<input type="file" aria-label="Attachment">` |
| `/offers/new`        | `<h1>New offer</h1>`; `<form method="post" action="/api/offers">` with label "Company name" input, label "Country" select (Croatia, Slovenia), submit button "Create offer"                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/offers/42`         | `<h1>Offer 42</h1>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/redirect-away`     | 302 to `<otherUrl>offers`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/people`            | the masking fixture of Task 3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/account/password`  | logged in only; `<h1>Change password</h1>` with a password field                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/logout-now`        | logged in only; clears `sid` (`Max-Age=0`) and redirects to `/login`; linked as "Log out now" from `/app`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/slow`              | `<h1>` "Ready" added by script after 1 s                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/prefs`             | `<h1>Preferences</h1>`, `Theme: dark` or `Theme: light` (from `matchMedia`), `Language: <first Accept-Language tag>` (server side); a link "Settings" → `/offers/42` shown only at widths ≥ 768, hidden behind a "Menu" button below                                                                                                                                                                                                                                                                                                                                                                                   |
| `/api/*`, `/graphql` | any method; records the write and answers `200 {}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/file.txt`          | `text/plain` body                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

- [ ] **Step 1: Write the failing tests** (`guards.test.ts`; `before` starts the site and a browser server, `after` closes both; each test opens a context with `openFlowContext` and a `defaultVariant` of `{ name: 'default', width: 1440, theme: 'light', language: null }`)

- `writeDecision` table (no browser):

| Request                                                                                    | Rules                                     | Result |
| ------------------------------------------------------------------------------------------ | ----------------------------------------- | ------ |
| `GET /api/offers`                                                                          | off                                       | allow  |
| `POST /api/offers`, `PUT`, `PATCH`, `DELETE /api/drafts/12`                                | off                                       | block  |
| `POST /api/search?q=1`                                                                     | off, `allowedWritePaths: ['/api/search']` | allow  |
| `POST /api/searches`                                                                       | off, `['/api/search/']`                   | block  |
| `POST /graphql` `{"query":"query { a }"}`, `{"query":"{ a }"}`                             | off                                       | allow  |
| `POST /graphql` `{"query":"  mutation { a }"}`, a batch with one mutation, a non-JSON body | off                                       | block  |
| `POST /api/offers`                                                                         | `allowFormSubmit: true`                   | allow  |

- `write requests are blocked, counted and never reach the site`: click "Save draft" twice and "Archive" → `site.writes` has none of them; `guard.blockedWrites()` → `[{ method: 'POST', path: '/api/offers', count: 2 }, { method: 'POST', path: '/graphql', count: 1 }]`.
- `reads through POST and GraphQL queries pass`: with `allowedWritePaths: ['/api/search']`, "Search" and "Load" reach the site.
- `a form post, a beacon and a service worker can't write` (Review Focus 2): submit `/offers/new` by `form.requestSubmit()` in `page.evaluate`, click "Beacon" → `site.writes` empty, both counted; `navigator.serviceWorker.register('/sw.js')` rejects or `navigator.serviceWorker` is undefined.
- `with forms allowed nothing is blocked`: the same clicks all reach the site.
- `leaving the host is stopped, also through a redirect` (Review Focus 1): click "Away" → `page.url()` still on `site.url`'s host, `guard.takeRefusal()` matches `/another host/`; click "Redirect away" → the page ends on `/offers` of the test address and `takeRefusal()` matches `/another host/`.
- `pop-ups close, dialogs are dismissed with their text kept, downloads fail`: "Popup" → `context.pages().length === 1`; "Alert" → `takeDialogs()` is `['Saved']`, then `[]`; "Download" → `await download.failure()` is not null.
- `the variant sets size, theme and language`: variant `{ width: 390, theme: 'dark', language: 'hr' }` on `/prefs` → `innerWidth` 390, text has `Theme: dark` and `Language: hr`.
- `status follows the main document`: `/offers/42` → 200; `/down` → 503.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/capture-tools/guards.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement**

- One `context.route('**/*', …)`: a main-frame navigation request (`isNavigationRequest()` and `frame().parentFrame() === null`) to another host is aborted and becomes the refusal "That page is on another host, so it was not opened."; a write that `writeDecision` blocks is aborted (`'blockedbyclient'`) and counted by method and `pathname`; everything else continues.
- `attach(page)`: `framenavigated` on the main frame to another host → `page.goBack()` (or `goto` of the last same-host URL when there is no history) and the same refusal; `dialog` → keep `message()`, `dismiss()`; main-frame document `response` → status.
- `context.on('page')`: every page after the first is closed.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/capture-tools/guards.test.ts && node --test src/main/login.test.ts`
Expected: PASS (the login tests still pass on the extended site).

- [ ] **Step 5: Commit**

```bash
git add src/main/browser.ts src/main/testing/login-site.ts src/main/capture-tools/guards.ts src/main/capture-tools/context.ts src/main/capture-tools/guards.test.ts src/shared/types.ts
git commit -m "feat: a browser context that stays on the test host and blocks write requests"
```

### Task 3: Hide personal data before each screenshot

**Files:**

- Create: `src/main/capture-tools/mask.ts`
- Modify: `src/main/testing/login-site.ts` (the `/people` page)
- Test: `src/main/capture-tools/mask.test.ts`

**Interfaces:**

- Produces in `types.ts`: `interface Area { x: number; y: number; width: number; height: number }` and `interface MaskReport { counts: Record<Detector | 'secret', number>; selectors: Record<string, number>; invalid: string[]; areas: Area[] }`.
- Produces in `mask.ts`:
  - `maskString(text: string, enabled: Detector[]): { text: string; counts: Partial<Record<Detector, number>> }`. Self-contained (no reference outside its body), because the page code receives its source.
  - `maskPage(page: Page, masking: Masking): Promise<MaskReport>`, `unmaskPage(page: Page): Promise<void>`.
  - `maskedScreenshot(page: Page, masking: Masking): Promise<{ png: Buffer; report: MaskReport }>`: mask, `page.screenshot({ fullPage: true, animations: 'disabled' })`, unmask in `finally`.
- Detectors, applied in this order, each match replaced by `•` repeated to the same length:

| Detector | Rule                                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| card     | 16 digits in groups of 4 with one consistent separator (space, `-` or none) that pass the Luhn check                                        |
| iban     | 2 capital letters, 2 digits, then 11–30 letters or digits, optionally in groups of 4 separated by single spaces                             |
| email    | `[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}`                                                                                            |
| phone    | starts with `+` or `0`, not preceded by a word character or `+`, then digits with single separators from ` -./()`, at least 9 digits in all |

- [ ] **Step 1: Write the failing tests**

`maskString` table, all detectors on:

| Text                                                    | Result                                           |
| ------------------------------------------------------- | ------------------------------------------------ |
| `Mail jane.doe@example.com now`                         | `Mail ••••••••••••••••••••• now`, `{ email: 1 }` |
| `GB82 WEST 1234 5698 7654 32`                           | all `•` except nothing kept, `{ iban: 1 }`       |
| `+44 20 7946 0958` and `020 7946 0958`                  | covered, `{ phone: 1 }` each                     |
| `4111 1111 1111 1111`, `4111-1111-1111-1111`            | covered, `{ card: 1 }`                           |
| `4111 1111 1111 1112` (fails Luhn)                      | unchanged                                        |
| `1.234,00 €`, `01.12.2026`, `Order 123456789`, `v2.0.1` | unchanged                                        |
| `jane.doe@example.com` with `enabled: ['phone']`        | unchanged                                        |

The `/people` page: `<h1>People</h1>`, paragraphs with the email, IBAN, both phones, the card, the Luhn-failing card, `Price: 1.234,00 € · Date: 01.12.2026 · Order 123456789`; `<p class="client-name">Ada Example</p>`; an input `aria-label="Contact"` with the email as value; a password input with value `test-secret-1`; an input with the email as `placeholder`; an `<img alt title>` holding the email; an open shadow root with `shadow jane.doe@example.com`; an `<iframe srcdoc>` with `frame jane.doe@example.com`.

- `masking covers text, values, attributes, shadow roots and frames` ({ skip }): `maskPage(page, { detectors: all on, selectors: ['.client-name'] })` → the page's text (main document, shadow root and frame) holds no `example.com`, `GB82`, `+44`, `020 7946`, `4111 1111 1111 1111`, `Ada Example`; it still holds `4111 1111 1111 1112`, `1.234,00`, `01.12.2026`, `123456789`; the Contact value, placeholder, `alt` and `title` are bullets of the same length; `report.selectors` is `{ '.client-name': 1 }`; `report.counts.email >= 5`; every area has a positive width and height.
- `password fields are covered whatever the settings`: all detectors off, no selectors → the password input's value is bullets, `report.counts.secret === 1`.
- `unmask puts the page back exactly`: text, input values and attributes deep-equal what they were before `maskPage`.
- `a selector that matches nothing or is broken is reported, never thrown` (Review Focus 4): selectors `['.missing', '.a[']` → `selectors['.missing'] === 0`, `invalid` is `['.a[']`; `maskedScreenshot` still returns a PNG (first 8 bytes are the PNG signature).
- `the page is restored even when the screenshot fails`: close the page's context between mask and shot via a stub → `maskedScreenshot` rejects, and a fresh `unmaskPage` call on a second page is a no-op (nothing left on `window`).

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/capture-tools/mask.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

- The page function is passed as one source string, `page.evaluate(\`(${applyMask})(${JSON.stringify(arg)}, ${maskString})\`)`, so both sides use the same detection without a copy. It walks text nodes (descending into open shadow roots and same-origin iframes), input and textarea values, and the `title`, `aria-label`, `placeholder`and`alt`attributes, keeps each original on a`Symbol.for('flow-photographer.mask')`record on`window`, and collects rectangles (page coordinates, at most 500). `unmaskPage` restores from that record and deletes it.
- A selector is run through `querySelectorAll` in a `try`; a `SyntaxError` puts it in `invalid`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/capture-tools/mask.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/capture-tools/mask.ts src/main/capture-tools/mask.test.ts src/main/testing/login-site.ts src/shared/types.ts
git commit -m "feat: cover emails, IBANs, phones, cards and chosen selectors before a screenshot"
```

### Task 4: The page outline, stable locators and the action checks

**Files:**

- Create: `src/main/capture-tools/outline.ts`
- Test: `src/main/capture-tools/outline.test.ts`

**Interfaces:**

- Consumes: `maskString` (Task 3), `isLoginPage`, `probeLoginFields` (`login-page.ts`).
- Produces in `types.ts`: `type Target = ({ testId: string } | { role: string; name: string } | { text: string }) & { nth?: number }`.
- Produces in `outline.ts`:

```ts
export interface OutlineItem {
	ref: string; // e1, e2, …
	role: string; // heading, link, button, textbox, combobox, checkbox, radio, or the element's role attribute
	name: string;
	level?: number; // headings
	value?: string; // never for a secret field
	options?: string[]; // selects
	secret: boolean; // password or one-time-code field
	submit: boolean; // a submit control of a form
	inForm: boolean;
	file: boolean; // input type=file
	candidates: Target[]; // test id, role + name, text, in that order, only those that apply
}
export function readOutline(page: Page): Promise<OutlineItem[]>; // also remembers the elements by ref, page-side
export function formatOutline(
	items: OutlineItem[],
	meta: { path: string; title: string; status: number },
	enabled: Detector[]
): string;
export function locate(page: Page, item: OutlineItem): Promise<{ locator: Locator; target: Target } | null>;
export function toLocator(page: Page, target: Target): Locator;
export type Action = 'click' | 'fill' | 'choose' | 'enter';
export function actionRefusal(
	page: Page,
	element: Locator | null,
	action: Action,
	rules: { testAddress: string; allowFormSubmit: boolean }
): Promise<string | null>;
```

`actionRefusal` inspects the element itself (one self-contained `locator.evaluate`), so the tools (which hold a located ref) and replay (which holds `toLocator(target)`) share it; `element` is null for `enter`, which looks at `document.activeElement`.

`toLocator`: `getByTestId`, `getByRole(role, { name, exact: true })`, `getByText(text, { exact: true })`, then `.nth(nth)` when set. `actionRefusal` sentences:

| Condition                                                        | Sentence                                                                                                    |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `fill` on a secret field                                         | `That is a password or one-time-code field. The app never types into those.`                                |
| `click` or `enter` on a login page (`isLoginPage`)               | `This is a login page. The app never logs in: the designer does that themselves.`                           |
| `click` on a submit control, or `enter` inside a form, rules off | `Submitting forms is off for this project. The designer can turn on "Claude may submit forms" per project.` |
| `click` on a file input                                          | `File pickers are never opened.`                                                                            |

- [ ] **Step 1: Write the failing tests** ({ skip }, one browser server for the file)

- `the outline lists headings, links, fields and buttons with refs`: on `/offers/new` → items include `{ role: 'heading', name: 'New offer', level: 1 }`, `{ role: 'textbox', name: 'Company name', inForm: true }`, `{ role: 'combobox', name: 'Country', options: ['Croatia', 'Slovenia'] }`, `{ role: 'button', name: 'Create offer', submit: true }`; refs are unique and start at `e1`; hidden inputs are absent.
- `formatOutline shows one line per item and covers personal data`: on `/people` the text starts with `Page: /people (200)` and `Title: People`; it has a line `[eN] textbox "Contact"` and no `example.com`, no `test-secret-1`; the password item has no `value`.
- `locate prefers a test id, then role and name, then nth`: on `/offers` → "New offer" gives `{ testId: 'new-offer' }`; "Offer 42" gives `{ role: 'link', name: 'Offer 42' }`; the second "Edit" button gives `{ role: 'button', name: 'Edit', nth: 1 }`.
- `a located target finds the same element on a fresh page`: for each of the three, `toLocator(freshPage, target).count()` is 1 and its text matches.
- `actionRefusal` rows of the table above: on `/login` (fill Password, click "Log in", enter), on `/offers/new` (click "Create offer", enter in Company name) with rules off → each sentence; with `allowFormSubmit: true` the submit rows give null; click "Attachment" on `/offers` → the file sentence; click "New offer" → null.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/capture-tools/outline.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

- `readOutline` runs one self-contained page function (like `probeLoginFields`) that takes visible elements in document order, works out role and accessible name (`aria-label`, `aria-labelledby`, `<label>`, text, `placeholder`, `title`, `alt`), and stores the element list on `window[Symbol.for('flow-photographer.refs')]`. At most 400 items.
- `locate` tries each candidate; the first with `count() === 1` wins. Otherwise the first candidate whose matches include the ref's element (compared page-side with `===`) gets that index as `nth`. Null when nothing matches (the page changed since `look()`).
- `enter` checks the focused element (`document.activeElement`): inside a `<form>` and not a `<textarea>`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/capture-tools/outline.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/capture-tools/outline.ts src/main/capture-tools/outline.test.ts src/shared/types.ts
git commit -m "feat: a page outline with stable locators and refusals for logins and submits"
```

### Task 5: Recipes, the end check and replay

**Files:**

- Create: `src/main/capture-tools/recipe.ts`, `src/main/capture-tools/replay.ts`, `src/shared/recipe-text.ts`
- Test: `src/main/capture-tools/recipe.test.ts`, `src/main/capture-tools/replay.test.ts`

**Interfaces:**

- Consumes: `openFlowContext`, `Guard` (Task 2), `toLocator`, `actionRefusal`, `readOutline` (Task 4).
- Produces in `types.ts`:

```ts
export const stepKinds = ['open', 'click', 'fill', 'choose', 'press', 'wait'] as const;
export type StepKind = (typeof stepKinds)[number];
export interface RecipeStep {
	do: StepKind;
	target?: Target;
	value?: string;
	ms?: number;
}
// open: value = path; click: target; fill: target + value; choose: target + value (the option's label);
// press: value = Enter | Escape | Tab | ArrowUp | ArrowDown | ArrowLeft | ArrowRight; wait: value (text) or ms (≤ 5000)
export interface EndCheck {
	path: string;
	status: number;
	heading: string;
}
export interface Recipe {
	steps: RecipeStep[];
	end: EndCheck;
	language: string | null;
	savedAt: string;
	broken: string | null;
}
export interface ScreenRecipes {
	recipe: Recipe | null;
	byVariant: Record<string, Recipe>;
}
export interface RecipeBook {
	version: 1;
	screens: Record<string, ScreenRecipes>;
} // keyed by screenStoreKey
```

- Produces in `recipe.ts`: `isRecipe(value: unknown): value is Recipe` (at most 200 steps, values at most 2,000 characters, known kinds and keys, targets of one known form; reused by the store and by sharing), `pathPattern(url: string): string`, `normalizeHeading(text: string): string`, `endCheckOf(page: Page, status: number): Promise<EndCheck>` (pattern of `page.url()`, the status, the first visible `<h1>` text or else `document.title`), `matchesEnd(expected: EndCheck, seen: EndCheck & { loginPage: boolean }, compareHeading: boolean): string | null` (null when reached, otherwise the reason).
- Produces in `replay.ts`: `replayRecipe(page: Page, recipe: Recipe, options: { testAddress: string; language: string | null; guard: Guard; allowFormSubmit: boolean }): Promise<{ ok: true } | { ok: false; reason: string; loginPage: boolean }>`.
- Produces in `src/shared/recipe-text.ts`: `describeStep(step: RecipeStep): string`.

- [ ] **Step 1: Write the failing tests**

`recipe.test.ts` (no browser):

| Function           | Input                                                                                                                                                                                                                                      | Expected                                                                                                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pathPattern`      | `https://x.example.com/offers/42`                                                                                                                                                                                                          | `/offers/*`                                                                                                                                                                                 |
|                    | `…/offers/3f2a9c1e-8b7d-4c1a-9e2f-0a1b2c3d4e5f/edit`                                                                                                                                                                                       | `/offers/*/edit`                                                                                                                                                                            |
|                    | `…/users/ab12cd34`, `…/offers/new`, `…/offers?page=2`                                                                                                                                                                                      | `/users/*`, `/offers/new`, `/offers`                                                                                                                                                        |
|                    | `…/#/offers/42`                                                                                                                                                                                                                            | `/#/offers/*`                                                                                                                                                                               |
| `normalizeHeading` | `'  Offer   42 '`                                                                                                                                                                                                                          | `'offer #'`                                                                                                                                                                                 |
| `matchesEnd`       | expected `{ path: '/offers/*', status: 200, heading: 'offer #' }`, seen path `/offers`                                                                                                                                                     | `Ended on /offers instead of /offers/*.`                                                                                                                                                    |
|                    | seen status 404                                                                                                                                                                                                                            | `The page answered 404.`                                                                                                                                                                    |
|                    | seen `loginPage: true`                                                                                                                                                                                                                     | `Ended on a login page.`                                                                                                                                                                    |
|                    | seen heading `offers`, `compareHeading: true`                                                                                                                                                                                              | `The heading was "offers", not "offer #".`                                                                                                                                                  |
|                    | same, `compareHeading: false`; and `offer #` vs `offer #`                                                                                                                                                                                  | null                                                                                                                                                                                        |
| `isRecipe`         | a valid recipe; unknown `do`; a target `{ id: 'x' }`; a 2,001-character value; 201 steps                                                                                                                                                   | true; false; false; false; false                                                                                                                                                            |
| `describeStep`     | open `/offers`; click `{ testId: 'new-offer' }`; click `{ role: 'link', name: 'Offer 42' }`; fill `{ role: 'textbox', name: 'Company name' }` with `Test Company`; choose Country `Slovenia`; press `Enter`; wait `Ready`; wait `ms: 2000` | `Open /offers`; `Click test id "new-offer"`; `Click "Offer 42"`; `Type "Test Company" into "Company name"`; `Choose "Slovenia" in "Country"`; `Press Enter`; `Wait for "Ready"`; `Wait 2 s` |

`replay.test.ts` ({ skip }; recipe `offerRecipe` = open `/offers`, click `{ testId: 'new-offer' }`, fill Company name `Test Company`, choose Country `Slovenia`; end `{ path: '/offers/new', status: 200, heading: 'new offer' }`, language null):

- `a saved recipe replays on a fresh page`: `{ ok: true }`; the Company name field holds `Test Company`.
- `a changed heading breaks the recipe`: end heading `old heading` → `{ ok: false, reason: 'The heading was "new offer", not "old heading".', loginPage: false }`.
- `a missing element breaks it with its name`: a click on `{ role: 'button', name: 'Archive all' }` → reason `Couldn't find "Archive all".` (each step waits at most 10 s).
- `replay keeps the same guardrails`: a recipe that clicks "Create offer" with `allowFormSubmit: false` → `ok: false` with the submit sentence, and `site.writes` stays empty.
- `a replay that lands on the login page says so`: a logged-out context and a recipe opening `/app` → `loginPage: true`.
- `heading is skipped in another language`: end heading `nova ponuda`, `recipe.language: 'hr'`, replay `language: 'en'` → `{ ok: true }`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/capture-tools/recipe.test.ts src/main/capture-tools/replay.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- A path segment becomes `*` when it is all digits, a UUID, or at least 6 characters of letters and digits that contain a digit. Query and fragment text after the hash route's path are dropped.
- `replayRecipe` runs each step through `toLocator` (`open` resolves the path against the test address's origin), asks `actionRefusal` before `click`, `fill` and `press Enter`, waits for `load` and up to 5 s of `networkidle` after each step, then compares `endCheckOf(page, guard.status())` and `isLoginPage` with `matchesEnd`, comparing the heading only when `recipe.language === options.language`. Any refusal or `guard.takeRefusal()` ends the replay as broken with that sentence.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/capture-tools/recipe.test.ts src/main/capture-tools/replay.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/capture-tools/recipe.ts src/main/capture-tools/replay.ts src/main/capture-tools/recipe.test.ts src/main/capture-tools/replay.test.ts src/shared/recipe-text.ts src/shared/types.ts
git commit -m "feat: recipes that replay without Claude and check they reached the right screen"
```

---

## Part 2: Stores and the tool server

### Task 6: The recipe book and the capture record

**Files:**

- Create: `src/main/recipes.ts`, `src/main/captures.ts`
- Test: `src/main/recipes.test.ts`, `src/main/captures.test.ts`

**Interfaces:**

- Consumes: `writeAtomic`, `createQueue`, `damagedPath` (`storage.ts`), `uuidPattern`, `screenStoreKey`, `isRecipe`.
- Produces in `types.ts`:

```ts
export interface CaptureInfo {
	file: string;
	takenAt: string;
	commit: string | null;
	sha256: string;
	width: number;
	height: number;
	masked: MaskReport;
}
export interface CaptureEntry extends CaptureInfo {
	previous: CaptureInfo | null;
} // keep-up-to-date adds compare and the diff path here
export const screenOutcomes = ['taken', 'couldnt', 'recipe-fixed', 'recipe-broke'] as const;
export type ScreenOutcome = (typeof screenOutcomes)[number];
export interface TriedStep {
	tool: string;
	detail: string;
	refused: string | null;
}
export interface ScreenAttempt {
	at: string;
	outcome: ScreenOutcome;
	reason: string | null;
	tried: TriedStep[];
	blockedWrites: boolean;
}
export interface ScreenCaptures {
	captures: Record<string, CaptureEntry>;
	last: ScreenAttempt | null;
} // captures keyed by variant name
export interface CaptureRecord {
	version: 1;
	screens: Record<string, ScreenCaptures>;
	lastRun: RunSummary | null;
}
export interface RunSummary {
	finishedAt: string;
	taken: number;
	couldnt: number;
	recipeBroke: number;
	images: number;
	blocked: BlockedWrite[];
	unmatched: { selector: string; screens: number }[];
	invalid: string[];
	loginExpired: boolean;
	cancelled: boolean;
}
export const imageKinds = ['current', 'previous'] as const; // keep-up-to-date adds 'diff'
export type ImageKind = (typeof imageKinds)[number];
```

- Produces in `recipes.ts`: `createRecipeStore({ dataDir })` → `RecipeStore` with `get(projectId): Promise<RecipeBook>`, `save(projectId, ref: ScreenRef, variant: string | null, recipe: Recipe): Promise<RecipeBook>` (null is the screen's own recipe; saving clears `broken`), `markBroken(projectId, ref, variant: string | null, reason: string): Promise<RecipeBook>`, `clear(projectId, ref): Promise<RecipeBook>` (the recipe and every variant's), `remove(projectId): Promise<void>`. File: `<dataDir>/recipes/<project id>.json`.
- Produces in `captures.ts`: `safeSegment(id: string): string`, `captureFile(folder: string, flowId: string, place: number, screenId: string, variant: string): string`, `pngSize(png: Buffer): { width: number; height: number }` (throws `Not a PNG.`), and `createCaptureStore({ dataDir })` → `CaptureStore` with `get(projectId): Promise<CaptureRecord>`, `saveImage(projectId, ref, variant: string, png: Buffer, meta: { file: string; takenAt: string; commit: string | null; masked: MaskReport }): Promise<CaptureEntry>`, `recordAttempt(projectId, ref, attempt: ScreenAttempt): Promise<void>` (keeps the last 60 `tried`), `setLastRun(projectId, summary: RunSummary): Promise<void>`, `image(projectId, ref, variant: string, which: ImageKind): Promise<Buffer | null>`, `remove(projectId): Promise<void>`. Record: `<dataDir>/captures/<project id>.json`; previous images: `<dataDir>/captures/<project id>/previous/<safe flow>/<safe screen>/<variant>.png`.

- [ ] **Step 1: Write the failing tests**

`recipes.test.ts`:

- `saves a screen's recipe and a variant's own`: `save(p, ref, null, r1)`, `save(p, ref, '390', r2)` → `book.screens[screenStoreKey(...)]` is `{ recipe: r1, byVariant: { '390': r2 } }`; a fresh store reads the same.
- `markBroken keeps the steps and saving again clears it`.
- `clear removes the recipe and every variant's, other screens stay`.
- `a damaged file is kept aside and reads as empty`; `a stored recipe that fails isRecipe is dropped on read`.
- `remove deletes the file`; `a project id that is not a UUID is refused` (`/Not a project id/`).

`captures.test.ts`:

- `safeSegment`: `offer-summary` → same; `../x`, `a/b`, `.`, ``(empty), a 200-character id → a value matching`/^[a-z0-9-]{1,48}-[0-9a-f]{8}$/`(slug plus a short SHA-256 of the id), different for`a/b`and`a-b`.
- `captureFile('/pics/Shop', 'offers', 3, 'summary', '1440-light')` → `/pics/Shop/offers/03-summary/1440-light.png`; with id `../../etc` the result still starts with `/pics/Shop/`.
- `saveImage writes the file and records its hash and size`: a 2×3 PNG kept in the test as a base64 constant → file exists with those bytes; entry `sha256` equals `createHash('sha256')` of the bytes; `width: 2, height: 3`; `previous: null`.
- `a second capture keeps the first as previous`: `entry.previous.sha256` is the first hash; `image(…, 'previous')` returns the first bytes; `image(…, 'current')` the second.
- `a capture at a new path moves the old file out`: second save with another `file` → the old path no longer exists; previous holds its bytes.
- `image never reads a path the record does not own`: edit the record file so `file` is `/etc/hosts` → `image(...)` is null. Only paths under the previous folder, or `.png` paths named by an entry that `saveImage` wrote, are read.
- `recordAttempt keeps the last 60 steps`: 75 steps in → 60 stored, the first being step 16.
- `remove deletes the record and the previous images, not the screenshot folder`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/recipes.test.ts src/main/captures.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Both stores follow `flows.ts`: one `createQueue()` per store, `writeAtomic` with indented JSON, a damaged file moved to `damagedPath`. `saveImage` copies the old current file to the previous path, writes the new one (making folders), and unlinks the old path when it differs.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/recipes.test.ts src/main/captures.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/recipes.ts src/main/captures.ts src/main/recipes.test.ts src/main/captures.test.ts src/shared/types.ts
git commit -m "feat: keep recipes and a record of each capture per project"
```

### Task 7: The tool session: nine tools with their guardrails

**Files:**

- Create: `src/main/capture-tools/run-dir.ts`, `src/main/capture-tools/tools.ts`
- Test: `src/main/capture-tools/tools.test.ts`

**Interfaces:**

- Consumes: Tasks 2–5; `probeAddress` (`probe.ts`), `isLoginPage`, `isLoginPath`, `isSameHost`.
- Produces in `run-dir.ts`:

```ts
export interface RunSettings {
	flow: { id: string; name: string; start: string; usesSession: boolean };
	screens: { id: string; name: string; kind: ScreenKind }[]; // the only ids capture() accepts
	variant: Variant;
	masking: Masking;
	allowFormSubmit: boolean;
	allowedWritePaths: string[];
	stepBudget: number; // 40
}
export interface CapturedScreen {
	screenId: string;
	index: number;
	at: string;
	recipe: Recipe;
	report: MaskReport;
}
export interface RunOutput {
	captured: CapturedScreen[];
	log: (TriedStep & { afterCapture: string | null })[];
	blocked: BlockedWrite[];
	expired: boolean;
}
export function writeRunSettings(runDir: string, settings: RunSettings): Promise<void>;
export function readRunSettings(runDir: string): Promise<RunSettings>;
export function readRunOutput(runDir: string): Promise<RunOutput>; // PNGs stay at capturedPng(runDir, index)
export function capturedPng(runDir: string, index: number): string;
```

Run folder layout: `settings.json`, `captures/<index>.png` and `<index>.json` (index = the screen's place in `settings.screens`, so ids never become file names), `log.jsonl`, `blocked.json`, `expired` (present after a real expiry).

- Produces in `tools.ts`:

```ts
export const toolNames = ['open', 'look', 'click', 'fill', 'choose', 'press', 'wait', 'back', 'capture'] as const;
export type ToolName = (typeof toolNames)[number];
export interface ToolDefinition {
	name: ToolName;
	description: string;
	inputSchema: object;
}
export const toolDefinitions: ToolDefinition[];
export interface ToolResult {
	text: string;
	isError: boolean;
}
export interface ToolSession {
	call(name: string, args: Record<string, unknown>): Promise<ToolResult>;
	close(): Promise<void>;
}
export function createToolSession(options: {
	browser: Browser;
	base: string;
	runDir: string;
	sessionPath: string | null;
	settings: RunSettings;
	checkSession?: () => Promise<boolean>; // default: probeAddress over its own connection, true when not a login page
}): ToolSession;
```

Messages the tests pin:

| Case                                                 | Result text                                                                                                                  |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `open` with anything but a single-slash path         | `Use a path on the test address, starting with /.`                                                                           |
| `click`/`fill`/`choose` with an unknown or stale ref | `No element e99 on this page. Call look() again.`                                                                            |
| `press` with another key                             | `Press only Enter, Escape, Tab or an arrow key.`                                                                             |
| `wait` with `ms` over 5000                           | waits 5000 ms                                                                                                                |
| `capture` of an id not in `settings.screens`         | `"x" is not one of the screens to take.`                                                                                     |
| `capture` on a status ≥ 400                          | `This page answered with an error (503), so it isn't the screen.`                                                            |
| `capture` on a login page                            | `This is a login page, so it isn't the screen.`                                                                              |
| step budget reached                                  | `Took too many steps. Return this screen as couldn't reach with the reason "Took too many steps", then open() the next one.` |
| real expiry, and every call after it                 | `Your login expired. Log in again, then take the rest.`                                                                      |
| a login page after a step, session still good        | `That step ended on a login page.`                                                                                           |

- [ ] **Step 1: Write the failing tests** ({ skip }; `session(settings overrides)` helper makes a temp run folder, writes settings for flow `offers` with screens `new-offer` (page) and `offer-42` (page), default variant, all detectors, no write paths, budget 40, and returns the session; `t.after` closes it)

- `toolDefinitions name the nine tools, each with an object input schema`.
- `open and look`: `open({ path: '/offers' })` → not an error; `look()` text has `link "New offer"` and `Page: /offers (200)`.
- `open refuses anything that isn't a path on the test address` (Review Focus 3): `//localhost:<port>/x`, `http://localhost:<port>/`, `javascript:alert(1)`, `offers` → each the "Use a path…" sentence; the page URL is unchanged.
- `click to another host is refused`: `click` on "Away" → `isError`, text matches `/another host/`; URL still on the test address.
- `no typing into secrets, no clicks on a login page`: logged-out flow; `/login`: `fill` Password → the secret sentence; `click` "Log in" → the login sentence; `press Enter` → the login sentence.
- `submits are refused and writes blocked while forms are off`: `/offers/new`: `click` "Create offer" and `press Enter` in Company name → the submit sentence; on `/offers` `click` "Save draft" → not an error (the click itself is fine), `blocked.json` after `close()` has `POST /api/offers`; `allowedWritePaths: ['/api/search']` lets "Search" reach `site.writes`.
- `dialogs come back to Claude`: `click` "Alert" → text includes `A dialog said: "Saved". It was dismissed.`
- `capture writes a PNG and a recipe from the flow's start`: `open /offers`, `look`, `click` "New offer", `fill` Company name `Test Company`, a refused `click` "Create offer", `capture({ screenId: 'new-offer' })` → `readRunOutput` gives one captured screen whose `recipe.steps` are exactly `[{ do: 'open', value: '/offers' }, { do: 'click', target: { testId: 'new-offer' } }, { do: 'fill', target: { role: 'textbox', name: 'Company name' }, value: 'Test Company' }]`, `recipe.end` is `{ path: '/offers/new', status: 200, heading: 'new offer' }`, `language` null; the PNG has the PNG signature; the log holds the refusal.
- `a second capture's recipe starts at the flow's start too`: then `back`, `click` "Offer 42", `capture offer-42` → its steps begin with the same three and contain `{ do: 'open', value: '/offers' }` for the `back`.
- `capture refuses unknown screens, error pages and login pages`: the three sentences above (`/down`, `/login`).
- `the step budget`: budget 3 → the 4th action is the budget sentence; after it, `open('/offers')` works and counts as 1 of a fresh 3; `look` never counts.
- `a real expiry stops the flow`: session flow (`usesSession: true`, a session file written from `loggedInState()`), `checkSession` stub returns false; `open /app`, `click` "Log out now" → the expiry sentence; `readRunOutput(...).expired` true; a following `look()` → the expiry sentence.
- `a login page with a good session is only a failed step`: `checkSession` returns true → `That step ended on a login page.`; `expired` false.
- `opening a page that has a password field is not an expiry`: session flow; `open('/account/password')` → not an error, and `checkSession` is never called.
- `look covers personal data`: on `/people`, no `example.com` and no `test-secret-1` in the text.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/capture-tools/tools.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- The session opens its context lazily on the first call with `openFlowContext` (session file when `usesSession`, else none) and keeps one page. The last outline is kept so refs resolve; a ref is looked up with `locate`, and its `target` is what gets recorded.
- After every action: wait for `load` and up to 5 s of `networkidle`, collect `guard.takeRefusal()` and `guard.takeDialogs()` into the result, then run the expiry rule (decision 6): only when `usesSession`, the previous page was not a login page, the new one is, and the action was not an `open` that landed on its own path.
- Successful actions are appended to the flow's step list; `capture` copies the list into the recipe, writes `captures/<index>.png` with `maskedScreenshot` and `captures/<index>.json`, and resets the budget count. Every call, refused or not, appends one line to `log.jsonl` (`detail` is the tool's arguments as short text; `fill` values are included, never a secret field's, since those are refused). `close()` writes `blocked.json` and closes the context.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/capture-tools/tools.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/capture-tools/run-dir.ts src/main/capture-tools/tools.ts src/main/capture-tools/tools.test.ts
git commit -m "feat: the browser tools Claude uses, with every guardrail enforced inside them"
```

### Task 8: Serve the tools over MCP, and a fake Claude for tests

**Files:**

- Create: `src/main/capture-tools/mcp.ts`, `src/main/capture-tools/server.ts`, `src/main/testing/fake-claude.ts`
- Test: `src/main/capture-tools/mcp.test.ts`

**Interfaces:**

- Consumes: `toolDefinitions`, `createToolSession`, `readRunSettings`, `connectBrowser`.
- Produces in `mcp.ts`: `serveMcp(input: Readable, output: Writable, tools: { list: ToolDefinition[]; call(name: string, args: Record<string, unknown>): Promise<ToolResult> }): Promise<void>` (resolves when input ends).
- Produces in `server.ts`: the env names `toolServerEnv = { endpoint: 'FLOW_CAPTURE_ENDPOINT', runDir: 'FLOW_CAPTURE_RUN_DIR', base: 'FLOW_CAPTURE_BASE', session: 'FLOW_CAPTURE_SESSION' } as const`, and `startToolServer(env: NodeJS.ProcessEnv): Promise<ToolSession>` (reads the four, the run settings, connects, and returns a session whose `close()` also disconnects). When run as the entry point (`import.meta.main`), it serves `process.stdin`/`process.stdout` and closes the session when stdin ends. Nothing is ever written to stdout but protocol lines; errors go to stderr as one line, never with env values.
- Produces in `fake-claude.ts`:

```ts
export interface FakeAnswer {
	screens: { id: string; outcome: 'reached' | 'couldnt'; reason?: string }[];
}
export type FakeScript = (
	tools: { call(name: string, args?: Record<string, unknown>): Promise<ToolResult> },
	prompt: string
) => Promise<FakeAnswer>;
export function fakeClaude(script: FakeScript): RunClaude & { calls: { args: string[]; cwd: string }[] };
```

It reads `--mcp-config` from the arguments, calls `startToolServer` with `mcpServers.capture.env` in process, runs the script with `args[1]` as the prompt, closes the session, and returns `{ ok: true, code: 0, stderr: '', stdout: JSON.stringify({ structured_output: answer }) }`. An aborted `signal` (or one that aborts during the script) returns `{ ok: false, code: null, … }`, as `run()` does. (`RunClaude` comes from Task 9; until then type it locally and switch the import in Task 9.)

- [ ] **Step 1: Write the failing tests**

`mcp.test.ts` with two `PassThrough` streams and a fake tool list:

- `initialize answers with the client's protocol version, server info and tools capability`: request `{ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }` → `result.protocolVersion === '2025-06-18'`, `result.serverInfo.name === 'flow-capture'`, `result.capabilities.tools` is an object.
- `notifications get no answer`: `notifications/initialized` then `ping` (id 2) → the only line out is `{ jsonrpc: '2.0', id: 2, result: {} }`.
- `tools/list and tools/call`: `tools/list` → nine tools with `name`, `description`, `inputSchema`; `tools/call` `{ name: 'look', arguments: {} }` → `{ content: [{ type: 'text', text: … }], isError: false }`; a handler result with `isError: true` is passed through; an unknown tool → `isError: true`, text `Unknown tool: x.`; a handler that throws → `isError: true` with its first line.
- `bad input`: an unknown method → error `-32601`; a line that is not JSON → error `-32700` with `id: null`, and the next valid request is still answered.
- `the server runs under plain node and takes a screenshot` ({ skip }): spawn `node src/main/capture-tools/server.ts` with the four env values (a browser server from `launchBrowserServer`, a temp run folder with settings, the site's address), send `initialize`, `tools/call open /offers/new`, `tools/call capture new-offer`; stdout carries only JSON lines; `readRunOutput` has one capture.
- `fakeClaude drives the server from the MCP config` ({ skip }): build a config the same shape Task 9's `mcpConfig` makes, script opens `/offers/new` and captures; `calls[0].cwd` is passed through; the answer is in `structured_output`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/capture-tools/mcp.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`serveMcp` reads lines with `node:readline`, answers each request in order of arrival (one at a time: tools share one page), and writes `JSON.stringify(message) + '\n'`. `initialize` echoes the client's `protocolVersion`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/capture-tools/mcp.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/capture-tools/mcp.ts src/main/capture-tools/server.ts src/main/capture-tools/mcp.test.ts src/main/testing/fake-claude.ts
git commit -m "feat: serve the browser tools to Claude over MCP on stdio"
```

---

## Part 3: Running it

### Task 9: A shared read-only `claude -p` builder, and the capture run's prompt

**Files:**

- Create: `src/main/claude.ts`, `src/main/capture-claude.ts`
- Modify: `src/main/scan.ts`, `src/main/testing/fake-claude.ts`
- Test: `src/main/claude.test.ts`, `src/main/capture-claude.test.ts`, `src/main/scan.test.ts`

**Interfaces:**

- Produces in `claude.ts`:

```ts
export type RunClaude = (
	args: string[],
	options: { cwd: string; signal: AbortSignal; timeoutMs?: number }
) => Promise<RunResult>;
export const runClaude: RunClaude; // run('claude', args, { ...options, timeoutMs: options.timeoutMs ?? 15 * 60_000 })
export const deniedFiles: string[]; // moved from scan.ts
export function denyRules(folders: string[]): string[]; // Read/Grep/Glob for deniedFiles, and `Read(//<abs>/**)` etc. per folder
export function readOnlyArgs(options: { prompt: string; schema: object; denyFolders: string[] }): string[];
export function claudeFailure(result: RunResult, what: string): string; // "Claude couldn't <what>: <last stderr line, 300 chars>"
```

`readOnlyArgs` returns exactly today's scan arguments (`-p`, prompt, `--output-format json`, `--json-schema`, `--tools Read,Grep,Glob`, `--permission-mode dontAsk`, `--settings {permissions:{deny}}`, `--setting-sources user`, `--strict-mcp-config`, `--no-session-persistence`), with the folder rules added to `deny`.

- Produces in `capture-claude.ts`:

```ts
export const toolServerPath: string; // fileURLToPath(new URL('./capture-tools/server.ts', import.meta.url))
export const captureToolNames: string[]; // toolNames.map((name) => `mcp__capture__${name}`)
export function mcpConfig(env: Record<string, string>): string; // {"mcpServers":{"capture":{"type":"stdio","command":"node","args":[toolServerPath],"env":…}}}
export interface CapturePromptInput {
	base: string;
	flow: Flow;
	screens: Screen[];
	hints: Record<string, RecipeStep[]>;
	variant: Variant;
	allowFormSubmit: boolean;
	stepBudget: number;
}
export function capturePrompt(input: CapturePromptInput): string;
export function captureArgs(options: { prompt: string; mcpConfig: string; dataDir: string }): string[];
export function parseCaptureResult(
	stdout: string
):
	| { ok: true; screens: { id: string; outcome: 'reached' | 'couldnt'; reason: string }[] }
	| { ok: false; message: string };
```

- Modifies `scan.ts`: `scanArgs(list, stacks, denyFolders: string[] = [])` builds on `readOnlyArgs`; `createScanManager({ …, dataDir? })` passes `[dataDir]` when set; its `runClaude` option is typed `RunClaude`.

- [ ] **Step 1: Write the failing tests**

- `claude.test.ts`: `denyRules(['/tmp/data'])` contains `Read(//tmp/data/**)`, `Grep(//tmp/data/**)`, `Glob(//tmp/data/**)` and every `deniedFiles` rule for all three tools; `claudeFailure({ ok: false, stdout: '', stderr: 'a\nlast line', code: 1 }, 'reach the screens')` → `Claude couldn't reach the screens: last line`.
- `scan.test.ts`: the existing `scanArgs` test passes unchanged; new `the scan also denies the app's data folder` → `scanArgs(emptyList, [], ['/tmp/data'])` deny has `Read(//tmp/data/**)`.
- `capture-claude.test.ts`:
  - `captureArgs keeps Claude read-only and gives it only the tool server`: `--tools` `Read,Grep,Glob`; `--permission-mode` `dontAsk`; `--setting-sources` `user`; `--strict-mcp-config` and `--no-session-persistence` present; `--allowedTools` is exactly `captureToolNames.join(',')`; `--mcp-config` parses to one server `capture` with `command: 'node'` and `args: [toolServerPath]`; deny includes `Read(//<dataDir>/**)` and `Read(**/.env)`.
  - `the prompt gives the flow and screens and never a secret`: input with base `https://shop.example.com`, flow `{ id: 'offers', name: 'Create an offer', start: '/offers/new', access: 'logged-in' }`, screens `new-offer` (page) and `offer-error` (state), a hint for `new-offer` (two steps), `allowFormSubmit: false` → the prompt contains the base, `Create an offer`, `/offers/new`, `logged-in`, both ids and kinds, `Click test id "new-offer"` (via `describeStep`), `capture`, `Took too many steps`, `never type a password`, and says submits are off; for `allowFormSubmit: true` it says submits may create or change data. The mcp env values (`FLOW_CAPTURE_SESSION=/x/sessions/abc.json`, an endpoint `ws://127.0.0.1:1/abc`, the run folder) appear in no prompt.
  - `parseCaptureResult`: a good answer; `is_error: true` → `Claude stopped: <result>`; no `screens` → `Claude's answer had no list of screens.`; an unknown outcome → that screen dropped; a 500-character reason cut to 200; missing reason on `couldnt` → `No reason given.`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/claude.test.ts src/main/capture-claude.test.ts src/main/scan.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- The schema: `{ screens: [{ id: string, outcome: enum ['reached', 'couldnt'], reason: string }] }`, `id` and `outcome` required.
- The prompt says, in plain words: read the code with Read, Grep and Glob to plan; act only with the capture tools; reach each listed screen from the flow's start and call `capture(id)` once per screen; a `state` screen is a state of a page (an open modal, a validation error, an empty list) and may need test data typed in; use made-up test data; never type a password or code and never try to log in; stay on the test address; with submits off, reach states without submitting; at most `stepBudget` actions per screen, then return it as couldn't reach with "Took too many steps"; a refusal is final for that way, try another; return every listed screen as `reached` or `couldnt` with one line.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/claude.test.ts src/main/capture-claude.test.ts src/main/scan.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/claude.ts src/main/claude.test.ts src/main/capture-claude.ts src/main/capture-claude.test.ts src/main/scan.ts src/main/scan.test.ts src/main/testing/fake-claude.ts
git commit -m "feat: one read-only claude -p builder for the scan and the capture run"
```

### Task 10: One flow: replay first, Claude for the rest, then the other variants

**Files:**

- Create: `src/main/capture-flow.ts`
- Test: `src/main/capture-flow.test.ts`

**Interfaces:**

- Consumes: Tasks 5–9.
- Produces:

```ts
export interface FlowJob {
	project: Project;
	flow: Flow;
	screens: { screen: Screen; place: number }[]; // wanted, in flow order; place = 1-based among live screens
	variants: Variant[]; // first is the default
	usesSession: boolean;
	signal: AbortSignal;
}
export interface FlowDeps {
	browser: Browser;
	endpoint: string;
	dataDir: string;
	sessionPath: string | null;
	commit: string | null;
	recipes: RecipeStore;
	captures: CaptureStore;
	runClaude: RunClaude;
	checkSession: () => Promise<boolean>; // the run's own `login.check` wrapper; true when logged in
	onScreen: (name: string) => void; // for the progress line
	flowTimeoutMs: number; // 10 * 60_000
	now: () => string;
}
export interface FlowOutcome {
	taken: number;
	couldnt: number;
	recipeBroke: number;
	images: number;
	blocked: BlockedWrite[];
	selectorHits: Record<string, number[]>;
	invalid: string[]; // per selector, one count per image
	expired: boolean;
}
export const expiredReason = 'Your login expired. Log in again, then take the rest.';
export function takeFlow(job: FlowJob, deps: FlowDeps): Promise<FlowOutcome>;
```

- [ ] **Step 1: Write the failing tests** ({ skip }; a temp `dataDir` and screenshot folder; a project made with the real store pointed at the test site; flow `offers` (`start: '/offers'`, logged-out) with screens `new-offer` and `offer-42`; `offerRecipe` and `offer42Recipe` from Task 5's fixtures)

- `screens with working recipes never call Claude`: both recipes saved → `runClaude` not called; `<folder>/offers/01-new-offer/default.png` and `02-offer-42/default.png` exist; both attempts `outcome: 'taken'`; outcome `{ taken: 2, couldnt: 0, images: 2 }`.
- `screens without a recipe go to Claude, and what it reached becomes a recipe`: no recipes; `fakeClaude` script opens `/offers`, clicks "New offer", captures `new-offer`, answers `new-offer: reached`, `offer-42: couldnt, "No link found."` → the PNG is saved, `recipes.get` has a recipe for `new-offer` with three steps, attempts `taken` and `couldnt` (reason `No link found.`), `tried` of `offer-42` holds the steps after the capture.
- `a broken recipe is marked, sent as a hint, and fixed`: `new-offer`'s recipe has end heading `old heading` → `markBroken` happened; the prompt the fake got contains `Click test id "new-offer"`; after the fix the attempt is `recipe-fixed`. When the script answers `couldnt` instead → `recipe-broke` with Claude's reason, and the stored recipe keeps `broken`.
- `Claude saying reached without a capture counts as couldn't`: reason `Claude said it reached the screen but took no screenshot.`
- `other variants replay the new recipe; one that fails gets Claude for that variant only`: project variants `{ widths: [1440, 390], themes: ['light'], languages: [] }`; screen `prefs-settings` on a flow starting `/prefs`, recipe clicks "Settings" (hidden at 390). Default by replay, `390` replay fails → `fakeClaude` called once more, with `FLOW_CAPTURE_*` settings whose `variant.name` is `'390'` and only that screen; its script clicks "Menu", then "Settings", captures → `recipes.get(...).byVariant['390']` saved; files `1440.png` and `390.png` both exist.
- `the flow time limit`: `flowTimeoutMs: 50`, script waits on the signal → every screen not taken is `couldnt` with `Took too many steps`.
- `an expired login ends the flow`: session flow, `checkSession` returns false, script opens `/app` and clicks "Log out now" → `outcome.expired`; screens not taken get `expiredReason`.
- `writes and selector hits are added up`: masking selectors `['.client-name', '.missing']` on a `/people` screen → `selectorHits['.missing']` is `[0]`, `selectorHits['.client-name']` `[1]`; a click on "Save draft" in the script → `blocked` has `POST /api/offers`.
- `run folders are removed afterwards`: `<dataDir>/runs` is empty after the flow, also when the fake throws.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/capture-flow.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

The order inside a flow:

1. Default variant, replay: per wanted screen with a usable recipe (`recipe`, not `broken`), a fresh `openFlowContext`, `replayRecipe`, then `maskedScreenshot` and `captures.saveImage`. A failure whose `loginPage` is true in a session flow calls `checkSession`; false ends the flow as expired. Other failures `markBroken`.
2. Default variant, Claude: when screens remain, a run folder `<dataDir>/runs/<uuid>`, `writeRunSettings`, `runClaude(captureArgs(…), { cwd: project.appRepo, signal, timeoutMs: flowTimeoutMs })`, then `readRunOutput` (also after a failed or cancelled run: screenshots already taken are kept), `saveImage` and `recipes.save` for each captured screen, and attempts from Claude's answer (`parseCaptureResult`; when unreadable, every screen not captured gets `claudeFailure(result, 'reach the screens')`).
3. Other variants: per variant, per screen taken in step 1 or 2, replay `byVariant[name] ?? recipe` in that variant's context; screens that fail go to one Claude run for that variant, whose recipes are saved under the variant's name. A variant failure never changes the screen's attempt from `taken`.
4. `onScreen(name)` before each replay and, during a Claude run, every 2 s with the first wanted screen not yet in the run folder.
5. Each attempt's `blockedWrites` is true when its replay guard or its Claude run folder counted a blocked write; `tried` is the log lines whose `afterCapture` is the previous captured screen (or null), for a screen not taken the lines after the last capture.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/capture-flow.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/capture-flow.ts src/main/capture-flow.test.ts
git commit -m "feat: take one flow by replaying recipes first and calling Claude only for the rest"
```

### Task 11: The run manager

**Files:**

- Create: `src/main/capture.ts`
- Test: `src/main/capture.test.ts`

**Interfaces:**

- Consumes: `takeFlow` (Task 10), `chosenVariants`, `isSubset`, `variantList`, the stores.
- Produces in `types.ts`: `type CaptureScope = { kind: 'project' } | { kind: 'flows'; flowIds: string[] } | { kind: 'screens'; screens: ScreenRef[] }` and `interface CaptureEvent { projectId: string; state: 'starting' | 'running' | 'done' | 'failed' | 'cancelled'; message?: string; summary?: RunSummary }`.
- Produces in `capture.ts`:

```ts
export function createCaptureManager(options: {
	projects: ProjectStore;
	flows: FlowStore;
	recipes: RecipeStore;
	captures: CaptureStore;
	emit: (event: CaptureEvent) => void;
	dataDir: string;
	busy: () => string | null; // a refusal while a scan or a login window runs
	checkSession: (projectId: string) => Promise<SessionStatus>;
	runClaude?: RunClaude;
	launchServer?: () => Promise<BrowserServer>;
	browserInstalled?: () => Promise<boolean>;
	take?: typeof takeFlow;
	commitOf?: (appRepo: string) => Promise<string | null>; // git rev-parse HEAD through run()
	flowTimeoutMs?: number;
	now?: () => string;
}): {
	start(projectId: string, scope: CaptureScope, variants: Variants): Promise<void>;
	cancel(): void;
	runningProjectId(): string | null;
};
export function doneMessage(summary: RunSummary): string;
```

Messages:

| Case                                      | Event                                                                                               |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
| another run going                         | `failed`, `Screenshots are already being taken. Wait for them or cancel.`                           |
| project gone                              | `failed`, `This project no longer exists.`                                                          |
| no app repo                               | `failed`, `Add the app repo to the project first (Edit).`                                           |
| `busy()` returns a message                | `failed` with it (main gives `Wait for the scan to finish.` or `Finish or cancel the login first.`) |
| variants not a subset, or empty           | `failed`, `Pick variants from the project's settings.`                                              |
| nothing left in scope                     | `failed`, `Nothing to take.`                                                                        |
| no Chromium                               | `failed`, `Install the browser for logging in first (see Setup).`                                   |
| a logged-in flow and the session not good | `failed`, `Log in first: use the Log in card, then take the screenshots.`                           |
| start                                     | `starting`, `Starting the browser…`                                                                 |
| progress                                  | `running`, `Flow 2 of 5 · Reaching 'Offer summary'…`                                                |
| end                                       | `done` with `summary` and `doneMessage(summary)`; `cancelled` with the summary so far               |

`doneMessage`: `14 screens taken, 2 couldn't be reached.`; `1 screen taken.`; `No screens taken, 3 couldn't be reached.`; with `loginExpired` it adds ` Your login expired. Log in again, then take the rest.`

- [ ] **Step 1: Write the failing tests** (unit tests use a fake `take` that records its jobs and returns given outcomes, a fake `launchServer` whose `close` is counted, `browserInstalled: async () => true`; projects and flows use the real stores in a temp folder)

- each refusal row of the table, with `take` never called and no browser launched; `a second start while one runs is refused` (claimed before the first `await`: two `start` calls in the same tick give one run).
- `scope picks active flows and live screens only` (Review Focus 5): flows `a` (active, screens `x`, `y` deleted), `b` (ignored), `c` (active); scope `{ kind: 'screens', screens: [a/x, a/y, b/z, a/x, q/r] }` → one job, flow `a`, screens `[x]` with `place: 1`; scope `{ kind: 'flows', flowIds: ['b'] }` → `Nothing to take.`; `{ kind: 'project' }` → jobs for `a` and `c` in list order.
- `session use follows access`: a logged-in flow with status `logged-in` → `usesSession: true`; an unknown-access flow with status `none` → runs with `usesSession: false`; a logged-out flow never calls `checkSession`.
- `progress, summary and the last run`: two flows, outcomes `{ taken: 2 }` and `{ taken: 1, couldnt: 1 }` → events `starting`, `running` (`Flow 1 of 2 · …`, `Flow 2 of 2 · …`), `done` with `3 screens taken, 1 couldn't be reached.`; `captures.get(...).lastRun` equals the summary; blocked writes from both flows merged by method and path; `unmatched` lists `.missing` with `screens: 2` when both flows had a zero for it; `invalid` lists `.a[` once.
- `an expired login stops the flows that need it, not the others`: flows `a` (logged-in, returns `expired`), `b` (logged-in), `c` (logged-out) → `take` runs `a` and `c`; every wanted screen of `b` gets an attempt `couldnt` with `expiredReason`; `summary.loginExpired`.
- `cancel stops the run, closes the browser and keeps what was taken`: `take` waits on its signal; `cancel()` → its `job.signal.aborted`; event `cancelled`; the server's `close` called once; the later flow never runs; `runningProjectId()` null afterwards.
- `the browser always closes`: `take` throws → event `failed` with its message, `close` called.
- `the commit is read once per run`: `commitOf` called once with the app repo; its value reaches `take` through `deps.commit`.
- `a run end to end` ({ skip }, real `takeFlow`, `fakeClaude`, test site): a project with two logged-out flows (`/offers` with `new-offer`; `/offers/42` with `offer-42`), no recipes; the script captures whatever screen its prompt lists → both PNGs exist under the screenshot folder; a second run calls the fake zero times (recipes replay).

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/capture.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Follow `createScanManager`: `running` is claimed before the first `await`; one `AbortController`; `finally` closes the browser server (also when cancelled), clears `running`. Main's connection to the server is made with `connectBrowser` and closed with it. Flows run one at a time in list order.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/capture.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/capture.ts src/main/capture.test.ts src/shared/types.ts
git commit -m "feat: run screenshots for a project, flows or screens, one run at a time"
```

### Task 12: Bridge, checks and wiring

**Files:**

- Modify: `src/shared/bridge.ts`, `src/preload/preload.ts`, `src/main/ipc-input.ts`, `src/main/main.ts`, `src/renderer/test/fakeBridge.ts`
- Test: `src/main/ipc-input.test.ts`

**Interfaces:**

- Consumes: everything above.
- Produces in `FlowBridge` (channel in brackets):

```ts
startCapture: (projectId: string, scope: CaptureScope, variants: Variants) => Promise<void>; // 'capture:start'
cancelCapture: () => Promise<void>; // 'capture:cancel'
onCaptureState: (callback: (event: CaptureEvent) => void) => () => void; // 'capture:state'
getCaptures: (projectId: string) => Promise<CaptureRecord>; // 'captures:get'
getCaptureImage: (projectId: string, flowId: string, screenId: string, variant: string, which: ImageKind) => Promise<Uint8Array | null>; // 'captures:image'
getRecipes: (projectId: string) => Promise<RecipeBook>; // 'recipes:get'
clearRecipe: (projectId: string, flowId: string, screenId: string) => Promise<RecipeBook>; // 'recipes:clear'
setAllowFormSubmit: (projectId: string, allowed: boolean) => Promise<Project>; // 'projects:allow-form-submit'
```

- Produces in `ipc-input.ts`: `itemId(value: unknown): string` (a string of 1–120 characters; `Not an id.`), `captureScope(value: unknown): CaptureScope` (a known `kind`, only its own keys, at most 500 flow ids or 5,000 screens; `Not a scope.`), `variantsChoice(value: unknown): Variants` (the shape check of Task 1; `Not a choice of variants.`), `variantName(value: unknown): string` (`/^[a-z0-9-]{1,40}$/`; `Not a variant.`), `imageKind(value: unknown): ImageKind`, `flag(value: unknown): boolean`.

- [ ] **Step 1: Write the failing tests** (`ipc-input.test.ts`)

- `captureScope` accepts the three kinds and refuses `{ kind: 'all' }`, `{ kind: 'flows' }` (no list), `{ kind: 'flows', flowIds: [1] }`, `{ kind: 'screens', screens: [{ flowId: 'a' }] }`, an extra key, 501 flow ids.
- `variantsChoice`, `variantName` (`1440-light-en` ok; `../x`, `''`, `A` refused), `imageKind` (`current`, `previous` ok; `diff` refused until keep-up-to-date adds it), `itemId` (121 characters refused), `flag` (`'true'` refused).

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/ipc-input.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `main.ts`: create `createRecipeStore` and `createCaptureStore` on `userData`; `createScanManager` gets `dataDir`; `createCaptureManager` gets `busy: () => scan.runningProjectId() ? 'Wait for the scan to finish.' : login.activeProjectId() ? 'Finish or cancel the login first.' : null` and `checkSession: (id) => login.check(id)`. `startCapture` is not awaited (events report progress), like `startScan`. `deleteProject` also cancels a capture of that project and removes its recipes and capture record. `getCaptureImage` returns the buffer as `Uint8Array` or null.
- `fakeBridge`: defaults (`getCaptures` → `{ version: 1, screens: {}, lastRun: null }`, `getRecipes` → `{ version: 1, screens: {} }`, `getCaptureImage` → null, `setAllowFormSubmit` → `projectFixture()`), and `emitCapture(event)` like `emitScan`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/bridge.ts src/preload/preload.ts src/main/ipc-input.ts src/main/ipc-input.test.ts src/main/main.ts src/renderer/test/fakeBridge.ts
git commit -m "feat: bridge functions for taking screenshots, with every value checked in main"
```

---

## Part 4: The window

### Task 13: Settings in the form, the run sheet and where a run starts

**Files:**

- Create: `src/renderer/features/projects/CaptureSettingsFields.tsx`, `src/renderer/features/capture/CaptureSheet.tsx`, `src/renderer/features/capture/useCapture.ts`
- Modify: `src/renderer/features/projects/ProjectForm.tsx`, `src/renderer/features/projects/FormFields.tsx`, `src/renderer/features/projects/ProjectHeader.tsx`, `src/renderer/features/projects/ProjectPage.tsx`, `src/renderer/features/flows/FlowsCard.tsx`, `src/renderer/features/flows/FlowItem.tsx`, `src/renderer/features/flows/ScreenRows.tsx`, `src/renderer/features/flows/ScreensPanel.tsx`, `src/renderer/features/flows/FlowEditor.tsx`, `src/renderer/lib/queries.ts`, `src/renderer/lib/events.ts`
- Test: `src/renderer/features/projects/ProjectForm.test.tsx`, `src/renderer/features/capture/CaptureSheet.test.tsx`, `src/renderer/features/flows/FlowsCard.test.tsx`, `src/renderer/features/flows/FlowEditor.test.tsx`, `src/renderer/lib/events.test.tsx`

**Interfaces:**

- Consumes: the bridge functions (Task 12), `variantList`, `chosenVariants`, `variantCount` from `src/shared/variants.ts`.
- Produces: `keys.capture(id)` (the latest `CaptureEvent`, written only by events and the page's own actions, like `keys.scan`) and `keys.captures(id)` (`getCaptures`), `keys.recipes(id)`; `useCapture(project: Project): { event: CaptureEvent | null; running: boolean; record: CaptureRecord | undefined; start(scope: CaptureScope, variants: Variants): Promise<void>; cancel(): void }`. `CaptureSheet({ project, list, scope, onClose })`. `events.ts` sends `capture:state` events to `keys.capture` and invalidates `keys.captures` and `keys.recipes` on `running`, `done`, `failed` and `cancelled`.

- [ ] **Step 1: Write the failing tests**

- `ProjectForm`: the Screenshots section shows checkboxes `1440`, `1024`, `768`, `390` (1440 checked for a new project), a `Themes` segmented control `Light`, `Dark`, `Both`, a `Languages` field (hint `Browser locales such as en, hr or sl, separated by commas. Apps that keep the language in the address need it in the start path.`), the four detector checkboxes `Emails`, `IBANs`, `Phone numbers`, `Card numbers` (checked), `Also cover` (one CSS selector per line), `Allowed write paths` (one path prefix per line, hint `For apps that read data with POST, such as /api/search.`), and `Claude may submit forms` with the text `Submits can create or change data. Turn this on only for a test environment.`. The theme hint reads `Apps with their own theme switch may ignore this.` Saving sends `variants: { widths: [1440, 390], themes: ['light', 'dark'], languages: ['en', 'hr'] }`, `masking`, `allowedWritePaths` and `allowFormSubmit` with the form; an error `variants.languages` shows under Languages.
- `CaptureSheet` (project with widths `[1440, 390]`, themes `['light']`; scope of two flows with 3 and 2 live screens):
  - heading `Take screenshots`; the line `2 flows · 5 screens × 2 variants = 10 screenshots`;
  - unchecking `390` updates it to `× 1 variant = 5 screenshots`; unchecking the last width disables `Start`;
  - the `Claude may submit forms` switch, off, with the text above; turning it on calls `setAllowFormSubmit('alpha', true)`;
  - a logged-in flow in scope and `checkSession` giving `expired` → the notice `Log in first. Use the Log in card on the project page.` and `Start` disabled;
  - `Start` calls `startCapture('alpha', scope, { widths: [1440], themes: ['light'], languages: [] })` and closes; `Cancel` and Escape close without a call.
- `FlowsCard`: each active flow row has `Take screenshots of this flow` (camera icon) that opens the sheet with `{ kind: 'flows', flowIds: [id] }`; hidden rows don't. The header's `Take screenshots` (in `ProjectHeader`, before Refresh, secondary with the camera icon) opens it with `{ kind: 'project' }`; it is disabled without an app repo, without active flows, and while a run is going.
- `FlowEditor`: a saved, live screen row has `Take this screen` (camera icon button) opening the sheet with `{ kind: 'screens', screens: [{ flowId, screenId }] }`; a new unsaved row and a deleted row have none.
- `events`: a pushed `{ projectId: 'alpha', state: 'done', … }` capture event is in `keys.capture('alpha')` and makes `getCaptures` run again.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/renderer/features/projects src/renderer/features/capture src/renderer/features/flows src/renderer/lib/events.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

- The sheet is a `<dialog>` opened with `showModal()`, closed by going away, built like `DuplicatesModal` (same panel classes, `w-[min(560px,calc(100vw-48px))]`). Variant checkboxes list only the project's widths, themes and languages, all checked when it opens; the choice is not saved.
- The form keeps capture settings in their own state next to `values`; `languages` and the two line lists are split, trimmed and emptied of blanks before sending.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run && pnpm typecheck && pnpm lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer
git commit -m "feat: screenshot settings in the project form and a sheet to start a run"
```

### Task 14: Progress, statuses, the summary and the canvas viewer

**Files:**

- Create: `src/renderer/ui/ImageCanvas.tsx`, `src/renderer/features/capture/CaptureStatus.tsx`, `src/renderer/features/capture/CaptureViewer.tsx`, `src/renderer/features/capture/captureStatus.ts`, `src/renderer/features/capture/summaryText.ts`
- Modify: `src/renderer/features/flows/FlowsCard.tsx`, `src/renderer/features/flows/ScreenRows.tsx`, `README.md`
- Test: `src/renderer/ui/ImageCanvas.test.tsx`, `src/renderer/features/capture/captureStatus.test.ts`, `src/renderer/features/capture/summaryText.test.ts`, `src/renderer/features/capture/CaptureViewer.test.tsx`, `src/renderer/features/flows/FlowsCard.test.tsx`, `src/renderer/features/flows/FlowEditor.test.tsx`

**Interfaces:**

- Produces: `ImageCanvas({ bytes, label, areas }: { bytes: Uint8Array; label: string; areas?: (Area & { label?: string })[] })` (reused by keep-up-to-date and design vs build); `captureStatus(record: CaptureRecord | undefined, ref: ScreenRef): { label: string; tone: PillTone; detail: string | null }`; `summaryLines(summary: RunSummary): string[]`; `CaptureViewer({ project, flow, screen, onClose })`; `CaptureStatus({ project })`.

- [ ] **Step 1: Write the failing tests**

- `captureStatus` table (`now` fixed through `timeAgo`):

| Record                                      | Result                                                                       |
| ------------------------------------------- | ---------------------------------------------------------------------------- |
| no entry                                    | `{ label: 'Not tried', tone: 'neutral', detail: null }`                      |
| `last.outcome: 'taken'`, `at` 3 minutes ago | `{ label: 'Taken · 3 min ago', tone: 'ok' }`                                 |
| `couldnt`, reason `No link found.`          | `{ label: "Couldn't reach", tone: 'bad', detail: 'No link found.' }`         |
| `recipe-fixed`                              | `{ label: 'Recipe broke · Claude fixed it', tone: 'warn' }`                  |
| `recipe-broke`, reason                      | `{ label: "Recipe broke · Claude couldn't fix it", tone: 'bad', detail: … }` |

- `summaryLines`: `{ taken: 14, couldnt: 2, … }` → first line `14 screens taken, 2 couldn't be reached.`; blocked `[POST /api/offers ×2, DELETE /api/drafts/12 ×1]` → `Blocked 3 write requests: POST /api/offers ×2, DELETE /api/drafts/12`; unmatched `[{ selector: '.client-name', screens: 3 }]` → `Rule '.client-name' matched nothing on 3 screens`; invalid `['.a[']` → `Rule '.a[' isn't a valid CSS selector`; `loginExpired` → `Your login expired. Log in again, then take the rest.`; `cancelled` → first line starts `Cancelled.`.
- `ImageCanvas` (stub `createImageBitmap` to resolve `{ width: 1440, height: 2100, close }` and `HTMLCanvasElement.prototype.getContext` to a recorder): the canvas gets `width` 1440 and `height` 2100, `drawImage` was called with the bitmap, `role="img"` and `aria-label` equal to `label`; with `areas: [{ x: 10, y: 20, width: 30, height: 40, label: '1' }]` → `strokeRect(10, 20, 30, 40)` and `fillText('1', …)`; a rejecting `createImageBitmap` shows `Couldn't show this picture.` as text. No `<img>` is rendered.
- `CaptureViewer`, taken screen with variants `1440` and `390`: heading is the screen's name; a variant switch; `getCaptureImage('alpha', 'offers', 'new-offer', '1440', 'current')` called, then `'390'` after switching; `Taken 3 min ago` and the commit's first 7 characters; `Show covered areas` toggles the outlines (passes `areas` to `ImageCanvas`); `Recipe` lists `Open /offers`, `Click test id "new-offer"`; `Clear recipe` calls `clearRecipe('alpha', 'offers', 'new-offer')` and shows `Cleared. Claude reaches this screen afresh next time.`. For a couldn't-reach screen: the reason, and `Steps Claude tried` as an ordered list, a refused step followed by `Refused: <sentence>`; no canvas.
- `FlowsCard`: a pushed `running` event with `Flow 2 of 5 · Reaching 'Offer summary'…` shows that text and `Cancel` (calls `cancelCapture`); a `done` event shows each `summaryLines` line; `failed` shows its message in the error colour.
- `FlowEditor`: each saved screen row shows its status pill from `getCaptures`; clicking `Taken · …` or `Couldn't reach` opens the viewer for that screen.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/renderer/ui src/renderer/features/capture src/renderer/features/flows`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `ImageCanvas`: `createImageBitmap(new Blob([bytes], { type: 'image/png' }))` in an effect, draw at natural size inside a scrolling box (`max-h-[70vh] overflow-auto`), CSS width 100%; close the bitmap on cleanup. Areas: `strokeStyle` from the accent token read with `getComputedStyle`, 2 px, and a numbered label when given.
- The viewer is a `<dialog>` in the `DuplicatesModal` style (`w-[min(1040px,calc(100vw-48px))]`), canvas left, details right, one column under 760px.
- `CaptureStatus` sits where `ScanStatus` sits; while a capture runs it wins over the scan line.
- README: a "Screenshots" section: where a run starts; that recipes make later runs free; the variants, masking and write settings and their hints; that writes over WebSockets are not inspected (decision 8); where files go (`<screenshot folder>/<flow>/<NN>-<screen>/<variant>.png`) and that the record lives in `captures/` and `recipes/` next to `projects.json`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test`
Expected: PASS.

- [ ] **Step 5: Look at it in the real window**

`pnpm build`, then with a throwaway `FLOW_USER_DATA` holding a made-up project, a flows file and a capture record with one taken, one couldn't-reach and one recipe-fixed screen: `FLOW_SNAPSHOT=<file>.png FLOW_VIEW=flow FLOW_THEME=dark pnpm start`, again with `light`, and `FLOW_VIEW=form`.
Expected: the status pills, the camera actions and the Screenshots form section show in both themes, with no text clipped or overlapping.

- [ ] **Step 6: Commit**

```bash
git add src/renderer README.md
git commit -m "feat: show run progress, each screen's status and its screenshot on a canvas"
```

---

## Spec conflicts found while planning

- **Language variants and the end check.** A recipe captured in one language fails the heading check, and often its text locators, in another, so every language variant would call Claude. Resolved by decision 10 (the heading is compared only within one language; a language variant gets its own recipe once).
- **Variant names vs stable files.** Naming "without the parts that have only one value" from a run's own choice would rename files between runs. Resolved by decision 9 (names come from the project's variants). Changing the project's variants still renames files, so change detection starts over for those screens; the README says so.
- **Missing bridge functions.** "See a recipe as plain steps" and the sheet's saved "Claude may submit forms" need `getRecipes` and `setAllowFormSubmit` (decision 13).
