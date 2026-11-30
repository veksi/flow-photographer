# Take screenshots: the first version

## Why

The app can list a project's flows and screens, but it can't take a screenshot yet, and that is its whole job. This is step 4 of the plan, in a first version that works on one environment with the designer's own login. Three other features build on it: keeping screenshots up to date, design vs build, and sharing a project.

The developer decided earlier that screenshots come from the app's own UI code. Many client projects have no E2E tests, so the E2E repo is never needed. The designer doesn't click through flows to guide the app: Claude reaches each screen by itself.

## Goals

- **Take screenshots** of a whole project, one flow, or one screen, as full-page PNGs in the project's screenshot folder.
- **Claude reaches each screen** in the project's test environment. It plans from the code and acts through a few narrow tools the app gives it.
- **Recipes:** a path that worked is saved as a recipe and replayed by the app without Claude, so later runs cost no tokens. Claude is called again only when a recipe breaks.
- **Couldn't reach:** a screen Claude can't reach is reported with the reason.
- **Variants:** each run can take every screen at several widths, in light and dark, and in several languages.
- **Hiding personal data:** emails, IBANs, phone numbers, card numbers and the designer's own selectors are covered before each screenshot.
- **A record of each capture:** the file, the time, the app repo commit and a hash of the image. Change detection and outdated screens build on it.

## Non-goals

- Several environments per project, user roles, reach classes and handoffs between roles. They come later, as agreed.
- Figma upload (step 6).
- Screenshots from E2E tests (step 5).

## Anti-goals

These would make it a failure even if it works:

- **Logging in:** the app or Claude types a password or one-time code, submits a login form, or retries a login. Shared test accounts lock after a few failed logins.
- **Leaving the project:** Claude leaves the project's host, reads `.env` files or keys, or sees a session file's contents, a cookie or a password.
- **Real data:** a run changes data in an environment the designer didn't allow it to.
- **Uncovered data:** personal data shows in a screenshot because a rule the designer set failed silently.

## Approaches

- **A. The app gives Claude its own narrow browser tools (chosen).**
  - The app starts a small tool server for each run. It is an MCP server: `claude` starts it with `--mcp-config` and `--strict-mcp-config`.
  - Claude reads the code with Read, Grep and Glob, and acts only through these tools.
  - Every guardrail is enforced inside the tools, so a mistake in Claude's plan can't get past it.
- **B. The app drives, and Claude answers one step at a time.** The app shows Claude the page, Claude returns the next action as structured output, and the app does it. The guardrails are just as strong, but each step is a new `claude -p` call. That is slow and costs more tokens. Rejected.
- **C. Claude uses `playwright-cli` through Bash, as in the prototype.** This gives Claude a shell, which breaks the read-only rule, and the guardrails can't be enforced. Rejected.

The developer handed over the how; A is Claude's call.

## Design

### Where the designer starts a run

**Project page**

- The header gets **Take screenshots** next to Refresh. It takes every active flow.
- Each flow row gets a camera action that takes only that flow.

**Flow editor**

- Each screen row gets **Take this screen**.

**Before the run starts**, a small sheet shows:

- what will be taken: the number of flows and screens, times the variants;
- the variants, which can be changed for this run;
- **Claude may submit forms.** This is off by default and saved per project. Its text says that submits can create or change data, and to turn it on only for a test environment.

**While it runs**

- The Flows panel shows the progress: "Flow 2 of 5 · Reaching 'Offer summary'…", with **Cancel**.
- Each screen row shows its status:
  - **Taken** · time
  - **Couldn't reach** · reason
  - **Not tried**
  - **Recipe broke** (Claude fixed it, or couldn't)

**When it's done**, a summary line: "14 screens taken, 2 couldn't be reached." Clicking a taken screen shows its picture (see "Showing pictures in the window" below). Clicking "Couldn't reach" shows the reason and the steps Claude tried.

### Login rules for a run

- **Flows that need the login** (`logged-in`) use the saved session.
  - Before the run, the app checks the session as the Log in card does today.
  - If it's missing or expired, the run doesn't start. The app shows "Log in first" and points to the Log in card.
- **Flows that don't need it** (`logged-out`) run in a clean browser.
- **Flows with `unknown` access** use the session when there is one.
- **The session expires during a run:** the flows that need the session stop, as described under "Session expired" below. The app never logs in again by itself.

### How a run works

1. **Browser.** Main starts Playwright's Chromium headless with `chromium.launchServer()` on `127.0.0.1`, and keeps its endpoint private. Each flow gets its own browser context, with the right session (or none), the variant's viewport, color scheme and locale, and `reducedMotion: 'reduce'`.
2. **Replay first.** For each flow, the app replays the saved recipe of each wanted screen, without Claude.
   - If every screen's recipe works, Claude is never called for that flow.
   - A step that fails marks that screen's recipe as broken.
3. **Claude for the rest.** One `claude -p` per flow that still has screens without a working recipe.
   - It runs in the app repo with the same safety settings as the scan: read-only tools, the deny rules plus the app's own data folder, `--setting-sources user`, `--no-session-persistence`.
   - On top of that, it gets the tool server through `--mcp-config` and `--strict-mcp-config`, and `--allowedTools` lists only the tool server's tools.
   - **The prompt gives:** the base address, the flow (name, start path, access), the screens it should reach (id, name, kind), any broken recipe as a hint, and the rules below.
   - **It never gives:** a password, a session or a cookie.
   - **Claude returns** a structured result: for each screen, `reached` (it called `capture`) or `couldnt` with a one-line reason.
4. **Recording.** The tool server records each action that worked. When Claude calls `capture(screenId)`, the actions since the flow's start become that screen's recipe.
5. **Timing.** The tool server takes the screenshot itself, for the default variant. For the other variants, the app replays the new recipe in a context of that variant's size, theme and language. If the replay fails for one variant (a menu that collapses on a phone), Claude is called for that variant only, and the recipe is saved for it.
6. **One run at a time.** A second **Take screenshots** while one runs is refused, the same way the scan refuses a second scan. Cancel stops Claude, closes the browser and keeps the screenshots already taken.

### The tool server

**Where it lives and how it starts**

- Its code is in `src/main/capture-tools/`. `claude` starts it with `node`, which runs the `.ts` file directly, as the main process does.
- It connects to the app's browser server, and gets everything it needs from environment variables set in the MCP config:
  - the browser endpoint;
  - the run's folder, where it writes the screenshots and the recorded steps;
  - the base address;
  - the session file's path, when the flow needs the login.
- Claude never sees these values. The session path stays out of the prompt, and Claude's own Read tool can't open the app's data folder.

**Tools** (names and exact arguments are the builder's call):

| Tool                  | What it does                                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `open(path)`          | Goes to a path on the base address.                                                                                   |
| `look()`              | The page's accessibility snapshot, with a ref for each element. The value of a password or code field is never in it. |
| `click(ref)`          | Clicks an element.                                                                                                    |
| `fill(ref, text)`     | Types into a field.                                                                                                   |
| `choose(ref, option)` | Picks an option in a select.                                                                                          |
| `press(key)`          | Presses one key: Enter, Escape, Tab or an arrow.                                                                      |
| `wait(text or ms)`    | Waits for some text, or up to 5 seconds.                                                                              |
| `back()`              | Goes back one page.                                                                                                   |
| `capture(screenId)`   | Takes the screenshot of the screen.                                                                                   |

**Guardrails, enforced in the tools.** A refusal is returned to Claude as a plain sentence, so it can try another way.

- **One host (Claude's call).**
  - The lock is on where the page goes, not on what it loads. A page-level navigation (top frame) to another origin is blocked and refused, and so are new windows. The base address is the project's test address.
  - Requests the page makes by itself (scripts, styles, images, and API calls to another host such as `api.<domain>`) go through. Claude has no tool that makes a request, so it can only reach another host by navigating, which is blocked. Blocking the app's own API calls would leave most screens empty.
- **No login.**
  - `fill` is refused on password and one-time-code fields. The app already detects them for the session check (`login-page.ts`).
  - `click` and `press Enter` are refused on a page that `isLoginPage` says is a login page.
- **Data changes (the developer's choice: block write requests).** When "Claude may submit forms" is off:
  - every request the page sends with POST, PUT, PATCH or DELETE is blocked, to any host. For GraphQL (a JSON body with a `query`), only operations that start with `mutation` are blocked;
  - the designer can allow specific paths per project (a list of path prefixes, such as `/api/search` or `/oauth/token`) for apps that read data through POST;
  - each blocked request is counted, and the run summary lists them by method and path ("Blocked 3 write requests: POST /api/offers ×2, DELETE /api/drafts/12"), so the designer can tell when a screen needs one allowed;
  - `click` on a submit button and `press Enter` in a form are refused too, with a refusal that says the designer can allow it per project.

  When the setting is on, nothing is blocked. The setting's text says to turn it on only for a test environment.

- **Session expired (Claude's call).**
  - In a flow that runs with the session, a navigation that ends on a login page, coming from a page that was not one, is a possible expiry. A page Claude asked to open (`open`) doesn't count when its path itself looks like a login page, so an in-app "Change password" page doesn't stop a run.
  - The app then checks the session the way the Log in card does. Only when that check also says the session is gone is it an expiry. Otherwise the step just fails, and Claude may try another way.
  - On a real expiry, every flow that needs the session stops with "Your login expired. Log in again, then take the rest." Flows that run without the session carry on. The app never logs in again by itself.
- **Step budget.** 40 actions per screen, and 10 minutes per flow. When one runs out, the screen is `couldnt` with "Took too many steps".
- **Never touched.** No downloads, no file pickers, no new windows. Pop-ups are closed. Browser dialogs (alert, confirm) are dismissed, and their text goes back to Claude.

### Recipes

**What a recipe is.** A recipe is a list of steps from the flow's start to one screen: `{ do, target?, value? }`.

- `do` is one of `open`, `click`, `fill`, `choose`, `press`, `wait`.
- `target` is a stable locator, not a ref. In order of preference: a test id, then a role with an accessible name, then visible text. Which locator it picks is the builder's call; it must replay on a fresh page.
- `value` holds the text typed into a field. It is never a password, since those fields are refused.

**The end check (Claude's call).** Each recipe also records what the screen looked like when Claude captured it:

- the final path, with path parameters as patterns;
- the HTTP status;
- the page's main heading or title.

A replay counts as reached only when:

- the path matches;
- the status is below 400;
- the page is not a login page;
- the heading matches.

Otherwise the recipe counts as broken and Claude is called. Replay never saves an error page or the wrong page as Taken. The end check is part of the recipe format from the first version, since that format is hard to change later.

**Where recipes are kept.** Recipes are stored per screen, with one recipe per variant only where the variant needed its own. They live in a new per-project file next to the flow list. Refresh never changes them. Deleting a screen keeps its recipe, in case it comes back.

**The designer can:**

- see a recipe as plain steps ("Click 'New offer'", "Type 'Test Company' into 'Company name'");
- clear it, so Claude reaches the screen afresh next time.

Editing single steps, and "Hint for Claude", come later.

### Variants (sizes, themes, languages)

**Per-project settings**, kept with the project:

- **Widths:** pick any of 1440, 1024, 768 and 390. The default is 1440.
- **Themes:** Light, Dark or both. The default is Light. They use the browser's color-scheme emulation. The setting says that apps with their own theme switch may ignore it.
- **Languages:** browser locales such as `en`, `hr`, `sl`. The default is the app's default (none set). They use Playwright's `locale` and `Accept-Language`. The setting says that apps that keep the language in the address or in a setting need the locale in the start path. That is something a later version can handle.

**Defaults and naming.** Every combination is taken. A run's default variant is the first width, the first theme and the first language. A variant is named like `1440-light-en`, without the parts that have only one value.

**Files.** Screenshots go to `<screenshot folder>/<flow id>/<NN>-<screen id>/<variant>.png`, where NN is the screen's place in the flow. The exact naming is the builder's call, as long as it is stable, so a new run replaces the same file.

### Hiding personal data

The rules are per project:

- **Built-in detectors**, each on by default:
  - emails;
  - IBANs;
  - phone numbers;
  - card numbers (16 digits that pass the Luhn check);
- **The designer's own CSS selectors**, for anything the detectors can't see: names, addresses, IDs.
- **Password and one-time-code fields** are always covered, whatever the settings.

**How it works:**

- Just before each screenshot, the tool server and the replay replace text that matches with a placeholder the same length (`••••`). They also replace input values and the text of matching selectors.
- They take the screenshot, then put the page back the way it was, so later steps work.

**What it covers (Claude's call):**

- text nodes, including open shadow roots and same-origin frames;
- input values;
- the `title`, `aria-label`, `placeholder` and `alt` attributes.

The phone detector is strict: an international `+` number, or a number starting with 0, with at least 9 digits and the usual separators. That way prices, dates and IDs aren't covered.

**What Claude reads is covered too (Claude's call).** The same text detectors run over the result of `look()` before Claude sees it. Claude may still type test data it chooses itself.

**Reporting:**

- Each capture records how many items each rule covered.
- A selector that matched nothing is listed in the run summary ("Rule '.client-name' matched nothing on 3 screens"), so a broken rule is never silent.
- The capture view can show the covered areas outlined, so the designer can check them.

### Capture record

For each screen and variant, the per-project capture record keeps:

- the file path;
- `takenAt`;
- the app repo commit (`git rev-parse HEAD` through `run()`, or null when there is no app repo);
- a SHA-256 of the PNG;
- the image size;
- the masking counts;
- the status.

It also keeps:

- the previous capture's record and image, for change detection. A variant's previous image is replaced only when that variant is captured again;
- per screen, the last attempt's outcome: reached, couldn't reach (with the reason), or recipe broke;
- the steps Claude tried, at most 60, with any refusals;
- whether blocked requests happened.

They survive a restart, so "Couldn't reach" can show its reason later.

### Showing pictures in the window

The window's CSP allows images only from the app itself and `data:`, and the project rules forbid building an `src` from data. So:

- main sends the PNG bytes through a bridge function;
- the window draws them onto a `<canvas>` with `createImageBitmap`.

The CSP doesn't change.

### Storage, bridge and checks

- **New store files**, written with `writeAtomic` and `createQueue`, are per project in `userData`:
  - recipes;
  - the capture record.
- **Project settings** gain `variants`, `masking`, `allowFormSubmit` and `allowedWritePaths`.
- A run is refused when the project has no app repo, and while a scan or a login window is running for any project. They are edited in the project form, in a new section "Screenshots".
- **New bridge functions:**
  - `startCapture(projectId, scope, variants)`:
    - `scope` is the whole project, flow ids, or a list of `{ flowId, screenId }`;
    - `variants` is this run's choice from the sheet, which is not saved to the project;
  - `cancelCapture()`;
  - `onCaptureState`;
  - `getCaptures(projectId)`;
  - `getCaptureImage(projectId, flowId, screenId, variant, which)`;
  - `clearRecipe(projectId, flowId, screenId)`.

  Main checks every value in `ipc-input.ts`.

- **Setup check:** none new. Chromium is already required for login.

## Tests (what proves it)

- **Tool server**, against the local login test site (`src/main/testing/login-site.ts`, extended with a few pages, a form and a link to another host):
  - each guardrail refuses;
  - `capture` writes a PNG and a recipe.
- **Replay** of a saved recipe on the test site, with no Claude.
- **A run** with a fake `claude` runner, the same way scan tests replace `runClaude`, which drives the tool server through a fixed script:
  - statuses;
  - the session expiring mid-run;
  - Cancel;
  - the step budget.
- **Masking:** each detector, the selectors, the restore after capture, and the "matched nothing" report.
- **Variants:** naming, file paths, and a replay per variant.
- **Window:** the run sheet, progress, the statuses, and the canvas viewer with a fake bridge.

## Left to the builder

- Exact tool names and arguments.
- The locator choice.
- File naming within the rules above.
- How the tool server speaks MCP. A small hand-written JSON-RPC server over stdio, or `@modelcontextprotocol/sdk` at an exact version with no install script; pick the smaller one that is correct.
- Prompt wording.
- Layout details, in the style of the existing project page.
