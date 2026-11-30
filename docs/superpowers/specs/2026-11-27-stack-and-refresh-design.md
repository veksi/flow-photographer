# Detect a project's stack, and make Refresh only add

## Why

Flow Photographer should work on any client project, whatever it is built with. The app works out the project's frontend stack from the app repo by itself, shows it as a tag, and tells the scan where that stack keeps its routes. Today the scan reads any code but has no hint, so on a large Angular or Next repo Claude first spends time finding the routing.

The developer also wants Refresh to be safe for the designer's work. After a scan, the designer edits the list: renames flows and screens, deletes flows or screens that were found by mistake, and may set some flows aside. A later Refresh must never undo that. It may only add what is new.

## Goals

- Detect React, Next, Angular, Vue and Nuxt from the app repo, with no input from the designer.
- Show the result as a tag on the project page.
- Give the scan stack-specific hints about where routes, pages and guards live.
- Refresh (and every scan after the first) only adds new flows and new screens. It never renames, reorders, re-adds or otherwise changes what is already in the list.
- The designer can ignore or delete a flow, and delete a screen. Both are hidden by default, and can be shown and brought back.

## Non-goals

- No route parser of our own. Claude still reads the code and decides the flows.
- No automatic re-checks (on open, list or start). No manual override of the stack, and no framework versions in the tag. Both can come later.
- No other stacks (Svelte, Remix, plain HTML). They show as "Not detected", and the scan runs as it does today.

## Anti-goals

- A Refresh that brings back a flow or screen the designer deleted, or changes a name, order or setting the designer sees today. That is the failure this change exists to prevent.

- Detection must never read `.env` files or anything other than `package.json` files, and must never block or break the project list. A missing, unreadable or broken `package.json` means "not detected", never an error.

## Approaches

- **A. Tag plus stack-specific hints in the scan prompt (chosen).** Cheap, reuses the scan, and still works on unusual setups because Claude reads the code.
- **B. Our own route reader per stack.** Exact routes for standard setups, but much more code, and it breaks on custom routing. Rejected.

The developer chose A.

## Design

- **Detection** (`src/main/stack.ts`): `detectStacks(appRepo: string): Promise<Stack[]>`, where `Stack = 'next' | 'nuxt' | 'react' | 'angular' | 'vue'`.
  - Reads `package.json` at the repo root. If that has no match, it also reads `package.json` one level down in `apps/*`, `packages/*`, `frontend`, `web` and `client`, for monorepos. It never enters `node_modules`.
  - Looks at `dependencies` and `devDependencies`. `next` → next, else `react` → react; `nuxt` → nuxt, else `vue` → vue; `@angular/core` → angular.
  - Returns the distinct stacks found, in a fixed order (next, nuxt, react, angular, vue). For example, a monorepo with a Next site and an Angular admin returns both.
- **Stored, not checked automatically (developer's call).** A project changing its framework is very rare, so the result is saved on the project in `projects.json` and only re-checked when the designer asks for it:
  - **On save:** detection runs when a project is saved with an app repo that is new or changed. Clearing the app repo clears the stacks.
  - **Refresh:** the project header's "Scan again" button becomes **Refresh**. It first checks the stack again and saves it, then runs the scan as today, with the fresh stack in the prompt. The first scan of a project ("Scan project") does the same. The scan events gain a first state, `detecting` ("Checking the stack…"), before `scanning`.
  - Nothing else runs detection: opening a project, listing projects or starting the app never does.
  - Projects saved before this change have no stacks yet. They show "Not checked yet" until the next Refresh, scan or save with a repo change.
- **Types:** `Project` gets `stacks: Stack[] | null` in `src/shared/types.ts`, where null means not checked yet. The store reads old files without the field as null. `ProjectInput` doesn't change: main refuses `stacks` from the window, as it refuses any field the form doesn't have, and only detection writes it, through a store method `setStacks(id, stacks)` that goes through the same write queue.
- **Window** (the look follows the design canvas, "B · Project page"):
  - Tags appear next to the project name in the project header, labelled "React", "Next", "Angular", "Vue" and "Nuxt", as red-tint pills. No framework logos.
  - The header's settings line gets "Stack:" first. It shows the labels, or "Not detected" when the repo is set but nothing matched, "Not checked yet" when `stacks` is null, or "Not set" when there's no app repo.
  - The header's primary button reads "Scan project" before the first scan and "Refresh" after it. While it runs, the Flows panel shows "Checking the stack…" and then the scan messages, with Cancel as today.
  - The sidebar's line under each project name starts with the stack ("Angular · …") when one was detected.
- **Scan:** `scanArgs` takes the stacks and adds one short paragraph per stack to the prompt, saying where routes usually live:
  - Next: `app/` and `pages/` folders, `middleware.ts` for guards.
  - Nuxt: the `pages/` folder, `middleware/`, `definePageMeta`.
  - React: the `react-router` route config, `createBrowserRouter`, `<Route>`, and guard components.
  - Angular: `Routes` arrays, `RouterModule.forRoot`/`forChild`, `provideRouter`, `canActivate` guards, lazy `loadChildren`.
  - Vue: the `vue-router` `routes` array and `beforeEach` guards.

  With no stacks, the prompt is the same as today. The read-only tools and deny rules don't change.

- **Tests:**
  - `detectStacks` with temp repos: each stack, Next beating React, Nuxt beating Vue, a monorepo with two apps, no `package.json`, broken JSON, and a `node_modules` folder that is ignored.
  - `scanArgs` includes the matching hint and nothing extra.
  - The scan manager checks and saves the stack before calling Claude, emits `detecting` first, and passes the fresh stacks to `scanArgs`. Cancelling during `detecting` stops before Claude runs.
  - The store: detection on save only when the app repo changes, null for old files, and `setStacks` not touching other fields.
  - `mergeScan`:
    - an existing flow and screen keep their name, start, kind and order even when the scan returns different values;
    - a deleted screen is not added back;
    - a new screen is added at the end of its flow;
    - ignored and deleted flows keep their state and get no new screens, and deleted screens stay deleted and aren't re-added;
    - "Not sure" access is filled in, a set access isn't;
    - old files without `state` or `deleted` load as active, and legacy `dismissed` ids are still never re-added.
  - Conflicts:
    - Claude's `similarTo` and the app's own check each create a conflict and keep the item out of the list;
    - resolving "Add the new one" adds it as active, and "Keep the old one" drops it;
    - a resolved item returned again by a later scan applies the decision with no new conflict;
    - the same item returned changed raises a new conflict;
    - restoring the hidden item clears its conflict on the next scan.
  - The window:
    - the modal opens after a scan with conflicts;
    - "Decide later" closes it and leaves the "N possible duplicates" banner with Review;
    - Select with either card saves that choice and moves to the next conflict;
    - hidden flows are not shown under Active;
    - Hidden shows them with their chip;
    - Restore and Include again save the right state;
    - Delete flow and Ignore hide the flow;
    - a flow added by the last Refresh shows "New";
    - the Refresh summary text.
  - The settings line and tags in the `ProjectPage` tests, and the sidebar line in the `Sidebar` tests.
- **Docs:** one line each in README "Projects and logging in" and "Flows and screens".

## Refresh only adds

Today's merge (`mergeScan` in `src/main/flows.ts`) already keeps the designer's renames and order, keeps deleted flows deleted (`dismissed`), and marks flows it no longer finds instead of deleting them. Two things go against the developer's wish, and change:

1. **A rescan updates the name, start path and screen kind of items the designer hasn't renamed.** From now on a scan never changes an existing flow or screen. Name, start path, kind, order and screens stay as they are. The one exception is a flow's login setting while it is still "Not sure" (`unknown`) and the designer hasn't set it: the scan or the app's check may fill it in, because that adds a missing piece and overwrites nothing.
2. **A screen the designer deleted comes back on the next scan,** because only flows are remembered as deleted. From now on deleted screens are remembered too, and never added back (see "Hidden flows and screens").

What a scan still does to existing items:

- It adds new screens at the end of an existing flow, unless they were deleted before.
- It marks items it no longer finds as "Not found in last scan", and clears that mark when they come back. That is information, not an overwrite.

New flows still go at the end of the list. The `edited` flag stays in the data, but the merge no longer needs it.

After a Refresh, the Flows panel says what was added, for example "Found 2 new flows and 3 new screens.", or "Nothing new." when nothing was added. A flow the last Refresh added shows the status "New" in the table until the next scan. For this, each flow records when it was added (`addedAt`), and "New" means `addedAt` equals the list's `scannedAt` on a list that was scanned before. The first scan of a project marks nothing as new.

## Hidden flows and screens

The designer can set a flow aside in two ways, and both hide it:

- **Ignore:** the flow is real but not wanted, for example an admin page nobody designs. Later steps (screenshots) skip it.
- **Delete:** the flow was found by mistake.

Screens can be deleted too, in the flow editor as today.

**Nothing is thrown away any more.** Today a deleted flow is dropped and only its id is remembered, so it can't come back. From now on, deleted and ignored flows and deleted screens stay in the stored list with their state, so they can be shown and restored:

- `Flow.state: 'active' | 'ignored' | 'deleted'`. Old files read as `'active'`.
- `Screen.deleted: boolean`. Old files read as `false`.
- The old `dismissed` id list stays only for flows deleted before this change. Their data is gone, so they can't be restored, but a scan still never adds them back.
- `saveEdits` (the editor and card save path) carries both fields, and main validates them like the other fields.

**A scan never changes a hidden item.** It doesn't re-add a deleted flow or screen, doesn't change their state, and adds no new screens to an ignored or deleted flow. It doesn't touch their "Not found in last scan" mark either: Claude is told not to return hidden items, so the scan can't know whether they are still in the code. A restored item keeps the mark it had when it was hidden, until the next scan.

**In the window** (the look follows the design canvas):

- The Flows panel has a switch, **Active** and **Hidden · N**, where N is the number of ignored and deleted flows. It starts on Active, and Hidden is only offered when N > 0. The choice isn't remembered between app starts.
- **Active** shows the active flows, and each flow counts only its screens that aren't deleted. Each row gets **Ignore** next to Edit and Delete. Delete keeps its confirm text. Ignore asks nothing, because Include again undoes it.
- **Hidden** shows the ignored and deleted flows in the same table, set apart from active ones: dimmed text and a "Deleted" or "Ignored" pill in the Status column.
  - A deleted flow gets **Restore**. An ignored flow gets **Include again**.
  - Restoring makes the flow active again where it was in the list.
  - A hidden flow can't be opened in the editor until it is restored.
- **Deleted screens** are restored in the flow editor. Its filter switch gets a fourth choice, **Deleted · N**, offered when the flow has deleted screens. It lists them dimmed, each with **Restore**. A restored screen goes back to its place.
- Restore and Include again take effect at once (one `saveEdits`), with no confirm.
- Each flow records when it was hidden (`hiddenAt`), so the duplicates modal can say "Deleted 3 days ago".

## Builder calls (settled after review)

- **Recognising a hidden item that Claude returns (developer's call: ask the designer).**
  - The scan prompt lists every flow, hidden ones included, with its state, plus each flow's screens, deleted ones included, with their ids. It tells Claude to reuse ids and not to return deleted or ignored flows or deleted screens.
  - If Claude still returns a flow or screen with a new id that may be a hidden one, it's a **possible conflict**. Two checks find them:
    - **Claude flags them itself.** The scan schema gets an optional `similarTo` on each returned flow and screen: the id of the deleted or ignored flow, or deleted screen, it may duplicate, and a one-line `reason`. The prompt asks Claude to compare every new item against the hidden ones and fill this in when they look like the same thing (same purpose, same page, a renamed route).
    - **The app's own check** catches what Claude misses: a new flow whose start path (trimmed, without a trailing `/`) equals a hidden flow's, or a new screen whose name (trimmed, lower case) equals a deleted screen's in the same flow. The reason it gives is "Same start path" or "Same name".
  - A conflicting item is **not added** to the list. It's saved as a pending conflict in the flow list (`conflicts`), with the scanned item, the hidden item's id and the reason.
  - After the scan, if there are pending conflicts, the project page opens a **modal** (design canvas, "B · Possible duplicates"). It shows one conflict at a time:
    - "Duplicate 1 of N", the heading "Which one should stay?", and a line that says the last scan found a flow (or screen) that looks like one the designer deleted or ignored.
    - "Why Claude flagged it:" with the reason. For the app's own check it reads "Why it was flagged:".
    - Two selectable cards side by side: the new item ("New from the scan") and the hidden one ("Deleted 3 days ago" or "Ignored 3 days ago"). A flow card shows the name, start path, the screens count with the pages/states bar, and its first screens as tags with "+N more". A screen card shows the name and Page or State. Each card has a note that says what choosing it does.
    - The new item is selected at first. The footer has **Decide later**, the line "Keeps: <name>", and **Select**.
    - **Select** with the new card adds the new item as active, and the hidden one stays hidden. With the old card, the new item is dropped. Then the next conflict shows, or the modal closes after the last.
  - **Decide later**, Escape or a click outside closes the modal without deciding. Pending conflicts stay, and the project page shows a banner above the Flows panel, "N possible duplicates from the last scan are waiting for you.", with **Review**, which opens the modal again.
  - **Decisions are remembered** (`resolved` in the flow list), keyed by the scanned item's id plus its start path (flows) or name (screens). A later scan that returns the same item again applies the decision silently, with no modal. If the item comes back changed (a different id, start path or name), it's a new conflict and is asked about again.
  - A conflict's hidden item that the designer restores in the meantime stops being a conflict: on the next scan the new item is matched against active items as usual.
  - Legacy `dismissed` ids match by id only, as today, and raise no conflict.
- **Saving never deletes by leaving something out.**
  - `saveEdits` items carry an explicit `state` for flows and `deleted` for screens. Delete flow, Ignore, Restore and Include again send the item with its new state.
  - A stored flow or screen missing from the list is kept exactly as stored. It stays in its place relative to the items around it, or goes at the end if that can't be worked out.
  - This keeps a stale window list (one from before a scan finished) from deleting the new flows.
  - In the flow editor, ✕ sends the screen with `deleted: true`. The editor shows deleted screens under Deleted and sends them back with `deleted: true`, unchanged unless restored.
  - A save changes a flow's login setting only when the edit carries `access`. The editor sends it only when the designer changed it (and always for a new flow), and the state buttons never send it. So an editor opened before a Refresh can't undo what the scan filled in.
- **Screens deleted before this change** were never recorded, so the first Refresh after the upgrade may add some of them back once. The designer deletes them again, and from then on they stay deleted. _Cost:_ a one-time nuisance. The README notes it.
- **One size cap.** A stored list holds at most 500 flows and 100 screens per flow (developer's call: 500), counting everything, hidden items included. This is already in place since the review fixes; the older limit of 80 active flows and 30 screens is gone, because one limit is easier to explain. When a scan would go past the cap, it stops adding and the Refresh summary says so ("The list is full, so N flows were left out.").

## Left to the builder

- The exact wording of the hints, as long as each one stays short.
- Where the label map lives in the window.
