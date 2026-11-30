# Share a project

## Why

A project's setup takes work: the scan, then renaming, hiding and ordering flows and screens. Then come recipes, variants, masking rules and design links. Today each designer on the same client project does all of it again on their own Mac.

Sharing lets one designer pass the setup to a teammate in one click. The teammate imports it in one click. Each Mac keeps its own data: there is no shared database. A shared store with accounts, teams and roles may come later, and the bundle format here is meant to become its file format.

## Goals

- **Copy share code:** one click puts the whole setup on the clipboard as a short code, ready to paste into Slack.
- **Export file:** saves the same setup as readable JSON.
- **Import:** takes a file, a pasted code or JSON, or the clipboard in one click (**Paste from clipboard**).
  - It shows a preview of what's inside before saving anything.
  - For a project the designer already has, it offers **Update mine** (a review where they pick Mine or Theirs for each difference) or **Add as copy**.

## Non-goals

- Live sync, accounts, teams, roles or a server.
- Sharing screenshots. Images stay on each Mac, and later in Figma.

## Anti-goals

- **A secret leaves the Mac:** a session, a cookie, a password, the Figma token, or a local path.
- **An import changes the designer's work** without them choosing it.
- **An imported value gets into the app unchecked.**

## Approaches

**Building and reading the bundle**

- **A. All in main (chosen).** A new `src/main/share.ts` builds and reads the bundle, and checks every imported value as it checks window input. The clipboard is read and written with Electron's `clipboard` in main. The code is compressed with Node's built-in `zlib`.
- **B. Compress in the window.** Main must check everything anyway, and files go through main. Rejected.
- **C. A compression library** such as lz-string. A new dependency for a slightly shorter code. Rejected.

**"Update mine"**

- **A.** Works like Refresh.
- **B.** Replaces mine.
- **C.** Choose per item.

The developer chose **C** for "Update mine", and **B** (a short code on the clipboard, readable JSON in files).

## Design

### What travels

**In the bundle**

- **Project:** name, test address, Figma page, stacks, variants, masking rules, allowed write paths.
- **The flow list:** every flow and screen, including hidden ones, with their `files`, plus `sharedFiles`, `dismissed` and `resolved`, so the teammate's Refresh doesn't bring back what was dropped.
- **Recipes, including the test data Claude typed into fields, and design links.** Stored design comparisons don't travel: they belong to one Mac's screenshots.
- **The project id,** so a later import finds the same project.

**Never in the bundle**

- the session;
- the app repo, E2E repo and screenshot folder paths (they are paths on one Mac);
- screenshots and the capture record;
- the Figma token;
- duplicates still waiting for a decision (the teammate's next Refresh finds them again);
- "Claude may submit forms". Each designer decides that for themselves.

### Format

- **The bundle** is JSON: `{ format: 'flow-photographer', version: 1, exportedAt, project, flows, recipes, designLinks }`.
- **The share code** is `flowphoto:1:` followed by the gzipped bundle in base64url.
- **The exported file** is the bundle as indented JSON, named `<project name>.flowphoto.json` by default.
- **Import accepts both forms**, recognised by the prefix or by the `format` field:
  - a bundle with a newer `version` is refused with "This was shared from a newer Flow Photographer. Update the app, then import it again.";
  - text that isn't a share code or bundle is refused with "This isn't a Flow Photographer share."

### Sharing

**The menu.** The project header gets a **Share** menu with:

- **Copy share code.** One click; the menu closes. It shows "Share code copied. It holds the test address, the flow names and the test data in recipes: share it only inside the team."
  - **Long codes (Claude's call):** a code longer than 35,000 characters is still copied, with the note "This code is too long for one Slack message. Use Export file instead."
- **Export file…** opens the save dialog.

Both happen in main. The window only asks.

### Importing

**Starting an import**

- The sidebar gets **Import project** under the project list.
- It opens a modal with:
  - **Paste from clipboard** (main reads the clipboard; one click);
  - **Choose file…**;
  - a text area to paste into.

**Preview.** Main reads and checks the text and returns a preview:

- the project name;
- the test address's host;
- counts of flows, screens (hidden ones counted apart), recipes and design links;
- whether this Mac already has the project.

**A new project**

- **Import** creates it with the shared id. The screenshot folder gets the usual default, and the stack comes from the bundle.
- The app then opens the project and shows a one-time notice: "Add your app repo (Edit) to use Refresh, and log in to take screenshots."

**A project this Mac already has**

- **Add as copy** creates a new project with a new id and the name "<name> (copy)".
- **Update mine** opens the review.

### The review (Update mine)

**What's listed**

- Every difference between mine and theirs, grouped:
  - **Project settings:** each field that differs (name, test address, Figma page, variants, masking rules).
  - **Flows:** a flow only theirs has; a flow both have that differs (name, start, access, state); and inside it, each screen that differs or is only theirs.
  - **Recipes and design links:** per screen, where they differ or only theirs has one.
- Items only mine has are not listed, and stay as they are.

**How items are matched (Claude's call).**

- A flow is the same flow when it has the same id. Failing that, it's the same flow when it has the same start path (`flowKey`).
- A screen is the same screen when it has the same id within its flow. Failing that, it's the same screen when it has the same name, trimmed and in lower case (`screenKey`).
- An item matched by its key keeps my id. Their recipes and links are moved over to it.

**Not listed, merged by rule (Claude's call):**

- `dismissed` and `resolved` are joined (union), so neither side's dropped items come back.
- A flow's `files` and the project's `sharedFiles` keep mine when I have any, and take theirs when mine are empty.

**What each item shows**

- Mine and Theirs, side by side, as cards to pick from, in the style of the Duplicates modal.
- A recipe is shown as plain steps.

**Defaults**

- A difference defaults to **Mine**: the designer's own work wins unless they choose otherwise.
- An item only theirs has defaults to **Add**, with a toggle to skip it.

**Header, buttons and saving**

- A summary at the top: "12 differences · 5 new items".
- **Use theirs for all** and **Keep mine for all** shortcuts.
- **Apply** checks every choice first, then writes, keeping the existing stores' rules:
  - choosing their test address goes through the same save as Edit, so the session is cleared and the designer logs in again;
  - choosing their state for a flow sets `hiddenAt` as the editor does.
- **Cancel** changes nothing.

**Writing (Claude's call)**

- **New store entry points:** the stores get import methods that write a project with a given id and stacks, and a flow list with given ids, `hiddenAt`, `dismissed` and `resolved`. The editor's `saveEdits` can't do that.
  - These methods skip the repo and folder checks, since the paths don't travel.
  - They use the same write queues and the same field checks.
- **Order:**
  1. The flow list, recipes and design links are written first.
  2. The project is written last, since its entry is what makes the import show up.
- **Failures:**
  - If the project write fails, the files written for a new import are removed. For **Update mine**, the error names what was saved and what wasn't.
- **Names:**
  - An imported project whose name is already used by another project gets " (2)", " (3)" and so on, cut to fit `maxNameLength`.
  - **Add as copy** follows the same rule from "<name> (copy)".

### Checks on imported data

The text comes from someone else, so main treats it like any input from outside:

- **Size:** the text can be at most 2 MB, and the unpacked bundle at most 10 MB.
- **Allowed fields:** fields not in the format are dropped.
- **Field checks** are the same as `ipc-input.ts` and the stores: lengths, address rules, ids, the flow and screen caps, recipe step kinds and targets, masking selectors as plain strings, and design links as Figma links.
- **One error per problem.** A broken item fails the import with one clear message that names the item, never with a partial import.
- **Recipes** from a teammate replay under the same tool guardrails as the designer's own: one host, no login, no form submits unless the designer allows them.

### Bridge

- **Sharing:**
  - `copyShareCode(projectId)`;
  - `exportShareFile(projectId)`, which returns the saved path or null.
- **Import and preview:**
  - `readClipboardShare()`;
  - `pickShareFile()`;
  - `previewShare(text)`, which returns the preview or a plain error.
- **Saving:**
  - `importShare(text, mode: 'new' | 'copy')`;
  - `getShareDifferences(projectId, text)`;
  - `applyShareChoices(projectId, text, choices)`.

Main checks every value. The text crosses the bridge, but the bundle is parsed in main only.

## Order

Build this after the screenshots, keep-up-to-date and design-vs-build changes. Version 1 of the format then carries recipes, variants, masking rules and design links from the start, instead of a format change soon after.

## Tests (what proves it)

- **Round trip:** export, then import, gives the same project, flows, recipes and links. The share code and the JSON file give the same bundle.
- **Nothing private leaves:**
  - a project with a session, paths and a Figma token exports none of them;
  - a test searches the encoded text for each value.
- **Refusals:** a newer version, a wrong prefix, too big, a broken item, unknown fields dropped.
- **New vs existing:** a new id creates the project; an existing id offers both choices; **Add as copy** gets a new id and name.
- **Review:**
  - the differences are found per field, flow, screen, recipe and link;
  - the defaults are Mine and Add;
  - **Apply** writes exactly the choices;
  - a test address taken from theirs clears the session;
  - **Cancel** writes nothing.
- **Window:**
  - Share menu actions;
  - the import modal's three ways in;
  - the preview;
  - the review's cards and shortcuts;
  - with the fake bridge.

## Left to the builder

- Layout, in the style of the Duplicates modal.
- How differences are keyed internally.
- Message wording within the rules above.
