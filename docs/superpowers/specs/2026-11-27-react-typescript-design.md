# Rewrite in TypeScript, with a React window

## Why

Before step 4 (screenshots), the code should be easier to read and change. The window is about 1,100 lines of hand-built DOM code across four files, with one state object and a `render()` that redraws it. The main process is 2,200 lines of plain JS with JSDoc types. The developer wants TypeScript throughout, a React window built from many small components, and Tailwind for styling.

## Goals

- The whole app is TypeScript: the main process, the preload, the window, the scripts and the tests.
- The window is React (latest), split into small components by feature, styled with Tailwind.
- Data from the main process goes through TanStack Query. No other state library.
- The window gets component tests. Until now it had none.
- Same behavior, same security rules, same look.

## Non-goals

- No new features and no redesign. Steps 4 to 7 come later.
- No change to how the main process works: the stores, the login watcher, the scan and the updater keep their logic. They are converted to TypeScript, not rewritten.
- No app packaging or signing. The app still runs from the repo with `pnpm start`.

## Anti-goals: these would make the rewrite a failure even if it builds

- Any loosening of the security rules: the window keeps `contextIsolation`, `sandbox`, no `nodeIntegration`, and the strict CSP in the built app. The bridge stays a short list of named functions. Main still checks every value from the window.
- A designer who clicks **Update and restart** ends up with a broken app because the new code wasn't built.
- A dependency that runs an install script, or one newer than 7 days.
- Lost behavior from steps 2 and 3, such as a form that loses what the designer typed when an event arrives, or a late session check that overwrites a login in progress.

## Constraints

- Node 24.5+, pnpm 11.9+, Electron 45.3.1 (Node 24.22 inside).
- Dependencies are exact versions at least 7 days old (`minimumReleaseAge: 10080`), and none may run an install script. The root `package.json` gets no lifecycle scripts (`prepare`, `postinstall`) either. If the latest version of a package is younger than 7 days, use the newest one that is old enough. Checked 2026-11-27: Vite 8.4.0 is one day old, so an earlier 8.x is needed. React 19.3.1, Tailwind 4.3.5, TanStack Query 5.108.4 and TypeScript 7.0.2 are old enough. Vite 8, Rolldown, Tailwind 4.3 and its native parts have no install scripts. The builder checks the rest (Vitest, jsdom, Testing Library, oxlint) the same way when adding them, and checks that Vitest's Vite range covers the Vite picked.
- The repo is public: no project data in code, tests or fixtures.
- The rules in `CLAUDE.md` stay. The ones about headless Claude, sessions and passwords don't change at all.

## Approaches

**A. Vite for the window only, TypeScript run directly everywhere else (chosen).** Electron 45's Node strips TypeScript types on load: a `.ts` main file runs as is (checked: `electron` on a `main.ts` printed Node 24.22.2 and ran). So the main process, the scripts and the `node:test` tests run as `.ts` with no build step, and stack traces point at the real lines. Vite builds only the window and the preload. The cost: the main process may only use TypeScript syntax that can be removed without changing the code (no `enum`, no `namespace`, no constructor parameter properties), and imports name `.ts` files.

**B. electron-vite.** One config builds main, preload and window, with live reload and main restarts. Rejected: it bundles the main process, so the tests would need a second toolchain or type stripping anyway, and stack traces point at the bundle.

Electron Forge and webpack were dropped early: both are heavier and add nothing here.

The developer chose A.

## Design

### Layout

```
src/
  main/          main process, .ts, run directly by Electron; tests next to the code (*.test.ts)
  preload/       preload.ts, built by Vite into one CommonJS file
  shared/        types only: the bridge contract and the types both sides use
  renderer/      the React window
    index.html
    main.tsx     mounts <App/> with the QueryClientProvider
    app/         App, the layout (top bar, sidebar, main area), navigation state
    features/
      setup/     setup checklist
      update/    the top bar's update status and button
      projects/  project page, project form, settings list
      login/     login card and status dot
      flows/     flows card, flow item, flow editor
    ui/          small shared parts: Button, Card, Field, Notice, ...
    lib/         the typed bridge (api.ts), query keys and hooks, IPC event wiring, errorText, timeAgo
scripts/         .ts, run with node
```

Each feature folder holds its components, its hooks and its tests. One component per file. A component that grows past roughly 150 lines gets split.

### TypeScript

- TypeScript 7, `strict`, plus `erasableSyntaxOnly`, `verbatimModuleSyntax` and `allowImportingTsExtensions` so code that Node can't run is a type error.
- Two configs: one for Node (main, shared, scripts) and one for the DOM (renderer, preload, shared), both checked by `pnpm typecheck`. The Node config keeps the `DOM` lib, because main-process files hold functions that run inside the page (`probeLoginFields`, `maskString`) and need DOM types.
- The JSDoc types become TypeScript types in the same files. The types the window also needs (`Project`, `Flow`, `FlowList`, `SessionStatus`, `ScanEvent`, `LoginEvent`, `SetupItem`, `UpdateStatus`, ...) move to `src/shared/`, so the window never imports a main-process file.
- `src/shared/bridge.ts` defines the `FlowBridge` interface: every function the preload exposes, with its types. The preload implements it, `window.flow` is declared with it, and main's IPC handlers use the same channel names. Main keeps checking every value it gets from the window; the types don't replace those checks.

### The build

- `pnpm build`: Vite builds the window into `dist/renderer/` and the preload into `dist/preload.cjs`, and writes `dist/build.json` with the git commit it was built from. `dist/` stays out of git.
- **The main process builds when it has to (builder call).** On start, before it opens the window, `main.ts` compares `dist/build.json` with the current commit. If `dist/` is missing or from another commit, it runs `pnpm build` through `run()` and shows "Updating the app…" in a plain window while it builds. If the build fails, the window shows the build's last error line and the app doesn't load the old `dist/`. This one check covers every way new code arrives:
  - The first update to this rewrite. The old updater, still running from `updater.js`, only pulls and installs, then restarts with `electron .`. The new `main.ts` sees no `dist/` and builds it.
  - Later updates, a manual `git pull`, and the Dock launcher. A start without new code skips the build and adds no time.
  - So the updater doesn't need a build step of its own, and no `postinstall` or `prepare` script is needed in the root `package.json`.
- `pnpm start`: `electron .`.
- `pnpm dev`: the Vite dev server for the window with live reload, and Electron pointed at it through an environment variable. In dev, the check above is skipped. Only in dev may the CSP allow what the Vite client needs (an inline script, a websocket to localhost). The built `index.html` keeps exactly today's CSP: `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'`.
- A developer with uncommitted changes runs `pnpm dev`, or `pnpm build` before `pnpm start`. The commit check doesn't see uncommitted edits.
- Tailwind 4 through its Vite plugin, so the styles come out as one CSS file and `style-src 'self'` still holds.
- `FLOW_SNAPSHOT` and `FLOW_USER_DATA` keep working.

### State in the window

- **TanStack Query** holds everything that comes from the main process: the app info, the setup check, the update status, the project list and its notice, each project's session status (`['session', id]`) and flow list (`['flows', id]`), and each project's latest scan event (`['scan', id]`).
- **Pushed events** (`login:state`, `scan:state`) are handled in one place, `lib/events.ts`. It writes them into the query cache (`setQueryData`) or invalidates the matching queries, using the same rules as today's `app.js`:
  - a login event of `waiting`, `timed-out` or `error` sets the session status;
  - any other login event reloads the projects and checks the session again;
  - a scan event of `checking` or `done` reloads the flows.
- The window-only session states (`checking`, `waiting`, `timed-out`, `error`) stay part of the session status type for the window, as `LoginStatus` is today. The rule that a login window opened meanwhile wins over a check result stays, with a test.
- **Navigation** is plain React state in `App`: setup, a project, the project form (new or edit), or the flow editor. No router: the app has one window and no back button.
- **Forms** are controlled React components with local state, with no form library. A form keeps what the designer typed when an event or a refetch arrives; a test covers that.
- No Zustand or Redux. Revisit only if UI state starts being shared across many distant components.

### Security in React

- React escapes text by default, which replaces the "only `textContent`" rule. New rule: never `dangerouslySetInnerHTML`, never `href` or `src` from data except through the existing https check in main.
- The preload stays tiny and exposes only `FlowBridge`.
- The CSP check: a test or a build step fails if the built `index.html` doesn't carry the exact CSP above.

### UI and styling

- Same look as today, rebuilt in Tailwind: the `styles.css` design (colors, spacing, the status dots, the `▸`/`▾` flow markers, the cards) becomes Tailwind theme values and classes. `styles.css` goes away.
- The few shared parts (`Button` with its variants, `Card`, `Field`, `Notice`, `StatusDot`) live in `ui/`. No component library: shadcn or Radix would bring in many dependencies for two forms and a list.
- Before and after snapshots (`FLOW_SNAPSHOT`) of the setup page, a project page and the flow editor are compared by eye. They should look the same.

### Tests

- Main-process tests become `*.test.ts` and still run with `node --test`. All 63 keep passing, unchanged apart from types.
- The window gets **Vitest** with **Testing Library** and jsdom. `window.flow` is replaced with a fake `FlowBridge`. At least these:
  - the login card for each status;
  - a login event and a scan event update the page;
  - a late check result doesn't overwrite a login in progress;
  - the project form shows the errors from a failed save, and keeps its input when an event arrives;
  - the flow editor adds, renames, reorders and removes screens and saves the edits;
  - the flows card's scan, cancel and "Not found in last scan" states.
- `pnpm test` runs both. `pnpm typecheck`, `pnpm test` and `pnpm format:check` must pass.

### Lint

`typescript-eslint` only supports TypeScript up to 6.0 (checked 2026-11-27: peer `typescript >=4.8.4 <6.1.0`), so it can't run with TypeScript 7. Builder call: **oxlint** instead. It is a native linter that doesn't need TypeScript's JS API, and it has the React hooks rules (`rules-of-hooks`, `exhaustive-deps`), which catch the most common React bug the type checker misses. Run it with `pnpm lint`, required like the others. If oxlint turns out to lack the hooks rules, fall back to ESLint with `eslint-plugin-react-hooks` and no type-aware rules. Don't downgrade TypeScript for lint.

### Docs

`README.md` (`pnpm dev`, `pnpm build`, `pnpm lint`, the new layout) and `CLAUDE.md` (TypeScript instead of JSDoc, erasable syntax only in main, the React security rule, Vite for the window only) are updated.

## Order of work

1. Tooling: TypeScript 7 configs, Vite with React and Tailwind, Vitest, ESLint, scripts. The app still runs the old window.
2. Main process to TypeScript, file by file, keeping the tests green after each file. Shared types and the bridge contract. The preload built by Vite.
3. The React window, feature by feature: layout and update bar, setup, projects and form, login, flows and editor. Each with its tests.
4. The build-on-start check in main. Remove the old window files, compare snapshots, update the docs.

Work happens on a new branch, `feature/typescript-react`, on top of `feature/screens`, with local commits only.

## Left to the builder

- Exact Tailwind theme values, class names and component names.
- How `pnpm dev` starts both processes (a small script or two terminals).
- How the Vite config is split between the window and the preload.
- How JSDoc comments are kept: the prose stays, the type tags go.
- Exact dependency versions within the rules above.
