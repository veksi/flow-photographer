# Screenshots in Figma

## Why

The app's promise is screenshots of a project's screens in Figma, where the team already works. Today a capture run saves them to a folder on one Mac, and the project's Figma page link is stored and checked but never used. This is step 6 of the app plan (<https://claude.ai/artifact/17qwQ63SaDznd5HocUEmxd>); the projects, screenshots and design-vs-build specs left it out each time.

The plan says that after **Take screenshots** "nothing else is needed from the designer". The developer kept that: the pictures are on the Figma page when the run ends, with no Figma open and no plugin to run.

The developer also wants each screenshot next to its design frame when the screen has one, so differences show on the canvas, and the existing comparison one click away after that.

This builds on "Take screenshots" (`2026-11-30-screenshots-design.md`), "Design vs build" (`2026-11-30-design-vs-build-design.md`) and "Claude models and usage" (`2026-12-03-claude-usage-design.md`).

## Goals

- **Place on the Figma page:** when a capture run ends and the project has a Figma page, the app places the run's screenshots there by itself, through the designer's own Figma connector.
  - One section per flow, named after the flow.
  - In it, one row per screen in flow order, one frame per variant in the project's variant order.
- **Keep links working:** a screenshot taken again replaces the picture inside its existing frame. The frame keeps its id, its place and anything the designer did to it.
- **Open in Figma:** each placed screen gets a link to its frame in the app.
- **Side by side:** a screen linked to a design frame in the same Figma file gets its compared variant (the one the comparison uses) placed right of the design frame, not in the section.
- **Compare after placing:** when placing ends, the run's summary offers **Compare linked screens (N)**, which runs the existing comparison for each linked screen the run placed. Only on a click.
- **Usage:** placing is its own Claude job with its own model, effort, live meter, warnings, stop and rows on the Usage page.

## Non-goals

- A Figma plugin. Considered and dropped by the developer: it costs no tokens, but the designer would have to open Figma and run it after every run.
- Writing into any Figma file other than the project's Figma page's file. A design frame in another file gets no side-by-side.
- Deleting or moving frames. A screen deleted in the app keeps its frame in Figma; a frame the designer moved stays where it is.
- Placing in Figma by hand from a button, or from runs taken before this version. A later run places every screen whose current screenshot was never placed (below), which covers older captures.
- Comparison notes or comments written into Figma.
- Carrying frame ids in a share. Each Mac keeps its own; frame names keep a second Mac from making duplicates (below).
- Uploading the difference images or previous screenshots.

## Anti-goals

- Claude changing anything in the file beyond the frames and sections the app names. Claude never writes its own Figma code.
- Screenshot pixels passing through Claude. They would cost tokens per image and give Claude data it doesn't need.
- The app posting a screenshot to an address Claude typed. Upload addresses come from the connector's answer, never from Claude's text.
- A failed or skipped placement losing a screenshot or failing the capture run. The folder stays the record.
- A placement that spends tokens without the designer having started a capture run, or a comparison without a click.

## Approaches

1. **Claude with the connector, running the app's own script** (chosen). The app writes the Figma code; Claude only calls the connector's edit tool with a batch name, which a check swaps for the app's code, and asks the upload tool for upload addresses; the app sends the PNGs. Any other edit-tool call is rejected. Cheap (a small model is enough, and no image tokens), the same result every time, and a screen name from a scanned repo can't steer Claude. Costs: we write and keep the placement code.
2. **Claude with the connector, given the goal.** Less code for us, but more tokens on every run, results that vary, and the edit tool open to whatever Claude writes. Dropped for the risk.
3. **A Figma plugin of our own,** talking to the app over a local connection or reading the screenshot folder. No tokens and no Claude write access, but the designer runs it in Figma after every run. Dropped by the developer.

The Figma REST API can't create frames or set image fills, so there is no way without Claude or a plugin.

## Design

### What the connector offers

Checked against the claude.ai Figma connector's tool list on 2026-12-03:

- `use_figma` runs JavaScript with the Figma Plugin API in a file (`fileKey`, `code` up to 50,000 characters, `description`). It must not use `loadAllPagesAsync`, `setPluginData` or `createImageAsync`; pages change with `await figma.setCurrentPageAsync(page)`.
- `upload_assets` returns up to 60 single-use upload addresses per call. Raw PNG bytes are POSTed to each with `Content-Type: image/png`. With `nodeIds` (one per address, same order), each image becomes the fill of that existing node; `scaleMode` defaults to `FILL`. Max 10 MB per image.
- `create_session` opens the file first; Figma asks for it even for reading, and the comparison already uses it. Its id goes on every later call.

### A placement, step by step

A placement is one `claude -p` run, started by main when a capture run ends, for one project.

1. **What to place.** Only screens in the capture run's own scope (the project, the flow or the one screen it was started for), and of those, each variant whose current capture's `sha256` differs from what was last placed for it, or was never placed. That is the run's new and changed screenshots, plus, within the same scope, any whose earlier placement failed or was cancelled. A one-screen run never places the rest of the project. Nothing to place: no run.
2. **Before starting,** skip with one line in the run summary, and no Claude call, when:
   - the project has no Figma page: nothing is said;
   - the Figma connector isn't connected (the setup check's `checkFigma`): "Not placed in Figma: connect Figma to Claude (claude.ai, Settings, Connectors).";
   - the run was cancelled, stopped or hit the plan limit: nothing is placed, and the next run picks the screens up.
3. **Frames.** Claude calls `create_session`, then `use_figma` for the batch; the check puts the app's script and its data (below) in the call. The script finds or makes each flow's section and each frame, sizes each frame to its screenshot, and returns, per screen and variant, the frame id it used. Main saves these ids at once, so a later failure doesn't lead to duplicate frames.
4. **Pictures.** Claude calls `upload_assets` with the project's `fileKey`, `count` and the frame ids as `nodeIds`, at most 60 per call. Main reads the upload addresses from the connector's tool result in the stream, checks each (https, on the host the builder pins, see "Left to the builder"), and POSTs each PNG from the screenshot folder. Claude never sees the bytes or sends them.
5. **Done.** Main records, per screen and variant, the frame id, the placed `sha256` and the time. The summary says "Placed 12 screenshots in Figma." with **Open page**, and **Compare linked screens (N)** when N > 0.

A placement is one `claude -p` run, however many batches it has, so it is one row on the Usage page (my call). A run with more than 60 pictures, or a script longer than the code limit, is split into batches by flow, each a `use_figma` call followed by its `upload_assets` call. Every batch's script is built before the run starts: a batch never depends on ids another batch returns, because each flow has its own section. Batches go in flow order, so a cancel leaves whole flows placed where it can.

The `sha256` recorded is that of the bytes main read and posted, hashed as it reads them, never the file's later state.

**While placing (my call):** placing is part of the capture run. The run's lock is held until placing ends, so no other capture starts meanwhile, and **Compare linked screens** appears only once placing has ended. Cancel during placing stops placing only.

### The app's script

The script is a fixed string in the app's code. The run's data goes in as one JSON literal at its top: page id, flows (id, name, section frame id if known), screens (id, name, position, variant names, sizes, known frame ids, design frame id when in this file). No text from the data is ever joined into the code outside that literal, which is built with `JSON.stringify`.

The script:

- goes to the project's page with `setCurrentPageAsync`. A Figma page link whose `node-id` names a node inside a page uses that node's page.
- for each flow: uses the section with the known id if it still exists on the page; otherwise the section named after the flow; otherwise makes one, below the lowest section the app made.
- for each frame: uses the known id if that node still exists in the file and is a frame; otherwise a frame of the same name in the section (or next to the design frame); otherwise makes one, named `NN Screen name · variant` (`NN` as in the screenshot folder), at the next free place in the screen's row.
- sizes a frame it made to its screenshot in pixels (captures are 1x: no device scale is set, so a 1440 wide screenshot makes a 1440 wide frame, the same scale as design frames). A frame that already existed keeps its size and place; the fill's `FILL` mode covers a changed height.
- puts a side-by-side frame it makes right of the design frame, top-aligned, with a fixed gap, in the design frame's parent. Side-by-side only decides where a frame is first made (my call): relinking or unlinking the design later moves nothing, and the screen keeps its one frame per variant wherever it is. A screen first placed before it had a design link stays in its section.
- returns the ids it used, and for each flow whether it made, found or reused the section.

It never deletes, moves or renames a node it didn't make in this script call.

### Holding Claude to the script

- **Tools:** `--allowedTools` names only the connector's `create_session`, `use_figma` and `upload_assets`, found the way the comparison finds its Figma tools (`figma-tools.ts`). Every other connector tool, every other MCP server and all built-in tools are denied. Claude has no Read, Bash or file access at all.
- **Settings:** `--setting-sources user`, as every headless run, so no project hooks or settings load. The designer's own allow rules are denied again, as for the comparison.
- **A check before each call** (a `PreToolUse` hook in the `--settings` the app passes). Claude never types the script (builder check, my call): it calls `use_figma` with the project's `fileKey` and the batch's name (`flow-photographer batch 2`) as `code`, and the hook puts the batch's real script in its place (`updatedInput`). A call with any other `code` or `fileKey` is denied. `upload_assets` is allowed only when `fileKey` is the project's and its `nodeIds` are exactly the ids the latest `use_figma` result returned for that batch; the hook reads that result itself from the run's transcript (`transcript_path` in its input), so it never waits on main. Anything else is denied, and the placement fails with "Claude tried a Figma call the app didn't plan; nothing more was placed." The hook runs a script from the app's own folder, gets the batch scripts from a temporary folder only main writes, and never reads the session folder.
- **Prompt:** says what to call, in which order, with which values: the file key, the batch names and how many pictures each batch has. Screen and flow names stay out of it; they reach Figma only inside the scripts' JSON. No password, session or cookie ever goes in it.

### Usage and settings

- A new Claude job `figma` ("Place in Figma" in Settings, "Figma" on the Usage page), default model Haiku and low effort. `claudeJobs` and `runJobs` gain it; settings files without it read the default.
- It is a run of its own, so the live meter, the run warning (with Cancel), the stop at the stop percent and the plan limit all apply, through the existing usage hub. Its Cancel stops the placement only; screenshots taken stay.
- The usage log line names the project, as for other runs.

### Storage

- `<userData>/figma/<project id>.json`: per screen id and variant name, `{ fileKey, nodeId, sha256, at }`, plus per flow id the section's `nodeId`. Written atomically through the existing storage queue. Never shared. A frame whose `fileKey` isn't the project's current Figma file is ignored, so changing the Figma page starts fresh.
- Screenshots still go to the screenshot folder, Figma page or not: change detection and outdated screens compare those files. This replaces the projects spec's "used when there is no Figma page".

### Window

- **Capture status:** after the screenshots, a step "Placing in Figma" with its progress (placed of total), the usage meter and Cancel.
- **Run summary:** one line: "Placed 12 screenshots in Figma.", "Placed 10 of 12 in Figma: <reason>." or the skip line. **Open page** and **Compare linked screens (N)** sit with it.
- **Flow editor:** a placed screen's ⋯ menu gets **Open in Figma**, beside the design link items. The screenshot viewer shows it too.
- **Open in Figma** opens the screen's stored frame for that variant; the compared variant's frame from the screen's menu.
- **Compare linked screens (N):** N is the screens with a design link that this placement placed. It runs the existing comparison for each, one after another, each as its own review run with the review's model; Cancel stops the rest. Results show where comparisons show today.
- Links open through a named bridge function: the window sends a screen id and variant, main builds the `https://www.figma.com/design/<fileKey>/?node-id=<id>` link from what it stored and opens it. The window never builds or passes the address.

### Bridge and checks

- New: `getFigmaFrames(projectId)`, `openFigmaFrame(projectId, screenId, variant)`, `openFigmaPage(projectId)`, `cancelFigmaPlacement(projectId)`, `compareLinked(projectId, screenIds)`, and placement events on the capture state channel or one of their own (builder's call).
- Main checks every value: known project, screen ids that exist in its flows, variant names of the project.
- Main validates what comes back from the script: ids in Figma's `123:456` form, one per requested screen and variant, nothing it didn't ask for; anything else fails the placement.

### Failures (my calls, from the builder check)

The whole placement fails, with the reason shortened, and the summary says so; screenshots and the capture run stand:

- no edit access to the file, the page gone, `create_session` failing;
- a script that throws, or returns ids that don't match what was asked;
- a call the hook denied.

One screen is left out with a reason, and the rest are placed ("Placed 10 of 12 in Figma."), left for the next run in scope:

- a screenshot over 10 MB;
- `upload_assets` returning fewer addresses than asked, or an entry without its target node;
- a POST that fails twice (it is retried once).

A known id that now points at something other than a frame is treated as gone: the script makes a new frame.

## Tests (what proves it)

- Main, with a fake `claude` and a fake upload server, from hand-written stream fixtures (never real connector output):
  - what to place: changed, new, previously failed, unchanged skipped, inactive flows skipped;
  - skips: no Figma page, no connector, cancelled or stopped run;
  - frame ids saved right after the script, before uploads;
  - upload addresses taken from the tool result, not Claude's text; an address on another host is never posted to;
  - the PreToolUse check: a batch name swapped for its script; any other code, another file key, node ids other than the batch's each denied;
  - batches of 60 and the code limit; a cancel between batches;
  - a failed POST retried once, then left for next time;
  - usage: the job's meter, warning, stop and log line.
- The script, run against a small fake of the Figma Plugin API: makes sections and frames on an empty page; reuses by id, then by name; never touches other nodes; side-by-side placement; a moved frame keeps its place; a deleted frame made again.
- The hook script: allow and deny cases from its stdin.
- Window: the placing step with meter and Cancel; summary lines; Open in Figma in the menu and viewer; Compare linked screens runs one review per screen and stops on Cancel.
- Bridge: every new input checked.

## Left to the builder

- **Before building, a probe on a test file:** the upload addresses' host (to pin), what `upload_assets` answers, how the stream shows MCP tool results, and that a `PreToolUse` hook in `--settings` runs with `--setting-sources user`, can deny an MCP call, can replace its input (`updatedInput`), and can read the transcript. If the hook can't hold Claude to the script, or can't replace the code, stop and ask: the design depends on it. Keep the probe's output out of the repo.
- How the fake of the Plugin API is kept honest (a small subset, typed against Figma's documented API).
- Spacing, frame label style, section placement on a page with other content.
- Whether placement events share the capture channel.
- The exact wording of failure reasons, short and plain like the app's other run messages.
- The README section "Screenshots in Figma": what is placed where, the connector requirement, what Claude may do in the file, that frames are never deleted.
