# Flow Photographer

Electron app for designers: screenshots of a project's screens into Figma. Plan: https://claude.ai/artifact/17qwQ63SaDznd5HocUEmxd. Setup and layout: `README.md`.

## Rules

- Plain JavaScript (ES modules) with JSDoc types; `pnpm typecheck` and `pnpm test` must pass. The preload stays CommonJS (`.cjs`): sandboxed preloads can't be ES modules.
- The window has no Node access (`contextIsolation`, `sandbox`, no `nodeIntegration`) and a strict CSP. Anything that touches the Mac goes through a named function in `preload.cjs`, handled in `src/main/`.
- Show values in the window with `textContent`, never `innerHTML`.
- Run commands with `run()` (`src/main/run.js`): no shell, arguments as an array.
- Headless Claude runs (`claude -p`, e.g. the scan in `src/main/scan.js`) get read-only tools and deny rules for `.env` files, keys and `.auth/`. Never put a password, session or cookie in a prompt.
- The app never stores, reads or types a password or one-time code, and never submits a login form: designers log in themselves. Session files (`<userData>/sessions/`) are never logged, printed or read by Claude; Claude only gets their path.
- The updater only fast-forwards. Never add a reset, stash or force path that could lose local work.
- Dependencies: exact versions at least 7 days old, added with `pnpm add -D <pkg>@<version>`. No dependency may run an install script.
- Don't `await app.whenReady()` at the top level of `main.js`: Electron fires `ready` only after the ES module has loaded, so it waits forever.
- Check the window without a screen recorder: `FLOW_SNAPSHOT=<file.png> pnpm start`.
- Formatting: Prettier (`pnpm format`), tabs, single quotes, 120 columns.
