# Flow Photographer

Electron app for designers: screenshots of a project's screens into Figma. Plan: https://claude.ai/artifact/17qwQ63SaDznd5HocUEmxd. Setup and layout: `README.md`.

## Rules

- TypeScript everywhere; `pnpm typecheck`, `pnpm test`, `pnpm lint` and `pnpm format:check` must pass.
- The main process, scripts and `node:test` tests run as `.ts` straight from Electron and node, with no build. Use erasable syntax only (no `enum`, `namespace` or constructor parameter properties), and name `.ts` files in imports.
- Vite builds only the window (`dist/renderer/`) and the preload (`dist/preload.cjs`). The preload is built as CommonJS: sandboxed preloads can't be ES modules. The app builds itself on start when `dist/` is missing or from another commit.
- The window has no Node access (`contextIsolation`, `sandbox`, no `nodeIntegration`) and a strict CSP. Anything that touches the Mac goes through a named function in `src/preload/preload.ts`, handled in `src/main/`. Main checks every value the window sends.
- The window is React. Show values as text in JSX. Never use `dangerouslySetInnerHTML`, and never build an `href` or `src` from data.
- The built `index.html` must carry exactly the strict CSP (`default-src 'none'`, with `script-src`, `style-src` and `font-src` limited to `'self'`). `vite/csp.ts` checks it on every build. Only `pnpm dev` loosens it, for the Vite client.
- Never use a licensed font; the window uses Inter (`@fontsource-variable/inter`).
- Run commands with `run()` (`src/main/run.ts`): no shell, arguments as an array. `runStreaming()` (same file, same rules) is the streaming form, for output read line by line (the headless Claude runs). Three exceptions: the login shell in `src/main/shell-path.ts` (a constant command string, needed to read the PATH), the placing run's hook command, which `placeArgs` in `src/main/figma-place-claude.ts` builds from the app's own runtime and its own paths, each single-quoted (`claude` runs hooks through a shell), and the build scripts in `scripts/` (no shell, arguments as an array, but they may call `node:child_process` directly).
- Headless Claude runs (`claude -p`, e.g. the scan in `src/main/scan.ts`) get read-only tools, deny rules for `.env` files, keys and `.auth/`, and `--setting-sources user`, so the scanned repo's own Claude settings and hooks never run. The Figma placing run (`src/main/figma-place*.ts`) gets Figma write tools only through a `PreToolUse` hook that allows nothing but the app's own script and checked uploads. Never put a password, session or cookie in a prompt.
- The app never stores, reads or types a password or one-time code, and never submits a login form: designers log in themselves. Session files (`<userData>/sessions/`) are never logged, printed or read by Claude; Claude only gets their path.
- While the designer has a run's page (a hand-over or a pause), the app does nothing in it: no typing, clicking, submitting or reading. The guards are off only for that turn (`Guard.setOpen`), and back on before Claude's next action.
- Nothing a step by hand produced is ever written or sent: no address, token, cookie or stored value, in no file, prompt, log, recipe or share. Such parts of an address live in the tool process's memory (`src/main/capture-tools/covered.ts`) and show everywhere else as `{by-hand}`. `src/main/nothing-kept.test.ts` proves it; keep it passing.
- The updater only fast-forwards. Never add a reset, stash or force path that could lose local work.
- Dependencies: exact versions at least 7 days old, added with `pnpm add -D <pkg>@<version>`. No dependency may run an install script.
- Don't `await app.whenReady()` at the top level of `main.ts`: Electron fires `ready` only after the ES module has loaded, so it waits forever.
- Check the window without a screen recorder: `FLOW_SNAPSHOT=<file.png> pnpm start`. The app runs once: when it is already open, a second start quits at once, so add `FLOW_USER_DATA=$(mktemp -d)` (also for `pnpm dev`). Only with it set, `FLOW_THEME=dark|light` and `FLOW_VIEW=project|flow|form|settings|usage|waiting` pick the theme and the page (`src/shared/snapshot.ts`).
- Formatting: Prettier (`pnpm format`), tabs, single quotes, 120 columns.
