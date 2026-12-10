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

The app checks your Mac on start and says what is missing. The first time, it offers to download the browser it uses for logging in (Chromium, about 150 MB). **Update and restart** in the sidebar appears when a newer version is on GitHub: the app pulls it, reinstalls dependencies when they changed, and restarts. It never discards local changes or commits.

## Projects and logging in

Add a project with its name and the address of its test environment. The app repo, e2e repo and Figma page are optional. Without a Figma page, screenshots go to `~/Pictures/Flow Photographer/<project>/`, or to a folder you choose.

You log in yourself: **Log in** opens a browser window at the test address. Log in as usual, including any one-time code. Once you reach the app, the window closes by itself and the project shows **Logged in**. If it doesn't close, press **I'm logged in**. The app never stores or types a password.

The app saves the login session so later steps can use it, and checks it each time you open the project. When it has expired, log in again.

The app works out the stack from the app repo and checks it again on each Refresh.

Projects are kept in `~/Library/Application Support/Flow Photographer/projects.json`, and sessions in the `sessions` folder next to it, readable only by you.

Not supported yet:

- Test environments behind the browser's own password popup (HTTP basic auth).
- Apps that keep the login only in sessionStorage. They always show as expired.
- Google sign-in, and Okta or Microsoft logins with device checks.

## Flows and screens

Each project has a list of flows, such as "Create an offer", and each flow lists its screens in order. A screen is a page, or a state of a page: an open modal, a validation error, an empty list.

**Scan project** has Claude read the app repo and suggest the list. It runs on your own Claude Code login and can only read files. It is never allowed to open `.env` files or keys, and it does not load Claude settings or hooks from the app repo. A scan takes a few minutes.

Scanning again keeps your edits and your order. New flows go at the end, and flows it no longer finds are marked "Not found in last scan" instead of deleted.

Flows you ignore or delete, and screens you delete, are hidden. A Refresh never adds them back. You can bring them back yourself: choose Ignored or Deleted under Status in the Flows panel, or Deleted in the flow editor. Screens deleted before this version may come back once on the next Refresh.

The search box in the Flows panel finds flows by name or start page, and screens by name. The menus under it narrow the list by access, status, screenshots, design link and, under More, screen kind, Figma placement and who added it. A flow stays in the list when at least one of its screens matches, and says how many do. A chip shows each choice in use, and Clear takes them all off. Each project keeps its filter until you clear it or close the app.

A scan can find a flow or screen that looks like one you hid, for example a flow whose route moved. It is held back as a possible duplicate: a banner on the project page opens a review that shows the new one and the old one side by side, one at a time. Select the one to keep. The app remembers your choice, so later scans do not ask again.

Each flow shows whether it starts logged in or logged out. Claude decides this from the route guards. When it can't tell, the app opens the start page without a login to check. You can change it on the flow.

Each flow has **Notes for Claude** in its editor, up to 2000 characters. Use them to say how a screen is reached: "Pick the second client, not the first." They are kept with the flow in the same flow list, a scan or a Refresh never changes them, and they travel when you share the project. The notes are sent to Claude every time it works on the flow, so never write a password, a code or a link there. The app refuses an address starting with `http://`, `https://` or `www.`, and control characters. A path such as `/offers/new` is fine. A flow that opens from a link only a person has, such as one in an email, needs a note for Claude saying so: without it, Claude reports the screen as not reachable instead of asking you.

Flow lists are kept in `~/Library/Application Support/Flow Photographer/flows/`.

## Screenshots

Start a run from **Take screenshots** on the project page (every active flow), from the camera on a flow's row (that flow), or from the camera on a screen in the flow editor (that screen). With a filter set in the Flows panel, **Take screenshots** shows how many screens the filter leaves and takes exactly those screens, and the camera on a flow that only partly matches takes its matching screens. The run sheet then says the run is narrowed, and it shows how many screenshots the run makes. A run needs the app repo and, for flows behind the login, a saved login: log in first with the Log in card. Only one run goes at a time, and **Cancel** keeps what was already taken.

The run opens the test environment in a browser of its own, with your saved login. Claude reaches each screen by clicking through the app, and the app records the steps as a recipe. Later runs replay the recipe with no Claude call, so they cost no tokens, and they call Claude again only for a screen whose recipe stopped working. **Clear recipe** in a screen's viewer makes Claude find it afresh.

When a run ends, the Flows panel (or the flow editor, for a run started there) shows what it did: how many screens were taken, which could not be reached, which images in other widths, themes or languages couldn't be taken (their older images stay), writes the app tried that were blocked, and covering rules that matched nothing. Each screen in the flow editor shows its status ("Taken · 3 min ago", "Couldn't reach", "Recipe broke · Claude fixed it"). Click one to open the screenshot, the commit it was taken from, the areas that were covered, the recipe, and, for a screen that could not be reached, why and the steps Claude tried.

Settings are in the project form, under Screenshots:

- **Widths, themes and languages.** Every combination is one variant, and a screen is taken once for each. A run can take fewer than the project has. Apps with their own theme switch may ignore the theme, and apps that keep the language in the address need it in the start path.
- **Cover personal data.** Emails, IBANs, phone numbers and card numbers are covered before the picture is taken, and so is every password field. **Also cover** takes CSS selectors, one per line, for anything else. The viewer can outline what was covered.
- **Allowed write paths.** While a run goes, the browser blocks every request except GET, HEAD and OPTIONS, so the app can't create or change data, and the summary lists what was blocked. GraphQL queries go through; only mutations are blocked. Apps that read data with POST (a search, say) need their paths listed here, for example `/api/search`. A listed path allows every path that starts with it: `/api/search` also allows `/api/searches`. Writes over WebSockets are not inspected.
- **Claude may submit forms.** Off by default. Turn it on only for a test environment: a submit can create or change data, and with it on the app's writes are no longer blocked. A login form is never submitted.

### When Claude needs you

Some steps only a person can do: a link sent by email, a code sent by SMS, signing a contract. When Claude reaches one, the run stops and asks you. The project page, the flow editor and the sidebar say **Waiting for you**, with Claude's one line about what it needs, and the app sends a notification when its window is not in front.

A browser window opens on the page where the run stopped. Do the step there, then come back to the app and write what you did in **What you did**, such as "Typed the SMS code for the test client." Never write a code, a password or a link there. The note is kept with the recipe, shown to you the next time the same step comes up, and goes to your teammates when you share the project. Then choose **Done, continue**. **Skip** leaves the screens that need the step and goes on with the other flows, and **Cancel run** ends the run. The app never types, clicks or reads anything in that window while you have it. After **Done**, it closes by itself when Claude has taken the screens, so leave it alone.

You have 10 minutes. After that the screens that need the step are marked "Waited 10 minutes for you", and the run goes on with the other flows. Claude can ask for at most 3 steps by hand per flow in one run.

**Pause** in the run's status line stops the run whenever you want. While Claude is working, the pause takes hold at its next step, and the browser window opens where it stopped: look, or do a step. **Continue** goes on as it was, and **I did a step, continue** keeps your step in the recipe as a step by hand. While the app replays recipes, or between flows, the pause holds after the current screen and no window opens ("Paused between screens."). A pause has no time limit.

A flow with a step by hand is marked **Needs you** in the Flows panel, and the run sheet says how many such flows it has. They are taken first, so you are asked while you are still at the computer. Such a flow is taken in one browser from start to end, with every width and theme of a language in one pass.

What the step produced is never kept. A link, a token or a cookie that your step brought in is not written to any file, log, recipe or share, and Claude does not get it: it sees `{by-hand}` instead, and the app keeps the real value in memory until the run ends. The recipe keeps your note and the shape of the page it led to, not the page.

The limits of this:

- Every run of such a flow needs you, once for each step by hand and language. Nothing is reused between runs.
- Such a flow needs Claude on every run, because its screens are not replayed for free. Playing the stored steps costs few tokens.
- The other widths and themes are taken by resizing the page, not by loading it again. An app that picks its layout only when a page loads may look different from a fresh load at that width.
- A step that can be done once uses up its entry. A link that works once, or a contract that can be signed once, needs a new entry for the next run.
- The browser window is brought to the same place by playing the steps again. With **Claude may submit forms** on, steps before the pause that submit something run twice. When the window may not be exactly where the run stopped, the app says so.

Screenshots go to `<screenshot folder>/<flow>/<NN>-<screen>/<variant>.png`, where NN is the screen's place in its flow. A screenshot that is replaced moves to the previous slot first, so the app can tell whether a screen changed. What each run did lives in `captures/`, and the recipes in `recipes/`, both next to `projects.json`.

Two changes restart change detection, because the files the app compares are no longer where it looks:

- Changing the screenshot folder. The old files stay in the old folder.
- Changing the project's widths, themes or languages. The variants are renamed, and with them the files.

## Screenshots in Figma

When a run ends and the project has a Figma page, the app puts the new and changed screenshots on that page. A run you cancel, or one the app stops at the usage limit, places nothing. You don't open Figma or run a plugin. The pictures are there when the run ends. The screenshot folder stays the record, with or without a Figma page.

- **Where they go.** Each flow gets a section named after the flow. In it, each screen is a row, in the flow's order, and each variant is a frame in that row. A frame is named `NN Screen name · variant`, where NN is the screen's place in its flow, as in the screenshot folder.
- **Side by side.** A screen linked to a design frame in the same Figma file gets its compared variant right of the design frame instead, so the two sit together on the canvas. A design frame in another file gets no side-by-side. A screen first placed before it was linked stays in its section.
- **Taking a screen again.** The new picture replaces the one in the frame. The frame keeps its id, its place and anything you did to it. Move or resize it, and it stays as you left it.
- **What is placed.** Screens of the run's own scope (the project, the flow or the screen it started for) whose picture is new or changed since it was last placed. A screen whose earlier placement failed or was cancelled is tried again. The first run after you set a Figma page places the screenshots you already have in that scope.

Claude does the placing through your own Figma connector, so the connector must be connected for your Claude login (claude.ai, Settings, Connectors). When it isn't, the summary says so and nothing is placed. You need edit access to the file.

Claude never writes its own Figma code and never sees the pictures. The app owns the script and sends the PNGs itself, to addresses Figma's connector hands out. The placing run has no file or shell tools. A check runs before every Figma call and allows only these:

- `create_session` for the project's file.
- `use_figma` with a batch name. The app swaps the name for its own script, which finds or makes the sections and frames and returns their ids.
- `upload_assets` for exactly the frames that script returned.

The check drops any parameter the app didn't plan. If Claude tries anything else, or the check itself fails, the call is blocked and the placing stops. Nothing is deleted or moved: the app never deletes a frame or section, never moves one it didn't just make, and a screen you delete in the app keeps its frame in Figma.

While it places, the capture status shows "Placing in Figma" with its progress, a usage meter and **Cancel**, which stops placing and keeps the screenshots. No other capture starts until placing ends. The run summary then says "Placed 12 screenshots in Figma." or why some were left out, which the next run in that scope tries again. A failed placing never fails the run. **Open page** opens the project's Figma page, and it appears only when something was placed. A placed screen has **Open in Figma** in its ⋯ menu in the flow editor, which opens the frame of the variant a comparison uses. The screenshot viewer has the same button, and it opens the frame of the variant it shows.

**Compare linked screens (N)** appears in the summary when N screens this placement placed are linked to a design. It runs the comparison from Design vs build for each, one after another. It runs only when you click it, and **Cancel** stops the rest.

The frame ids are in `figma/<project id>.json`, next to `projects.json`. They stay on this Mac: no share carries them. Changing the project's Figma file starts fresh, and a second Mac finds the frames by name instead of making copies.

## Keeping screenshots up to date

After each run, the screens that were taken again show how they compare with their earlier screenshot:

- **Changed** with the share of the screen that changed (for example "Changed · 4%"), or "Changed · new size" when the picture changed size.
- **Same**: nothing changed. A difference under 0.1% of the screen counts as the same.
- **New**: the screen had no earlier screenshot.

The run summary counts them. This is a plain comparison of the pictures and costs no tokens. Click the Changed mark in the flow editor to open the before and after: the two pictures side by side (one scroll for both), under a slider you drag to compare them, or as a difference image. The viewer also says how much of the screen changed and when the screenshot was taken.

**Explain changes with Claude** in the run sheet is off by default. With it on, Claude writes one line about what visibly changed on each changed screen. That costs tokens, so it explains at most 20 screens per run, and the rest say "Not explained (limit of 20 per run)." Claude is given copies of the default variant's earlier and latest pictures in a temporary folder, and by default reads only those. It is not allowed to read the app's data (sessions included), the app repo or the screenshot folder, and it has no tool that writes or reaches the network.

A screenshot can also be behind the code. The app runs `git fetch` in the app repo and compares the files behind each flow (the ones Claude listed when it scanned) between the commit the screenshot was taken at and the upstream branch, the commit the test environment runs. Without an upstream branch it compares with the checked-out commit. Screens are marked:

- **Outdated**: a file behind the screen's flow changed since the screenshot.
- **Maybe outdated**: only a file that every screen uses changed.
- **Can't tell**: the app can't compare, for example when the flow lists no files yet (scan or refresh the flows), or the screenshot's commit is gone from the repo. Hover the mark for the reason.

The check never changes the checkout: it only fetches and reads. The marks are best effort, because the files come from Claude's reading of the code, so a change deep in an import chain can be missed. It runs when the project page opens and after each run or scan; the flow editor shows the last result. If the fetch fails, the marks use what was fetched last and a note says so. When some screens are outdated, the project page shows a link such as **14 outdated**. It sets the Outdated filter in the Flows panel, which shows those screens, and **Take screenshots** then takes only them.

The difference images live in `captures/<project id>/diff/`, next to `projects.json`. They are not in the screenshot folder, so they never go to Figma.

## Design vs build

A screen can be linked to its frame in Figma, and Claude can say where the screenshot differs from it.

- **Link a frame.** In Figma, right-click the frame and choose Copy link to selection. In the flow editor, open the ⋯ menu at the end of the screen's row, choose **Link design frame…** and paste the link. The same menu unlinks it. Nothing about designs shows on a row until it has a link.
- **Compare.** A linked screen with a screenshot gets a compare icon. It opens the screenshot with each difference outlined and numbered, and a list of notes beside it (layout, spacing, text, color, missing, extra). Click a note to scroll to its area. **Open in Figma** opens the linked frame in your browser.
- **Compare again.** The last comparison is shown at once when the modal opens, and says when it was made. If the screen was taken again, or linked to another frame, since then, it says "The screenshot changed since this comparison". A comparison compares the default theme and language, in the width closest to the frame's.

Each comparison uses your Claude tokens and runs only when you click **Compare with design** or **Compare again**. Opening the modal, linking a frame and starting the app never run one. Closing the modal doesn't stop a running comparison: open it again to see the run, or the result.

Claude sees the frame through your own Figma connector (claude.ai, Settings, Connectors), so the connector must be connected for your Claude login. The setup page shows whether it is, as a hint that never blocks anything. The comparison runs with these limits:

- Claude gets a copy of the screenshot in a temporary folder, and may use only `Read` inside that folder and the connector's session, screenshot and metadata tools. Figma's other tools are denied, so a comparison changes nothing in Figma.
- It isn't allowed to read the app's data (sessions included), the app repo or the screenshot folder, and the prompt holds only the frame's file key and node id and the copy's name.
- The limits are enforced with Claude's own flags and settings, which also load your `~/.claude/settings.json`. Any other connector you allow there is denied again for the comparison. Not covered: allow rules in managed settings, your hooks that answer allow, and Figma tools added after this app was written.

Links and the last comparison of each screen are kept in `design/`, next to `projects.json`. The stored comparison stays on this Mac.

## Sharing a project

A project's setup can go to a teammate in one click, and they import it in one click. Each Mac keeps its own data: there is no shared server.

- **Share.** The **Share** menu in the project header has **Copy share code**, which puts a short code on the clipboard, ready to paste into Slack, and **Export file…**, which saves the same setup as readable JSON. A code longer than one Slack message is still copied, with a note to use the file instead.
- **Import.** **Import project** in the sidebar takes the clipboard (**Paste from clipboard**), a file (**Choose file…**) or pasted text. It shows what is inside first: the project's name, the test address's host, and how many flows, screens, recipes and design links. Nothing is saved until you choose.
- **A new project** is added with its own id, so a later share finds it again. Add your app repo (Edit) to use Refresh, and log in to take screenshots.
- **A project you already have** can be added as a copy, or updated with **Update mine**. That review lists every difference between yours and theirs (project settings, flows and screens, recipes and design links), with Mine and Theirs side by side. Each difference starts on Mine, and each item only theirs has starts on Add. Items only yours has are kept. Taking their test address on another host logs you out, as Edit does.

What travels: the project's name, test address, Figma page, stacks, variants, masking rules and allowed write paths; every flow and screen, hidden ones included, with their files; recipes, including the test data Claude typed into fields; and design links.

What never travels: your login, the app repo, E2E repo and screenshot folder paths, screenshots, stored design comparisons, duplicates still waiting for a decision, and "Claude may submit forms", which each designer decides for themselves.

The code holds the test address, the flow names and the test data in recipes, so share it only inside the team. Everything a share brings in is checked as anything typed into the app is, and imported recipes replay under the same limits as your own.

## Claude models and usage

Scanning, taking screenshots, placing them in Figma and comparing with a design all run Claude on your own plan. The **Settings** page, at the bottom of the sidebar, sets which model each job uses and when the app warns you. The settings are for this Mac and apply to every project.

| Job                 | Default model |
| ------------------- | ------------- |
| Scan                | Sonnet        |
| Screenshots         | Sonnet        |
| Explain changes     | Haiku         |
| Compare with design | Sonnet        |
| Place in Figma      | Haiku         |

Each job can run on Haiku, Sonnet or Opus. Opus reaches more screens and uses more of your plan.

- **Opus retry.** A screen the Screenshots model couldn't reach, including one whose saved steps broke, is tried once more with Opus. The retry runs once per flow and counts in the same run's usage. It is skipped when a guard refused a step on the way (another host, a pop-up, a login page, a form submit that is off), when the login expired, when the run was cancelled or stopped, and when the model is already Opus. The switch on the Settings page turns it off.
- **Warn when one run uses 10% of the 5-hour limit.** The warning names the job and the project and has a **Cancel** button that cancels that run.
- **Warn when the plan passes 80%.** This counts for the 5-hour limit and for the weekly one, once per limit until it resets. The app also passes on Claude's own warning that a limit is close.
- **Stop a run that uses 40% of the 5-hour limit.** The run is cancelled and its summary says why. A switch turns the stop off.

The three numbers are whole percentages from 1 to 100, and the stop must be above the run warning. When the window is in the background, a warning also comes as a notification. When your plan's limit is reached, the run ends and the message says when the limit resets.

While a job runs, a line next to its Cancel button shows what it has used so far, such as "1.2M tokens · 6% of 5-hour limit". A finished screenshot run adds a line to its summary, such as "Sonnet + Opus · 38 turns · 1.2M tokens · ≈ $0.84 at API prices". A run that was cancelled or stopped shows its tokens only: Claude reports the turns and the price when it finishes.

Placing in Figma is a job of its own, called **Place in Figma** on the Settings page and **Figma** on the Usage page. Haiku is enough, because Claude only calls the app's script and no picture passes through it. Its meter, warnings and stop work like the others', and its Cancel stops the placing only.

The **Usage** page shows how full the 5-hour and the weekly limit were when a run last reported them. Below that are the totals of the last 7 or 30 days by job, by project and by model, and a list of the runs.

Three things to know about the numbers:

- **The plan numbers may disappear.** They come from a part of Claude's output that isn't documented. If Claude stops sending them, the meter shows tokens only, and the percentage warnings and the stop do nothing. Other Claude use on your account during a run counts in that run's percentage too.
- **The dollar figures are API prices.** They are what the same tokens would cost through the API, as Claude reports it. They are there to compare runs. You pay for your plan, not these amounts.
- **The usage log stays on this Mac.** `usage.jsonl`, next to `projects.json`, gets one line per finished run: the time, the job, the project's id, the tokens per model, the turns, how long it took, the plan numbers and how the run ended. It never holds a prompt, an answer or a path. Lines older than 90 days are dropped, and no share carries the log. The settings are in `settings.json` in the same folder.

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
FLOW_SNAPSHOT=/tmp/window.png FLOW_THEME=light FLOW_VIEW=flow pnpm start   # the same, in a theme and on a page
node scripts/login-test-site.ts            # a local site with a login form, for trying the login window
```

The app runs once at a time. When your own copy is already open, `pnpm start`, `pnpm dev` and a snapshot run quit at once; add `FLOW_USER_DATA=$(mktemp -d)` to start beside it with its own data folder, for example `FLOW_USER_DATA=$(mktemp -d) FLOW_SNAPSHOT=/tmp/window.png pnpm start`.

The window has a dark, a light and a System theme. Pick one with the switch at the bottom of the sidebar. System follows the Mac's appearance. The choice is kept in the window's local storage.

With `FLOW_SNAPSHOT` set, two more variables are read: `FLOW_THEME` (`dark` or `light`) picks the theme instead of the saved one, and `FLOW_VIEW` opens a page: `project`, `flow` or `form` open the newest project, its first flow's editor, or its edit form, even when the setup check is not all ok, `waiting` opens the newest project's page with a made-up run waiting for you, and `settings` or `usage` open the Settings or the Usage page. Any other value is ignored. A normal run reads neither.

- `src/main/`: the Electron main process, in TypeScript that Electron runs as it is. Everything that runs commands or touches the Mac lives here. Tests sit next to the code (`*.test.ts`).
- `src/preload/`: `preload.ts`, built to `dist/preload.cjs`. The only bridge to the window. Keep it to a few named functions.
- `src/shared/`: what both sides use. The bridge contract, the types, and a few values and rules that must be the same in the window and the main process (the form's fields, how a folder name is made from a project name).
- `src/renderer/`: the window, in React and Tailwind. No Node access. It has `app/` (the sidebar, layout and navigation), `features/` (setup, update, projects, login, flows, capture, design), `ui/` (small shared parts) and `lib/` (the typed bridge, queries, events and theme). The look is the Studio design: colours are tokens in `styles.css` (each holds its light and its dark value, and `data-theme` on `<html>` picks one), and the font is Inter.
- `scripts/`: small TypeScript scripts, run with node. Build tooling: they use no shell and pass arguments as an array, and may call `node:child_process` directly instead of `run()`.

The app builds itself on start when the code changed: if `dist/` is missing or from another commit, it runs `pnpm build` first and shows "Updating the app…". This covers updates from the sidebar, `git pull` and the Dock launcher. It does not see uncommitted edits, so use `pnpm dev`, or run `pnpm build` before `pnpm start`.

Dependencies are pinned to exact versions at least 7 days old (`pnpm-workspace.yaml`), and no dependency may run an install script.
