# Design vs build

## Why

Designers want to check that what was built matches what they designed. The app already has the built screen: its screenshot. If a screen is linked to its design frame in Figma, Claude can look at both and list where they differ, which makes design QA quick.

The developer asked that this stay quiet: it takes almost no room until the designer clicks something, and it never spends Claude tokens unless the designer asks.

This builds on "Take screenshots" (`2026-11-30-screenshots-design.md`), which keeps each screen's latest capture, and on its canvas image viewer.

## Goals

- **Link** a screen to its design frame by pasting the frame's Figma link.
- **Compare with design:** on request, Claude looks at the design frame through the designer's own Figma connector and at the screenshot, and lists the differences.
  - Each difference is marked on the screenshot as a numbered area, with a short note.
- **Keep the result:** opening it again later costs nothing until the screenshot or the link changes.
- **Stay quiet:**
  - a screen with no link shows nothing new;
  - a linked one shows one small icon;
  - the app never asks the designer to link frames, and never compares without being asked.

## Non-goals

- Pixel overlays (slider, difference image) of the design against the screenshot. The app never has the design's pixels: the connector shows the frame to Claude, not to the app. This was the trade-off the developer accepted by choosing the connector.
- Linking frames automatically, or Claude suggesting frames.
- Writing comments or issues to Figma.
- Uploading screenshots to Figma (step 6).

## Anti-goals

- **Pushy UI:** banners, empty "Link a frame" slots on every row, or nudges.
- **Spending tokens** without a click.
- **A comparison that can do more than read:** it must never change anything in Figma, the repo or the app.

## Approaches

How the app gets the design into the comparison:

|                                                           | How                                                                                                      | Trade-off                                                                                                                                                                    |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Figma's REST API with a personal access token**      | The app fetches the frame as a PNG.                                                                      | Exact pixels and overlays, no Claude tokens; one more secret to keep.                                                                                                        |
| **B. Claude's Figma connector (chosen by the developer)** | `claude -p` looks at the frame through the designer's own connector and compares it with the screenshot. | Nothing new to keep, and it uses the Figma access designers already have. Each comparison costs Claude tokens, and the result is a list of differences, not a pixel overlay. |
| **C. The designer drops an exported PNG**                 | Export the frame and drag it onto the screen.                                                            | Nothing to keep, but a manual step every time the design changes.                                                                                                            |

## Design

### Linking

- The screen row in the flow editor gets a **⋯** menu (new), with **Link design frame…**. It opens a small field for a Figma link.
- **Main checks the link.** It accepts:
  - `https://www.figma.com/design/<fileKey>/…?node-id=<id>`;
  - branch links (`/design/<fileKey>/branch/<branchKey>/…`), which use the branch key as the file key;
  - older `/file/` links.

  The `node-id` must be there, in `1-2` or `1:2` form. A link to a whole file or page is refused with "Link to a frame: right-click it in Figma, Copy link to selection." The checks reuse `isFigmaPage` in `projects.ts` where they can.

- **What's stored:** `{ fileKey, nodeId, url }`, kept on the screen in a new per-project file next to the recipes. Refresh never changes it.
- **Unlink design frame** removes the link and the stored comparison.

### Comparing

**Where it starts**

- A linked screen that has a capture shows a small "compare" icon at the end of its row, in the project list and in the editor. Nothing else changes on the row.
- Clicking the icon opens a modal, in the style of the Duplicates modal.
  - **With no stored comparison,** the modal shows the screenshot and one button: **Compare with design**, with the hint "Uses Claude tokens." Nothing runs until the click.
  - **With a stored comparison,** the modal shows it at once, with "Compared <time>" and **Compare again**.
  - **When the screenshot changed since then** (a new capture hash) or the link changed, it says "The screenshot changed since this comparison" next to **Compare again**.

**The run**

- One `claude -p`, cancellable, with a progress line ("Claude is comparing with the design…").
- **The screenshot used:** the capture of the default variant (first theme, first language) whose width is closest to the frame's width. When the frame's size isn't known yet, it uses the default variant.
- **The working folder** is a temporary folder holding only a copy of that PNG.
- **What Claude may use:**
  - only `Read` among the built-in tools, and only in that folder;
  - the Figma connector's read tools that look at a frame (its screenshot and metadata tools);
  - nothing else.
- **Settings:**
  - `--allowedTools` lists exactly those tools;
  - `--permission-mode dontAsk` refuses everything else;
  - `--setting-sources user` and `--no-session-persistence`, as the scan;
  - unlike the scan, it can't use `--strict-mcp-config`, since the Figma connector comes from the designer's Claude login.
- **The connector's tool names** are found once, from `claude mcp list` or the first run's error, and kept. The builder confirms the exact names against a real login.
- **The prompt gives** the file key, the node id and the screenshot's file name. It says to compare layout, spacing, text, colors and missing or extra elements, and to ignore the content of data (names, numbers) that is clearly test data.
- **Structured output:**
  - `summary`, one or two sentences;
  - `differences`, at most 20, each with:
    - `area`, `{ x, y, width, height }` in the screenshot's pixels;
    - `kind`: `layout`, `spacing`, `text`, `color`, `missing`, `extra` or `other`;
    - `note`, one sentence.
- **Errors**, in plain words:
  - the connector is missing or not signed in: "Connect Figma to Claude: claude.ai, Settings, Connectors";
  - the frame isn't found or the designer has no access: "Claude couldn't open this frame in Figma";
  - anything else: the last line of Claude's error, as the scan does.

**The result in the modal**

- The screenshot on the canvas, with each difference outlined and numbered.
- The list of notes beside it. Clicking a note scrolls to its area.
- **Open in Figma** (the stored https link, opened in the browser as today).
- With no differences: "No differences found."

### Storage, bridge and checks

- **Per-project "design links" file:**
  - maps a screen key to `{ fileKey, nodeId, url }`;
  - holds the last comparison: the result, the capture hash and variant it was made against, and the time.
- **Bridge functions:**
  - `linkDesign(projectId, flowId, screenId, url)`;
  - `unlinkDesign(projectId, flowId, screenId)`;
  - `getDesignReview(projectId, flowId, screenId)`;
  - `startDesignReview(projectId, flowId, screenId)`;
  - `cancelDesignReview()`;
  - `onDesignReviewState`.

  Main checks every value.

- **Setup check:** an optional item, "Figma connected to Claude", shown as a hint, never as a blocker.
- **No new dependency.**

## Tests (what proves it)

- **Link parsing:** design, branch and file links; both node-id forms; whole-file and non-Figma links refused.
- **The review run** with a fake `claude` runner, as in the scan tests:
  - the arguments carry only the allowed tools, `dontAsk` and the temp folder;
  - the prompt holds no path outside the temp folder, and no session;
  - the parsed result is kept with the capture hash;
  - errors map to the messages above;
  - Cancel works.
- **Stored result:** shown without a run; marked stale when the capture hash or the link changes.
- **Window:**
  - no icon without a link;
  - the icon with one;
  - the modal shows the button, not a run, when nothing is stored;
  - numbered areas and notes;
  - no "link" prompt anywhere outside the ⋯ menu.

## Left to the builder

- The modal's layout.
- How areas are drawn.
- Prompt wording.
- How the connector's tool names are found, within the rule that only its read tools are allowed.
