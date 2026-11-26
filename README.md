# Flow Photographer

A Mac app for designers. It takes screenshots of a project's screens and puts them in Figma: pick screens from a list or describe one in words, and the app logs in to the project's test environment, gets to the screen, checks the image and uploads it. See the plan: [Flow Photographer: a desktop app for screenshots in Figma](https://claude.ai/artifact/17qwQ63SaDznd5HocUEmxd).

It runs from this folder with `pnpm start`, so it needs no Apple signing.

## Install

You need git, Node 24.5 or newer, pnpm 11.9 or newer, and Claude Code signed in with your claude.ai account.

```sh
git clone <this repo> flow-photographer && cd flow-photographer
nvm install
corepack enable
pnpm install
pnpm install-launcher
```

`pnpm install-launcher` adds **Flow Photographer** to `~/Applications`, so you can open it from Spotlight or the Dock. The first start downloads Electron's runtime, which takes a minute.

The app checks your Mac on start and says what is missing. **Update and restart** in the top bar appears when a newer version is on GitHub: the app pulls it, reinstalls dependencies when they changed, and restarts. It never discards local changes or commits.

## Work on it

```sh
pnpm start          # run the app
pnpm typecheck      # JSDoc types, checked by TypeScript
pnpm format         # Prettier
FLOW_SNAPSHOT=/tmp/window.png pnpm start   # save a picture of the window, print its text, quit
```

- `src/main/`: the Electron main process. Everything that runs commands or touches the Mac lives here.
- `src/main/preload.cjs`: the only bridge to the window. Keep it to a few named functions.
- `src/renderer/`: the window. No Node access; values are shown with `textContent`, never as HTML.

Dependencies are pinned to exact versions at least 7 days old (`pnpm-workspace.yaml`), and no dependency may run an install script.
