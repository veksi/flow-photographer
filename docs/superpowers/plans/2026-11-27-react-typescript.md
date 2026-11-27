# TypeScript and React Rewrite Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert the whole app to TypeScript and rebuild the window as React components styled with Tailwind, with the same behavior, look and security rules.

**Architecture:** The main process, the scripts and the `node:test` tests stay unbundled `.ts` files that Electron and Node run directly by stripping types. Vite builds only the window (React, Tailwind) into `dist/renderer/` and the preload into `dist/preload.cjs`. On start, main rebuilds `dist/` when it was built from another commit. The window reads main-process data through TanStack Query, and a single module writes pushed IPC events into the query cache.

**Tech Stack:** Electron 45.3.1, TypeScript 7.0.2, React 19.3.1, Vite 8.3.8, Tailwind 4.3.5, TanStack Query 5.108.1, Vitest 5.1.1 with Testing Library and jsdom, oxlint 1.94.0, `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-27-react-typescript-design.md`

## Global Constraints

- Dependencies: exact versions at least 7 days old (`minimumReleaseAge: 10080` enforces it), added with `pnpm add -D <pkg>@<version>` (or `pnpm add` for react, react-dom, @tanstack/react-query). None may run an install script. The root `package.json` gets no lifecycle scripts (`prepare`, `postinstall`, ...).
- Versions to use (checked 2026-11-27, all old enough): `typescript@7.0.2`, `vite@8.3.8`, `@vitejs/plugin-react@6.3.0`, `tailwindcss@4.3.5`, `@tailwindcss/vite@4.3.5`, `react@19.3.1`, `react-dom@19.3.1`, `@types/react@19.3.0`, `@types/react-dom@19.3.0`, `@tanstack/react-query@5.108.1`, `vitest@5.1.1`, `jsdom@31.0.1`, `@testing-library/react@16.3.3`, `@testing-library/dom@10.4.2`, `@testing-library/user-event@14.6.13`, `@testing-library/jest-dom@8.0.0`, `oxlint@1.94.0`. Keep `electron@45.3.1`, `playwright-core@1.65.1`, `prettier@3.8.1`, `@types/node@24.10.1`. If pnpm refuses one for age, take the newest older patch it accepts and note it in the ledger.
- Main-process TypeScript is erasable syntax only: no `enum`, `namespace`, constructor parameter properties, or `import x = require()`. Relative imports name the file with its `.ts`/`.tsx` extension. Type-only imports use `import type`.
- Keep the prose of JSDoc comments; drop their type tags (`@param {X}`, `@typedef`, `@type`) once TypeScript carries the type.
- Same behavior, same copy (every user-visible string stays word for word), same look. No new features.
- Security rules don't change: `contextIsolation`, `sandbox`, no `nodeIntegration`; main validates every value from the window; the bridge is only the functions in `FlowBridge`. The window never uses `dangerouslySetInnerHTML` and never builds `href`/`src` from data.
- The built `index.html` carries exactly: `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'`.
- Rules from `CLAUDE.md` about passwords, sessions, headless Claude, the updater and `run()` stay as they are.
- The repo is public: no project data in code, tests or fixtures. Use `example.com`-style values.
- Formatting: Prettier, tabs, single quotes, 120 columns. `pnpm typecheck`, `pnpm test`, `pnpm lint` and `pnpm format:check` pass at the end of every task.
- Commits: local only, on `feature/typescript-react`, no agent attribution of any kind. Never push.

## Review Focus

1. A copy that isn't a git checkout, or a Mac where `git` fails: the build check can't read the commit. Expected: build when `dist/build.json` is missing, otherwise use the existing build. (Task 5 test.)
2. A build that fails on start: expected an error page that shows the escaped last line of the build's output, and the old `dist/` is not loaded. (Task 5 tests.)
3. The built window loaded over `file://`: asset paths must be relative, or the window is blank. (Task 1 test on the HTML check.)
4. An event for another project, or for a project that was just deleted: it updates the cache for that project only and doesn't move the designer to another view. (Task 6 test.)
5. A login event while the designer is typing in the project form or the flow editor: the typed values stay. (Tasks 7 and 8 tests.)

---

## File structure

```
package.json                 scripts, deps; "main": "src/main/main.ts"
tsconfig.json                references only: tsconfig.node.json, tsconfig.web.json
tsconfig.node.json           main, shared, scripts, vite configs (Node types)
tsconfig.web.json            renderer, preload, shared (DOM types, jsx)
vite.config.ts               window build + Vitest config
vite.preload.config.ts       preload build (CJS, one file)
vite/csp.ts                  Vite plugin: strict CSP check on build, looser CSP in dev
vite/csp.test.ts
.oxlintrc.json
scripts/stamp-build.ts       writes dist/build.json after both builds
scripts/dev.ts               starts the Vite dev server and Electron pointed at it
scripts/login-test-site.ts   (was .js)
src/shared/types.ts          types both sides use
src/shared/bridge.ts         FlowBridge interface + channel names
src/preload/preload.ts
src/main/*.ts, *.test.ts     converted from .js
src/main/build-check.ts      build-on-start
src/main/build-check.test.ts
src/renderer/                the React window (Tasks 6 to 8)
src/renderer-old/            the old window, moved here in Task 1, deleted in Task 9
```

---

### Task 1: Tooling

**Files:**

- Move: `src/renderer/*` → `src/renderer-old/*` (`git mv`); modify `src/main/main.js` to load `src/renderer-old/index.html`
- Create: `tsconfig.node.json`, `tsconfig.web.json`, `vite.config.ts`, `vite.preload.config.ts`, `vite/csp.ts`, `vite/csp.test.ts`, `.oxlintrc.json`, `scripts/stamp-build.ts`, `src/renderer/index.html`, `src/renderer/main.tsx` (placeholder that renders "Flow Photographer"), `src/renderer/styles.css` (Tailwind entry: `@import 'tailwindcss';` only for now), `src/renderer/smoke.test.tsx`, `src/preload/preload.ts` (copy of `preload.cjs` in TS, typed loosely for now)
- Modify: `package.json`, `tsconfig.json`, `.gitignore` (already ignores `dist/`), `.prettierignore` (add `dist/`)

**Interfaces:**

- Produces: `pnpm build` → `dist/renderer/index.html` + assets, `dist/preload.cjs`, `dist/build.json` (`{ "commit": string | null }`, written last). `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm format:check`.
- Produces: `vite/csp.ts` exports `strictCsp: string` (the exact policy above), `checkBuiltHtml(html: string): string[]` (problems found; empty when fine), `cspPlugin(): Plugin`.

- [ ] **Step 1: Add the dependencies** with the exact versions from Global Constraints. Run `pnpm install` and confirm no install scripts ran (pnpm prints "Ignored build scripts" for any that tried; none of these should).

- [ ] **Step 2: Write the failing CSP test** in `vite/csp.test.ts` (node:test):

```ts
test('checkBuiltHtml accepts the strict CSP with relative assets', () => {
	const html = `<meta http-equiv="Content-Security-Policy" content="${strictCsp}"><script type="module" src="./assets/index-a1.js"></script><link rel="stylesheet" href="./assets/index-b2.css">`;
	assert.deepEqual(checkBuiltHtml(html), []);
});
test('checkBuiltHtml rejects a missing or loosened CSP', () => {
	assert.equal(checkBuiltHtml('<html></html>').length, 1);
	assert.equal(
		checkBuiltHtml(`<meta http-equiv="Content-Security-Policy" content="${strictCsp}; script-src 'unsafe-inline'">`)
			.length,
		1
	);
});
test('checkBuiltHtml rejects absolute asset paths, which break under file://', () => {
	const html = `<meta http-equiv="Content-Security-Policy" content="${strictCsp}"><script type="module" src="/assets/index.js"></script>`;
	assert.match(checkBuiltHtml(html).join(), /relative/);
});
test('checkBuiltHtml rejects inline scripts', () => {
	const html = `<meta http-equiv="Content-Security-Policy" content="${strictCsp}"><script>alert(1)</script>`;
	assert.equal(checkBuiltHtml(html).length, 1);
});
```

- [ ] **Step 3: Run it.** `node --test vite/csp.test.ts` → FAIL (module missing).

- [ ] **Step 4: Implement `vite/csp.ts`.** `cspPlugin()` uses `transformIndexHtml`: on `serve`, replace the CSP meta's content with the strict policy plus `'unsafe-inline'` in `script-src` and `ws://localhost:*` in `connect-src`; on `build`, run `checkBuiltHtml` on the final HTML and throw (failing the build) if it returns problems.

- [ ] **Step 5: Run it.** `node --test vite/csp.test.ts` → PASS.

- [ ] **Step 6: Configs.**
  - `tsconfig.node.json`: `target ES2023`, `module NodeNext`, `strict`, `noEmit`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `allowImportingTsExtensions`, `types ["node"]`, `allowJs` + `checkJs` (so the not-yet-converted main files keep being checked); include `src/main`, `src/shared`, `scripts`, `vite`, `vite*.config.ts`.
  - `tsconfig.web.json`: `module ESNext`, `moduleResolution Bundler`, `jsx react-jsx`, `lib ["ES2023","DOM","DOM.Iterable"]`, `strict`, `noEmit`, `verbatimModuleSyntax`, `allowImportingTsExtensions`, `types ["vite/client", "@testing-library/jest-dom/vitest"]`; include `src/renderer`, `src/preload`, `src/shared`.
  - `src/renderer-old/` is checked by neither (it is deleted in Task 9).
  - `vite.config.ts`: `root: 'src/renderer'`, `base: './'`, `build.outDir: '../../dist/renderer'`, `emptyOutDir: true`, plugins `react()`, `tailwindcss()`, `cspPlugin()`; `test: { environment: 'jsdom', include: ['**/*.test.tsx', '**/*.test.ts'], setupFiles: ['./test-setup.ts'] }` with `test-setup.ts` importing `@testing-library/jest-dom/vitest` and calling `cleanup` after each test.
  - `vite.preload.config.ts`: library build of `src/preload/preload.ts`, format `cjs`, file name `preload.cjs`, `outDir: 'dist'`, `emptyOutDir: false`, `electron` external, no minify.
  - `src/renderer/index.html`: the CSP meta with `strictCsp`'s exact text, `<div id="root"></div>`, `<script type="module" src="./main.tsx"></script>`.
  - `.oxlintrc.json`: plugins `react`, `typescript`, `import`; rules `react-hooks/rules-of-hooks: error`, `react-hooks/exhaustive-deps: error`, `react/jsx-key: error`, `react/no-danger: error`; ignore `dist`, `src/renderer-old`.

- [ ] **Step 7: Scripts in `package.json`:**

```json
"start": "electron .",
"dev": "node scripts/dev.ts",
"build": "vite build && vite build -c vite.preload.config.ts && node scripts/stamp-build.ts",
"test": "node --test \"src/main/**/*.test.js\" \"src/main/**/*.test.ts\" \"vite/**/*.test.ts\" && vitest run",
"typecheck": "tsc -p tsconfig.node.json && tsc -p tsconfig.web.json",
"lint": "oxlint",
"format": "prettier --write .",
"format:check": "prettier --check ."
```

Drop the `.test.js` pattern in Task 4, once no JS test is left. `scripts/stamp-build.ts` writes `dist/build.json` with `{ commit }` from `git rev-parse HEAD`, or `null` when that fails. `scripts/dev.ts` is written in Task 9; for now leave the `dev` script out.

- [ ] **Step 8: Smoke test** `src/renderer/smoke.test.tsx`: render a `<p>Hello</p>` with Testing Library and `expect(screen.getByText('Hello')).toBeInTheDocument()`. Confirms Vitest, jsdom and jest-dom work.

- [ ] **Step 9: Prove the hooks rule fires.** Add a temporary component that calls `useState` inside an `if`; `pnpm lint` must report `rules-of-hooks`. Remove it. If oxlint has no such rule, switch to ESLint 9 with `eslint-plugin-react-hooks` (no type-aware rules) and ledger the ruling.

- [ ] **Step 10: Verify all.** `pnpm build && ls dist` → `build.json preload.cjs renderer`. `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check` → all pass (63 main tests + 4 CSP tests + 1 smoke). `FLOW_SNAPSHOT=/tmp/old.png pnpm start` still shows the old window (the setup check text in stdout).

- [ ] **Step 11: Commit** `chore: add TypeScript 7, Vite, React, Tailwind, Vitest and oxlint tooling`.

---

### Task 2: Shared types and the leaf main modules

**Files:**

- Create: `src/shared/types.ts`, `src/shared/bridge.ts`
- Convert (`git mv x.js x.ts`, then types): `src/main/run.ts`, `shell-path.ts`, `browser.ts`, `setup-check.ts`, `updater.ts`, `login-page.ts`, and their tests `run.test.ts`, `login-page.test.ts`
- Modify: importers of these files (`.js` → `.ts` in import paths)

**Interfaces:**

- Produces in `src/shared/types.ts` (moved from the JSDoc typedefs, same fields and doc comments): `Access`, `Screen`, `Flow`, `FlowList`, `ScannedScreen`, `ScannedFlow`, `FlowEdit` (= `ScannedFlow`), `Session`, `Project`, `ProjectInput`, `SaveResult`, `SessionStatus`, `LoginEvent`, `ScanEvent`, `SetupItem`, `UpdateStatus`, `AppInfo` (`{ name: string, version: string, commit: string, branch: string }`), `SaveFlowsResult` (`{ ok: true, list: FlowList } | { ok: false, errors: Record<string, string> }`), `InstallResult` (`{ ok: boolean, message?: string }`), `ApplyUpdateResult` (`{ ok: boolean, updated: boolean, message?: string }`).
- Produces in `src/shared/bridge.ts`:
  - `channels`: a `const` object mapping each bridge function to its IPC channel, with exactly today's channel strings (`appInfo: 'app:info'`, `checkSetup: 'setup:check'`, ..., `onLoginState: 'login:state'`, `onScanState: 'scan:state'`).
  - `interface FlowBridge` with exactly the functions in today's `src/renderer/flow.js` type, typed with the shared types. `onLoginState` and `onScanState` return an unsubscribe function `() => void` (new: React effects need cleanup).
- Main modules import their types from `../shared/types.ts` and re-export nothing new.

- [ ] **Step 1:** Create the two shared files. Point `src/main/*.js` JSDoc type imports of the moved typedefs at `../shared/types.ts` where needed so `pnpm typecheck` stays green.
- [ ] **Step 2:** Convert the six modules and two test files. Types from JSDoc become TypeScript annotations; behavior unchanged.
- [ ] **Step 3: Verify.** `pnpm typecheck && pnpm test` → all pass, same test count as Task 1.
- [ ] **Step 4: Commit** `refactor: move shared types to src/shared and convert the small main modules to TypeScript`.

---

### Task 3: Projects and login to TypeScript

**Files:** convert `src/main/projects.ts`, `login.ts`, `testing/login-site.ts`, `scripts/login-test-site.ts`, and tests `projects.test.ts`, `login.test.ts`.

**Interfaces:**

- Consumes: Task 2's shared types.
- Produces: unchanged exports (`createProjectStore`, `uuidPattern`, `safeFolderName`, `writeAtomic`, `probeAddress`, `createLoginManager`), now typed. `ProjectStore = ReturnType<typeof createProjectStore>` exported as a type.

- [ ] **Step 1:** Convert. The login tests still skip when Chromium isn't installed.
- [ ] **Step 2: Verify.** `pnpm typecheck && pnpm test` → all pass, same count.
- [ ] **Step 3: Commit** `refactor: convert the project store and login to TypeScript`.

---

### Task 4: Flows and scan to TypeScript

**Files:** convert `src/main/flows.ts`, `scan.ts`, tests `flows.test.ts`, `scan.test.ts`.

**Interfaces:** unchanged exports (`slug`, `mergeScan`, `parseScanResult`, `createFlowStore`, `scanArgs`, `accessFromProbe`, `createScanManager`), typed. Export `FlowStore` and `ScanManager` types.

- [ ] **Step 1:** Convert.
- [ ] **Step 2: Verify.** `pnpm typecheck && pnpm test` → all pass, same count.
- [ ] **Step 3: Commit** `refactor: convert flows and the scan to TypeScript`.

---

### Task 5: Main entry, preload and build-on-start

**Files:**

- Convert: `src/main/main.ts` (from `main.js`); delete `src/main/preload.cjs`
- Create: `src/main/build-check.ts`, `src/main/build-check.test.ts`
- Modify: `src/preload/preload.ts` (implements `FlowBridge` with `channels`), `package.json` (`"main": "src/main/main.ts"`)

**Interfaces:**

- Consumes: `channels`, `FlowBridge` (Task 2); `run()`.
- Produces in `build-check.ts`:
  - `needsBuild(stamp: { commit: string | null } | null, head: string | null): boolean`
  - `readStamp(distDir: string): Promise<{ commit: string | null } | null>` (null when missing or unparsable)
  - `buildingPage(message: string, failed: boolean): string` — a full HTML document with its own CSP `default-src 'none'; style-src 'unsafe-inline'`, the message HTML-escaped.
  - `ensureBuilt(options: { appRoot: string, head: () => Promise<string | null>, build: () => Promise<RunResult>, show: (html: string) => void }): Promise<{ ok: true } | { ok: false, message: string }>`
- `main.ts`: `loadShellPath()` first, then, unless `FLOW_DEV_URL` is set, `ensureBuilt` with a small "Updating the app…" window (only opened when a build is needed). On failure, that window shows the error page and the app window is not created. Then the app window loads `dist/preload.cjs` and, until Task 9, still `src/renderer-old/index.html`.

- [ ] **Step 1: Write the failing tests** in `build-check.test.ts`:

```ts
test('needsBuild: missing stamp, other commit, same commit', () => {
	assert.equal(needsBuild(null, 'abc'), true);
	assert.equal(needsBuild({ commit: 'old' }, 'abc'), true);
	assert.equal(needsBuild({ commit: 'abc' }, 'abc'), false);
});
test('needsBuild without git uses an existing build', () => {
	assert.equal(needsBuild({ commit: 'abc' }, null), false);
	assert.equal(needsBuild({ commit: null }, null), false);
	assert.equal(needsBuild(null, null), true);
});
test('buildingPage escapes the message', () => {
	const html = buildingPage('<img src=x onerror=alert(1)> & "q"', true);
	assert.ok(!html.includes('<img'));
	assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &amp; &quot;q&quot;/);
	assert.match(html, /default-src 'none'/);
});
test('ensureBuilt builds when needed and reports the last error line on failure', async () => {
	// appRoot: a temp dir with no dist/. build() resolves { ok: false, code: 1, stdout: '', stderr: 'x\nerror: Bad thing\n' }.
	// Expect { ok: false, message: 'error: Bad thing' }, and show() called first with the "Updating the app…" page, then with a failed page containing 'error: Bad thing'.
});
test('ensureBuilt skips the build and shows nothing when the stamp matches', async () => {
	// temp dir with dist/build.json {"commit":"abc"}, head() → 'abc'. Expect build and show not called, result { ok: true }.
});
```

- [ ] **Step 2: Run.** `node --test src/main/build-check.test.ts` → FAIL.
- [ ] **Step 3: Implement** `build-check.ts`. `ensureBuilt` reads the stamp, decides, shows the "Updating the app…" page, runs the build, and on failure shows the failed page with the last non-empty stderr line (fallback: "The app couldn't be built."). It never deletes `dist/`.
- [ ] **Step 4: Run.** → PASS.
- [ ] **Step 5:** Convert `main.ts`; implement the preload against `FlowBridge` (`on*` returns a function that calls `ipcRenderer.removeListener`); main's IPC handlers use `channels.*` instead of string literals. The validation functions (`projectId`, `projectInput`, `flowEdits`) stay in main unchanged.
- [ ] **Step 6: Verify.** `pnpm typecheck && pnpm test && pnpm lint`. Then `rm -rf dist && FLOW_SNAPSHOT=/tmp/t5.png pnpm start`: it builds first (a second "Updating the app…" window may flash), then shows the old window with the setup check. A second start skips the build.
- [ ] **Step 7: Commit** `feat: run the main process as TypeScript and build the window on start when needed`.

---

### Task 6: Window foundation: data layer, layout, update bar, setup

**Files (all under `src/renderer/`):**

- `main.tsx`, `app/App.tsx`, `app/TopBar.tsx`, `app/Sidebar.tsx`, `app/navigation.ts`
- `lib/bridge.tsx` (context), `lib/queries.ts`, `lib/events.ts`, `lib/text.ts`
- `ui/Button.tsx`, `ui/Card.tsx`, `ui/Field.tsx`, `ui/Notice.tsx`
- `features/update/UpdateStatus.tsx`, `features/setup/SetupCheck.tsx`, `features/setup/SetupItemRow.tsx`
- `features/login/loginStatus.ts`, `features/login/StatusDot.tsx`
- `styles.css` (Tailwind theme), `test/fakeBridge.ts`, `test/render.tsx`
- Tests next to the code: `lib/events.test.ts`, `lib/text.test.ts`, `app/App.test.tsx`, `features/setup/SetupCheck.test.tsx`, `features/update/UpdateStatus.test.tsx`
- Delete `smoke.test.tsx`.

**Interfaces:**

- `lib/bridge.tsx`: `BridgeProvider({ bridge, children })`, `useBridge(): FlowBridge`. `main.tsx` passes `window.flow` (declared `interface Window { flow: FlowBridge }`).
- `lib/queries.ts`:
  - `keys = { appInfo: ['appInfo'], setup: ['setup'], update: ['update'], projects: ['projects'], session: (id) => ['session', id], flows: (id) => ['flows', id], scan: (id) => ['scan', id] }`
  - `createQueryClient(): QueryClient` with defaults `retry: false`, `refetchOnWindowFocus: false`, `staleTime: Infinity`.
  - Hooks: `useAppInfo()`, `useSetupCheck()`, `useUpdateStatus()` (refetch every 30 min), `useProjects()` (data `{ projects, notice }`), `useSession(id)`, `useFlows(id)`, `useScan(id)` (cache-only, data `ScanEvent | null`, written with `setQueryData`).
  - `useSession`'s query function never rejects: a thrown error becomes `{ state: 'error', message: 'The check failed: ' + errorText(error) }`.
- `features/login/loginStatus.ts`: `type LoginStatus = SessionStatus | { state: 'checking' } | { state: 'waiting' } | { state: 'timed-out' } | { state: 'error', message?: string }`; `useLoginStatus(id): LoginStatus` returns `{ state: 'checking' }` while the session query fetches, else its data; `dotTone(status?: LoginStatus): 'ok' | 'bad' | 'none'` (logged-in → ok, expired → bad).
- `lib/events.ts`: `subscribeToEvents(client: QueryClient, bridge: FlowBridge): () => void`, rules:
  - login `waiting` / `timed-out` / `error`: `cancelQueries(keys.session(id))`, then `setQueryData(keys.session(id), { state, message? })`.
  - other login events: `invalidateQueries(keys.projects)` and `refetchQueries(keys.session(id))`.
  - scan event: `setQueryData(keys.scan(id), event)`; on `checking` or `done` also `invalidateQueries(keys.flows(id))`.
- `lib/text.ts`: `errorText(error: unknown): string` (strips Electron's `Error invoking remote method '…': Error: ` prefix); `timeAgo(iso: string, now = Date.now()): string` (same output as today: "just now", "N min ago", "N h ago", "yesterday", "N days ago").
- `app/navigation.ts`: `type View = { kind: 'setup' } | { kind: 'project', id: string } | { kind: 'form', id: string | null } | { kind: 'flow', id: string, flowId: string | null }`.
- `App` owns `view` and `openFlows: Set<string>` (flow ids shown expanded; survives going to the editor and back). Start behavior as today: show setup; once the setup check is all ok and there are projects, and the view is still setup, open the newest project (`projects[0]`). Unknown project id in view → setup.
- `ui/Button`: `variant?: 'primary' | 'ghost' | 'link' | 'danger'`, `size?: 'normal' | 'small'`, `type` defaults to `'button'`.
- `test/fakeBridge.ts`: `fakeBridge(overrides?: Partial<FlowBridge>): FlowBridge & { emitLogin(e: LoginEvent): void, emitScan(e: ScanEvent): void }` with resolved defaults. `test/render.tsx`: `renderWithApp(ui, { bridge? })` wraps in a fresh query client and `BridgeProvider`, subscribes events, returns `{ bridge, client, user }` plus Testing Library's result.
- Tailwind theme in `styles.css`: `@theme` colors `bg`, `surface`, `line`, `text`, `muted`, `accent`, `accent-text`, `ok`, `bad` from today's light values, overridden for `prefers-color-scheme: dark` with today's dark values; radius `10px`; font stack and 14px/1.45 base from today's `:root`. The top bar keeps `-webkit-app-region: drag` (buttons in it `no-drag`).

- [ ] **Step 1: Write failing tests.**
  - `text.test.ts`: `errorText(new Error("Error invoking remote method 'x': Error: Boom"))` → `'Boom'`; `timeAgo` with fixed `now` for 30 s, 5 min, 3 h, 1 day, 4 days → `just now`, `5 min ago`, `3 h ago`, `yesterday`, `4 days ago`.
  - `events.test.ts`:
    - `a late session check does not overwrite a login in progress`: session query in flight (bridge `checkSession` returns a promise you resolve later with `{ state: 'none' }`); emit login `waiting`; resolve the check; expect `getQueryData(keys.session(id))` to be `{ state: 'waiting' }`.
    - `a finished login reloads projects and checks the session again`: emit `logged-in`; expect `listProjects` and `checkSession` called again.
    - `a done scan stores the event and reloads that project's flows only`: two projects with flows cached; emit `done` for one; expect `getFlows` called for that id only, and `keys.scan(id)` data equal to the event.
  - `App.test.tsx`:
    - `opens the newest project when setup is all ok`: two projects, all setup items ok → the first project's name is shown as the page heading.
    - `stays on setup when something is missing`.
    - `an event for another project doesn't change the view`: on project A, emit scan `done` for B → still on A.
    - The sidebar marks the current project with `aria-current="page"` and shows the status dot tone.
  - `SetupCheck.test.tsx`: one missing item → "One thing is missing. Fix it, then press Check again."; all ok → "This Mac has everything the app needs."; the browser item's Install button calls `installBrowser` and shows "Downloading Chromium (about 150 MB)…", then re-checks on success, or shows the message on failure.
  - `UpdateStatus.test.tsx`: `available` with `behind: 3` → "3 updates are available" and an "Update and restart" button; clicking it shows "Updating…" and disables the button; a failed apply shows its message.
- [ ] **Step 2: Run.** `pnpm vitest run` → FAIL.
- [ ] **Step 3: Implement** the files above. Copy every user-visible string from `src/renderer-old/` word for word.
- [ ] **Step 4: Run.** `pnpm test && pnpm typecheck && pnpm lint` → PASS.
- [ ] **Step 5: Commit** `feat: React window foundation with the data layer, layout, update bar and setup check`.

---

### Task 7: Project page, login card and project form

**Files:** `src/renderer/features/projects/ProjectPage.tsx`, `ProjectSettings.tsx`, `ProjectForm.tsx`, `defaultFolder.ts`; `features/login/LoginCard.tsx`; tests `LoginCard.test.tsx`, `ProjectForm.test.tsx`, `ProjectPage.test.tsx`. Wire `ProjectPage` and `ProjectForm` into `App`.

**Interfaces:**

- Consumes: Task 6's hooks, `useLoginStatus`, `Button`, `Card`, `Field`, `renderWithApp`, `fakeBridge`.
- `ProjectPage({ project, onEdit, flowsSlot })`: settings card, login card, then `flowsSlot` (Task 8 fills it; render nothing until then).
- `LoginCard({ project })`: the same states, text, detail and buttons as `src/renderer-old/projects-view.js` `loginCard`. Log in → `startLogin` (a rejection sets the session data to `{ state: 'error', message: "Couldn't start the login: " + errorText(e) }`); Check again → refetch session; Log out → `logout`, then session data `{ state: 'none' }` and invalidate projects; I'm logged in → `confirmLogin`; Cancel → `cancelLogin`.
- `ProjectForm({ project: Project | null, onSaved(project), onCancel(), onDeleted() })`: same fields, hints, placeholders, folder Choose…/Clear, default folder placeholder for new projects, Delete with the same `confirm()` text. On save: invalidate projects and `removeQueries(keys.session(id))` (an address change may have cleared the session). On delete: remove the project's `session`, `flows` and `scan` queries, invalidate projects.
- `defaultFolder(name: string): string` → `~/Pictures/Flow Photographer/<safe>` with today's sanitizing.

- [ ] **Step 1: Write failing tests.**
  - `LoginCard`: one test per state with its exact text and buttons: checking ("Checking the saved login…"), waiting/busy ("Waiting for you to log in in the browser window" + "I'm logged in" + "Cancel"), logged-in with `savedAt` ("Logged in · saved 5 min ago" with a fixed clock), expired ("Session expired", "Log in again"), unreachable (message shown as detail), timed-out, error (message), none (detail message). A rejected `startLogin` shows "Couldn't start the login: Boom".
  - `ProjectForm`:
    - `shows each field error from a failed save`: `saveProject` → `{ ok: false, errors: { testAddress: 'Use an http or https address.' } }` → that text next to the address field, Save enabled again.
    - `keeps what the designer typed when an event arrives`: type "Shop" into Name, emit login `logged-in` and invalidate projects, expect Name still "Shop".
    - `shows the default folder for a new project`: type "A/B" → placeholder `~/Pictures/Flow Photographer/A-B`.
    - `sends empty optional fields as null` and includes `id` when editing.
  - `ProjectPage`: settings list shows "Not set" for empty optional fields, and the screenshot folder note "(used without a Figma page)" when a Figma page is set.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `pnpm test && pnpm typecheck && pnpm lint` → PASS.
- [ ] **Step 5: Commit** `feat: project page, login card and project form in React`.

---

### Task 8: Flows card and flow editor

**Files:** `src/renderer/features/flows/FlowsCard.tsx`, `ScanStatus.tsx`, `FlowItem.tsx`, `FlowEditor.tsx`, `ScreenRows.tsx`, `toEdits.ts`, `accessLabels.ts`; tests `FlowsCard.test.tsx`, `FlowEditor.test.tsx`, `toEdits.test.ts`. Wire into `ProjectPage`'s `flowsSlot` and the `flow` view in `App`.

**Interfaces:**

- Consumes: `useFlows`, `useScan`, `keys`, `openFlows` from `App`.
- `toEdits(flows: Flow[]): FlowEdit[]` (same as today).
- `accessLabels: Record<Access, string>` = `{ 'logged-in': 'Logged in', 'logged-out': 'Logged out', unknown: 'Not sure' }`.
- `FlowsCard({ project, openFlows, onToggle(flowId, open), onEditFlow(flowId | null) })`. Scan → `setQueryData(scan, { state: 'scanning', message: 'Starting the scan…' })` then `startScan`; a rejection → `failed` with "Couldn't start the scan: …". Saving from the card (access change, delete) → `saveFlows`; ok → `setQueryData(flows)`; errors → scan data `failed` with the first error, as today.
- `FlowEditor({ project, list, flowId, onSaved(list), onCancel() })`: same fields, labels, screen rows (↑ ↓ ✕ with the same aria-labels), "Add screen" focusing the new row, and the same mapping of `{index}.name`, `{index}.start`, `{index}.screens.{j}.name` errors as today.

- [ ] **Step 1: Write failing tests.**
  - `toEdits.test.ts`: drops `origin`, `edited`, `missing`, `accessFrom`; keeps ids and order.
  - `FlowsCard`:
    - scanning state shows the scan message and a Cancel button that calls `cancelScan`; the scan button is disabled.
    - no app repo → "Add the app repo to the project (Edit) to scan it for flows." and the button disabled.
    - a missing flow shows "Not found in last scan".
    - changing a flow's access select saves the whole list with only that flow's access changed.
    - Delete flow (with `confirm` stubbed true) saves the list without it.
    - an expanded flow stays expanded after a `done` scan event refetches the list.
  - `FlowEditor`:
    - `adds, renames, reorders and removes screens, then saves`: start with screens A, B; rename B to B2; add C; move C up; remove A → `saveFlows` called with screens `[C, B2]` (B2 keeps B's id, C has no id).
    - `shows the name error under Name`: `saveFlows` → `{ ok: false, errors: { '0.name': 'Give the flow a name.' } }`.
    - `a missing screen name marks that row and shows "Every screen needs a name."`.
    - `keeps the typed values when an event arrives`: type in Name, emit a scan `done` event, expect the typed value.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `pnpm test && pnpm typecheck && pnpm lint` → PASS.
- [ ] **Step 5: Commit** `feat: flows card and flow editor in React`.

---

### Task 9: Switch to the new window, dev mode, docs

**Files:**

- Modify: `src/main/main.ts` (load `dist/renderer/index.html`, or `FLOW_DEV_URL` when set), `package.json` (`"dev": "node scripts/dev.ts"`), `README.md`, `CLAUDE.md`
- Create: `scripts/dev.ts`
- Delete: `src/renderer-old/`
- Modify: `.oxlintrc.json` and tsconfigs (drop the `renderer-old` ignores, drop `allowJs`/`checkJs` once no `.js` source is left)

**Interfaces:**

- `scripts/dev.ts`: runs `vite build -c vite.preload.config.ts`, starts the Vite dev server (`createServer` from `vite`), then spawns Electron (`node_modules/.bin/electron .`) with `FLOW_DEV_URL` set to the server's local URL; stops the server when Electron exits.
- `main.ts` with `FLOW_DEV_URL`: skip `ensureBuilt`, `loadURL(FLOW_DEV_URL)`. Only `http://localhost:` URLs are accepted.

- [ ] **Step 1: Snapshots before the switch** (old window): with a throwaway `FLOW_USER_DATA` holding one example project (`https://example.com`) and a flow list, take `FLOW_SNAPSHOT` pictures of the setup page and the project page.
- [ ] **Step 2: Switch** main to the new window; delete `src/renderer-old/`.
- [ ] **Step 3: Snapshots after**, same data. Compare by eye (read both PNGs): same sections, text, colors, spacing within a few pixels. Fix differences in the components. Check the stdout text from `FLOW_SNAPSHOT` contains the same strings as before.
- [ ] **Step 4: Dev mode check.** `pnpm dev` opens the window from the Vite server; editing a component's text updates it live. Stop it.
- [ ] **Step 5: Update docs.**
  - `README.md` "Work on it": `pnpm dev`, `pnpm build`, `pnpm lint`; the layout list (`src/main/`, `src/preload/`, `src/shared/`, `src/renderer/` with `app/`, `features/`, `ui/`, `lib/`); a line that the app builds itself on start when the code changed.
  - `CLAUDE.md` rules: TypeScript, not JSDoc; main is erasable syntax only and imports name `.ts` files; Vite builds only the window and preload; the window uses React, never `dangerouslySetInnerHTML`, no `href`/`src` from data; the built CSP is checked by `vite/csp.ts`; `pnpm lint` must pass too. Replace the `textContent` rule and the `preload.cjs` mentions.
  - Run the `infinum-communication:anti-ai-editor` skill on the README changes.
- [ ] **Step 6: Verify.** `rm -rf dist && pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`, then `FLOW_SNAPSHOT=/tmp/final.png pnpm start` (builds, then shows the new window).
- [ ] **Step 7: Commit** `feat: switch to the React window and add dev mode` and `docs: describe the TypeScript and React setup`.
