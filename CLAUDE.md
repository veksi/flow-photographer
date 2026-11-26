# Flow Photographer

Electron app for designers: screenshots of a project's screens into Figma. Plan: https://claude.ai/artifact/17qwQ63SaDznd5HocUEmxd. Setup and layout: `README.md`.

## Rules

- Plain JavaScript (ES modules) with JSDoc types; `pnpm typecheck` must pass. The preload stays CommonJS (`.cjs`): sandboxed preloads can't be ES modules.
- The window has no Node access (`contextIsolation`, `sandbox`, no `nodeIntegration`) and a strict CSP. Anything that touches the Mac goes through a named function in `preload.cjs`, handled in `src/main/`.
- Show values in the window with `textContent`, never `innerHTML`.
- Run commands with `run()` (`src/main/run.js`): no shell, arguments as an array.
- Never store a password, token or one-time code in the app's files or logs. Login details go to the macOS Keychain, and Claude never receives them.
- The updater only fast-forwards. Never add a reset, stash or force path that could lose local work.
- Dependencies: exact versions at least 7 days old, added with `pnpm add -D <pkg>@<version>`. No dependency may run an install script.
- Don't `await app.whenReady()` at the top level of `main.js`: Electron fires `ready` only after the ES module has loaded, so it waits forever.
- Check the window without a screen recorder: `FLOW_SNAPSHOT=<file.png> pnpm start`.
- Formatting: Prettier (`pnpm format`), tabs, single quotes, 120 columns.
