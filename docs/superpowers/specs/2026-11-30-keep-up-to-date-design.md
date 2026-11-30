# Keep screenshots up to date: what changed, and what is outdated

## Why

A designer comes back to a project after a few weeks. Two questions matter:

- **What changed since the last screenshots?** Change detection answers this after a run.
- **Which screenshots no longer match the code?** Outdated screens answer this before a run, without taking anything.

Together they let the designer re-take only what matters.

This builds on "Take screenshots" (`2026-11-30-screenshots-design.md`). That design adds the capture record, with each capture's commit and image hash, and keeps the previous capture's image.

## Goals

- After each capture, compare it with the previous one and mark the screen **Changed** or **Same**, at no token cost.
- Show **Before / after** for a changed screen. It opens only when the designer clicks.
- An optional **Explain changes**, off by default, where Claude writes one line per changed screen. It costs tokens, so the designer turns it on per run.
- Mark screens **Outdated** when files behind their flow changed in the app repo since the screenshot. One button re-takes only those.

## Non-goals

- Uploading only the changed frames to Figma. Figma upload comes later; it will use the same Changed status.
- A full history of every capture. Only the previous one is kept.
- Watching the repo in the background. The check runs on Refresh, on opening the project, and after a run.

## Anti-goals

- **An outdated mark on a changed screen goes missing.** That is worse than an extra mark: when in doubt, mark it, or say "Can't tell".
- **Spending tokens without being asked.**

## Approaches

**Change detection**

- **A. Pixel comparison on the Mac (chosen).**
  - Uses `pixelmatch` and `pngjs`, which are small, have no install script, and carry ISC and MIT licences.
  - It's free and fast. Claude is used only for the optional explanation.
- **B. Claude compares every screen.** It spends tokens on every run. Rejected: the developer wants no token cost by default.

**Outdated screens**

- **A. The scan lists the source files behind each flow; the app compares commits with git (chosen).** It reuses the scan, and `git diff` costs nothing.
- **B. Ask Claude on each Refresh which flows a change touched.** It costs tokens every time. Rejected.

The developer handed over the how; both are Claude's calls.

## Design

### Change detection

**How a capture is compared**

- After each capture, the app compares the new PNG with the previous one for the same screen and variant:
  - **same hash** means **Same**;
  - **different hash** means the app runs `pixelmatch` with its default threshold.
- When the previous image has another size, the screen is **Changed** ("Size changed: 1440×2100 → 1440×2380"), and no pixel diff is made.
- The changed share is recorded: changed pixels divided by all pixels.
  - Under 0.1% counts as **Same**. That covers anti-aliasing and blinking cursors.
  - Above it counts as **Changed** with the percentage.
- The comparison writes a diff image (changed pixels in the accent color over a faded copy) next to the capture.
- **The first capture** of a screen has nothing to compare with, and shows **New**.

**In the window**

- **Rows:** a changed screen's row shows a small **Changed · 4%** pill. Nothing else is added to the row.
- **Run summary:** "14 screens taken: 3 changed, 1 new."
- **Before / after viewer.** Clicking the pill opens a modal with three views:
  - **Side by side**, with synced scrolling;
  - **Slider**: one image over the other, with a handle;
  - **Difference**: the diff image.

  Images are drawn on `<canvas>`, as in the screenshots design.

### Explain changes (optional)

**Turning it on**

- The run sheet gets a checkbox: **Explain changes with Claude**.
- It is off by default, and its hint reads: "Uses Claude tokens: one short look per changed screen."
- The choice is not remembered between runs, so it is never on by accident.

**What happens when it's on**

- After the run, the app runs one `claude -p` for all changed screens:
  - read-only tools, the same deny rules and `--setting-sources user` as the scan;
  - the working folder is a temporary folder holding only copies of each before and after PNG;
  - structured output: one line per screen, such as "The total moved below the table; a 'Discount' row is new."
  - **Which images (Claude's call):**
    - only the default variant's before and after images go to Claude;
    - at most 20 changed screens per run, the most changed first;
    - the rest show "Not explained (limit of 20 per run)".
- The line shows under the pill and in the viewer.
- A failure leaves the pills as they are, and says "Couldn't explain the changes."

### Outdated screens

**What the scan returns**

- The scan schema gains `files` per flow: up to 30 repo-relative paths of the source files the flow's screens come from (pages, components, route config, guards).
- The prompt asks for them.
- On Refresh, the merge updates `files` on existing flows too. They are not something the designer edits, so that doesn't break "Refresh only adds". This is a deliberate exception, and it is written down in `merge-scan.ts`.

  **Edge cases (Claude's call):**
  - It updates only active flows that the scan returned with a non-empty list.
  - An empty or missing list keeps the old one.
  - Hidden flows and a failed scan change nothing.

**Shared files (Claude's call).** The scan also returns `sharedFiles` for the whole project: up to 30 paths that change every screen, such as global styles, the theme, translation files, the main layout and `package.json`. A change to one of them marks every captured screen **Maybe outdated**.

The mark is best-effort: Claude lists the files, so a change deep in an import chain can be missed. The window says so in the pill's tooltip.

**Which commit to compare (Claude's call).**

- The test environment runs what is pushed, not the designer's local checkout, which may be weeks behind.
- So, before the check, the app runs `git fetch --quiet` in the app repo, with `GIT_TERMINAL_PROMPT=0` so it never waits for a password. It never changes the working tree or local branches.
- It then compares against the upstream of the repo's current branch (`@{upstream}`), or against `HEAD` when there is no upstream.
- The capture record's commit is that same ref's commit, taken at the start of the run.
- A failed fetch (offline, no access) compares against the last fetched upstream, and the window says "Couldn't fetch the app repo; using what was fetched last."

**Working out what's outdated**

- For each screen with a capture, the app runs `git diff --name-only <capture commit> <compared commit>` in the app repo (through `run()`, with arguments as an array), once per distinct commit.
- The screen is **Outdated** when any of its flow's `files` is in that list, and **Maybe outdated** when only `sharedFiles` are.
- When variants were taken at different commits, the oldest one counts.
- **Can't tell** when:
  - the commit is no longer in the repo (a rebase or a fresh clone);
  - the flow has no `files` (scanned before this change, or added by the designer, until a Refresh lists them);
  - git fails.
- A screen with no capture, or whose last attempt was "Couldn't reach", gets no mark.
- Uncommitted changes are left out.

**When the check runs**

- on opening a project page;
- after a Refresh;
- after a run.

It never runs in the background.

**In the window**

- Rows get an **Outdated** pill, or **Can't tell** in muted text.
- When anything is outdated, the project header shows **Re-take outdated (N)**.
  - It opens the run sheet with exactly those screens chosen (Outdated and Maybe outdated), as a `{ flowId, screenId }` list, with all of the project's variants.
  - It shows as a quiet secondary button, and is hidden when N is 0.

### Storage, bridge and checks

- **The capture record** (screenshots design) gains, per capture:
  - `compare: { result: 'new' | 'same' | 'changed', changedShare: number | null, sizeChanged: boolean, explanation: string | null }`;
  - the diff image path.
- **`Flow`** gains `files: string[]`. It is empty when unknown. **`FlowList`** gains `sharedFiles: string[]`.
- **New bridge functions:**
  - `getOutdated(projectId)` returns screen keys, each with `outdated | cant-tell | fresh`;
  - `getCaptureImage` accepts `which: 'current' | 'previous' | 'diff'`.

  `startCapture` gains `explain: boolean`.

- **Dependencies:** `pixelmatch` and `pngjs`, exact versions at least 7 days old, added with `pnpm add -D`.

## Tests (what proves it)

- **Comparison:**
  - same image is Same;
  - one changed region gives Changed with the right share;
  - under 0.1% is Same;
  - a size change is reported;
  - the first capture is New.
- **Outdated**, on a throwaway git repo, as in the updater tests:
  - a change to a listed file marks the screen;
  - a change elsewhere doesn't;
  - an unknown commit gives Can't tell;
  - an empty `files` gives Can't tell.
- **Merge:** Refresh updates `files` on an existing flow and changes nothing else.
- **Explain:**
  - the fake runner receives only the temp folder;
  - off by default;
  - a failure keeps the pills.
- **Window:** the pills, the viewer's three views, and **Re-take outdated** choosing the right screens.

## Left to the builder

- The diff image's look.
- The viewer's layout, in the style of the Duplicates modal.
- Prompt wording.
- Whether the outdated check caches its result per commit.
