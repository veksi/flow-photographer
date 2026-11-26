# Step 2: Projects

Designers add a project once, edit it later, and log in to its test environment themselves in a browser window the app opens. The app notices when they are logged in, saves the session for later steps, and shows whether that session still works.

## Why

Every later step needs a project: its address, its code, where screenshots go, and a logged-in browser. Step 3 lists flows per project, step 4 has Claude click through with the saved session, step 5 runs e2e tests with it, step 6 uploads to Figma or a folder.

## Goals

- Add, edit and delete projects. Data stays on the designer's Mac.
- Log in by hand in a visible browser, with the app detecting when login is done. No "I'm logged in" press needed in the usual case.
- Show the session state: logged in (and since when), expired, never logged in, or address unreachable.
- Provide one "is this a login page" check that step 3 reuses to tell flows behind the login from public ones.

## Non-goals

- No automatic login. The app never stores, reads or types a password or one-time code. This was decided after weighing `.env` parsing and Keychain storage: the designer logging in themselves removes the whole question of secrets.
- No flows, screens, screenshots or Figma upload (steps 3 to 6).
- No sharing projects between designers.
- No test environments behind HTTP basic auth, and no logins that refuse automated browsers (Google sign-in, Okta or Microsoft device checks). None of the current projects need them; supporting basic auth would mean storing credentials again.
- No apps that keep their login only in sessionStorage. Playwright's saved session leaves sessionStorage out, so such apps show "Session expired". Documented in the README, not worked around.

## Anti-goals

- The app must never submit a login form. Some test accounts lock after 10 failed logins and are shared by a whole team; one bad retry loop would lock everyone out.
- The saved session must never reach Claude's context, a log, or a repo. Claude only ever gets the file's path (step 4).
- No client names, addresses or Figma links in this public repo, including tests and fixtures.

## Approaches considered

| Approach                                                                                                | Trade-off                                                                                                        | Decision   |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------- |
| A. Playwright opens a visible Chromium; the designer logs in; the app saves Playwright's `storageState` | Adds `playwright-core` and a ~150 MB Chromium download. The session is in the exact format steps 4 and 5 load.   | **Picked** |
| B. Login in an Electron window, then convert Electron's cookies and storage to Playwright's format      | No new dependency now, but the conversion is fiddly and misses IndexedDB. Playwright is needed in step 4 anyway. | Rejected   |
| C. Log in in the designer's own Chrome and import its cookies                                           | Needs a Keychain prompt and fragile cookie decryption.                                                           | Rejected   |

Automatic login (the app fills the form from `.env` values or Keychain secrets) was also considered and dropped; see Non-goals.

## Project settings

| Field                    | Required | Notes                                                                                                                                                                                                                                 |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name                     | Yes      | Shown in the sidebar. Unique per Mac.                                                                                                                                                                                                 |
| Test environment address | Yes      | `http` or `https` URL where the app under test runs. The login window opens here.                                                                                                                                                     |
| App repo                 | No       | Local folder, picked with the system folder dialog. Step 3 scans it.                                                                                                                                                                  |
| E2E repo                 | No       | Local folder, same picker. Step 5 uses it.                                                                                                                                                                                            |
| Figma page               | No       | A `https://www.figma.com/design/...` URL (with `node-id` for the page).                                                                                                                                                               |
| Screenshot folder        | No       | Used when there is no Figma page. Defaults to `~/Pictures/Flow Photographer/<project name>/`, with the name made safe for a folder name. Changeable with the folder dialog. Created only when the first screenshot is saved (step 6). |

The form shows the folder that will be used even before the designer changes it, so the default is visible. The default path is resolved and stored when the project is created, so renaming a project later does not move or orphan earlier screenshots (Claude's call).

Changing the test address to a different host deletes the saved session and shows "Not logged in", so one site's cookies never go to another (Claude's call).

Deleting a project asks for confirmation, removes it from the list and deletes its session file. It never touches the repos or the screenshot folder.

## Storage

- Projects: `app.getPath('userData')/projects.json` (`~/Library/Application Support/Flow Photographer/`). An array of projects with a `crypto.randomUUID()` id, written atomically (temp file, then rename).
- Sessions: `userData/sessions/<project id>.json`, Playwright `storageState` format, saved with `indexedDB: true`. The folder is created with mode `0700`, files with `0600`, written atomically. Not encrypted: it is outside every repo, and only the app and Playwright read it.
- Per project, `projects.json` keeps `session: { savedAt, origin }` or nothing. `origin` is the page origin seen when the login completed. No cookie values.

## Logging in

1. The designer presses **Log in** on a project.
2. The main process launches Chromium with `playwright-core` (`headless: false`, viewport 1440 x 900) and opens the test address.
3. The app polls the page every 500 ms. Login counts as done when all of these hold:
   1. The app has seen a login page in this window at least once. A public landing page with a "Sign in" link, or an app that opens login in a dialog, therefore never counts as logged in before the designer has actually reached the form (Claude's call).
   2. The page is on the test address's host (see "Same host" below). SSO pages on other domains do not count.
   3. The page is not a login page (see below).
   4. 2 and 3 hold continuously for 2 s, so redirects in the middle do not trigger it.
4. When done, the app saves `context.storageState({ indexedDB: true })` to the session file with the page's origin, closes the browser and shows "Logged in". The app keeps the latest state captured while polling, since it can't be read once the designer has closed the window.
5. While the window is open, the project shows "Waiting for you to log in in the browser window" with an **I'm logged in** link (for apps the check misses) and **Cancel**.
6. If the designer closes the window, the app checks the last page it saw against the same rules. If they pass, it saves; otherwise it shows "Not logged in".
7. After 10 minutes with no login, the app closes the window and shows "Login timed out".

Only one login window at a time across all projects, and a project's session check never runs while its login window is open.

### Same host

The typed address often redirects (`http` to `https`, adding `www.`). A page counts as on the test address when its host equals the typed host, ignoring the scheme and a leading `www.` (Claude's call). Once a login completes, its stored `origin` is what session checks compare against.

**Log out** deletes the session file and clears `session`.

### "Is this a login page"

A page is a login page when any of these is true:

- It has a visible password field (`input[type=password]`).
- It has a visible one-time-code field: `autocomplete="one-time-code"`, or a short numeric input (`inputmode="numeric"` or `type="number"`, `maxlength` 4 to 8) on a page with few other inputs, or 4 to 8 one-character boxes (one per digit).
- Its URL path matches `login`, `signin`, `sign-in`, `auth`, `otp`, `sso`, `2fa`, `mfa` or `two-factor` as a path segment, in the path or in a hash route (`#/login`).
- It is not on the test address's host (see "Same host").

This check is one function used by the login window, the session check and, in step 3, the logged-in/logged-out detection for flows. The DOM part runs in the page; the URL part is a pure function with unit tests.

## Session check

`checkSession(project, { withSession })` launches headless Chromium, with the session file when `withSession` is true and a clean context otherwise, opens the test address, waits for the load event plus up to 5 s for the network to settle (15 s cap), and applies the login-page check. It never types or clicks.

When the result is `logged-in`, the check saves the context's state back to the session file, since apps may refresh cookies or tokens on load and the old file could stop working (Claude's call).

Certificate errors are reported as `unreachable` with the error text; they are never ignored. The `unreachable` message says the address may need VPN.

Results:

| State         | Meaning                                  | Shown as                                                 |
| ------------- | ---------------------------------------- | -------------------------------------------------------- |
| `logged-in`   | Session loaded, page is not a login page | "Logged in · saved 2 h ago"                              |
| `expired`     | Session loaded, landed on a login page   | "Session expired" + **Log in again**                     |
| `none`        | No session file                          | "Not logged in" + **Log in**                             |
| `unreachable` | Navigation failed or timed out           | "Can't reach the address" + the error, + **Check again** |

The check runs when a project is opened and when **Check again** is pressed, not on a timer. With `withSession: false` it answers "public or behind the login" for a URL; step 2 builds this, step 3 uses it.

## Chromium

`playwright-core` is added at an exact version at least 7 days old (1.65.1 at the time of writing) with `pnpm add -D`. It has no install script. The setup check gets a fifth item, "Browser for logging in", that looks for Playwright's Chromium (`chromium.executablePath()` exists). Its fix is an **Install** button that runs the package's own CLI (`playwright-core install chromium`) through `run()` with a long timeout and shows progress text. It is not run automatically on first start.

## Window

- The sidebar lists projects, newest first, with a status dot per project (logged in, expired, not logged in). **Add project** opens the form.
- Selecting a project shows its settings (read-only, with **Edit**) and a Login card with the state, **Log in** / **Log in again** / **Log out** / **Check again**.
- The setup check stays reachable from a **Setup** item at the bottom of the sidebar. It is the start view when no project exists or something is missing.
- Values are set with `textContent` only.

## Bridge and main process

New named functions in `preload.cjs`, each a single `ipcRenderer.invoke`: `listProjects`, `saveProject`, `deleteProject`, `pickFolder`, `startLogin`, `confirmLogin`, `cancelLogin`, `logout`, `checkSession`, `installBrowser`. Login progress reaches the window through one listener, `onLoginState(callback)`.

The main process validates everything it receives: field types and lengths, URL schemes (`http`/`https` for the test address, the Figma host for the Figma page), and that folder paths are absolute and exist. The window never passes a file path that the main process then reads or deletes without that check; session paths are built from the project id only.

New modules in `src/main/`: `projects.js` (storage and validation), `login.js` (login window, detection, session check), `login-page.js` (the URL part of the login-page check, pure).

## Rules and docs to update

- `CLAUDE.md`: replace the Keychain rule with: the app never stores, reads or types passwords or one-time codes; designers log in themselves. Session files are never logged, printed or read by Claude; Claude gets only their path.
- `README.md`: the Chromium install, where projects and sessions live, logging in, and the limits (no basic auth, no sessionStorage-only logins, no Google sign-in).

## Tests and checks

- Unit tests with the built-in `node:test` (no new dependency), `pnpm test`: project validation and the URL part of the login-page check.
- `pnpm typecheck` and `pnpm format:check` pass.
- The window is checked with `FLOW_SNAPSHOT` for: no projects, a project form, a project with each session state.
- Logging in is tried by hand once against a public test site with a login form.

## Left to the builder

- Exact layout and copy of the form and the project view, within the existing styles.
- How the session check's result is cached in memory while the app runs.
- Error text wording.
