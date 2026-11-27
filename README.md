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

The app checks your Mac on start and says what is missing. The first time, it offers to download the browser it uses for logging in (Chromium, about 150 MB). **Update and restart** in the top bar appears when a newer version is on GitHub: the app pulls it, reinstalls dependencies when they changed, and restarts. It never discards local changes or commits.

## Projects and logging in

Add a project with its name and the address of its test environment. The app repo, e2e repo and Figma page are optional. Without a Figma page, screenshots go to `~/Pictures/Flow Photographer/<project>/`, or to a folder you choose.

You log in yourself: **Log in** opens a browser window at the test address. Log in as usual, including any one-time code. Once you reach the app, the window closes by itself and the project shows **Logged in**. If it doesn't close, press **I'm logged in**. The app never stores or types a password.

The app saves the login session so later steps can use it, and checks it each time you open the project. When it has expired, log in again.

Projects are kept in `~/Library/Application Support/Flow Photographer/projects.json`, and sessions in the `sessions` folder next to it, readable only by you.

Not supported yet:

- Test environments behind the browser's own password popup (HTTP basic auth).
- Apps that keep the login only in sessionStorage. They always show as expired.
- Google sign-in, and Okta or Microsoft logins with device checks.

## Flows and screens

Each project has a list of flows, such as "Create an offer", and each flow lists its screens in order. A screen is a page, or a state of a page: an open modal, a validation error, an empty list.

**Scan project** has Claude read the app repo and suggest the list. It runs on your own Claude Code login and can only read files. It is never allowed to open `.env` files or keys. A scan takes a few minutes.

Scanning again keeps your edits and your order. New flows go at the end, and flows it no longer finds are marked "Not found in last scan" instead of deleted. Flows you delete stay deleted.

Each flow shows whether it starts logged in or logged out. Claude decides this from the route guards. When it can't tell, the app opens the start page without a login to check. You can change it on the flow.

Flow lists are kept in `~/Library/Application Support/Flow Photographer/flows/`.

## Work on it

```sh
pnpm start          # run the app
pnpm dev            # run the app with the window served by Vite, so edits show at once
pnpm build          # build the window and the preload into dist/
pnpm test           # unit tests, and login tests when Chromium is installed
pnpm typecheck      # TypeScript
pnpm lint           # oxlint, with the React hooks rules
pnpm format         # Prettier
FLOW_SNAPSHOT=/tmp/window.png pnpm start   # save a picture of the window, print its text, quit
FLOW_USER_DATA=$(mktemp -d) pnpm start     # start with no projects, in a throwaway folder
node scripts/login-test-site.ts            # a local site with a login form, for trying the login window
```

- `src/main/`: the Electron main process, in TypeScript that Electron runs as it is. Everything that runs commands or touches the Mac lives here. Tests sit next to the code (`*.test.ts`).
- `src/preload/`: `preload.ts`, built to `dist/preload.cjs`. The only bridge to the window. Keep it to a few named functions.
- `src/shared/`: types only. The bridge contract and the values both sides use.
- `src/renderer/`: the window, in React and Tailwind. No Node access. It has `app/` (layout and navigation), `features/` (setup, update, projects, login, flows), `ui/` (small shared parts) and `lib/` (the typed bridge, queries and events).
- `scripts/`: small TypeScript scripts, run with node.

The app builds itself on start when the code changed: if `dist/` is missing or from another commit, it runs `pnpm build` first and shows "Updating the app…". This covers updates from the top bar, `git pull` and the Dock launcher. It does not see uncommitted edits, so use `pnpm dev`, or run `pnpm build` before `pnpm start`.

Dependencies are pinned to exact versions at least 7 days old (`pnpm-workspace.yaml`), and no dependency may run an install script.
