# Search and filter flows, and take what the filter shows

## Why

A project can have 50 flows and a few hundred screens. The Flows table shows all of them, with one switch between active and hidden flows. A designer who wants "the logged-out flows", "everything outdated" or "the screens Claude couldn't reach" has to scroll and read.

A filter narrows the table to the screens that match. **Take screenshots** then takes those screens, so the filter is also how a designer chooses a run.

App variants (a later design) add one more filter, Variant. This design leaves room for it and does not build it.

## Goals

- Search flows by name, start path and screen name.
- Filter by what the app already knows about a flow or a screen: access, status, kind, screenshot state, design link, Figma frame and who added it.
- **Take screenshots** follows the filter. A run takes exactly the matching screens, and the button says how many.
- One way to re-take outdated screens: the Outdated filter and the same button. The **Re-take outdated** button goes away.

## Non-goals

- Saved filters or presets.
- Sorting the table.
- A change to the flow editor's own screen filter.
- The Variant filter. It comes with app variants.
- A filter that changes what a scan, a Refresh or a share covers.

## Anti-goals

These would make it a failure even if it works:

- **A wrong run.** A run takes a screen the table did not show as matching, or skips one it did.
- **A hidden narrowing.** A narrowed run starts without the designer seeing that it is narrowed.
- **A hidden flow in a run.** An ignored or deleted flow joins a run because a filter shows it.
- **A second way to do one thing.** Two buttons that start the same run.

## Approaches

Some filters describe a flow (access, status). Others describe a screen (outdated, changed, linked to a design). The question was what a run takes when a flow shows because 2 of its 9 screens match.

- **A. By flow.** A flow shows when any of its screens matches, and a run takes every screen of every flow shown. It has one rule. But the Outdated filter would re-take 45 screens to refresh 14, and app variants would later need a second rule to skip the screens of other variants. Rejected.
- **B. By screen (chosen).** A flow shows when any of its screens matches, and its row says how many match. A run takes exactly those screens. This is what **Re-take outdated** does today, and it is what app variants need. The developer picked it.
- **C. Filtering in the main process.** Dropped. The window already loads everything the filter reads, and main still checks the list of screens a run is started with.

## Design

### What can be filtered

| Filter      | About  | Choices                                                    |
| ----------- | ------ | ---------------------------------------------------------- |
| Search      | both   | Text in the flow's name, its start path or a screen's name |
| Access      | flow   | Logged in, Logged out, Unknown                             |
| Status      | flow   | Ready, New, Not found in last scan, Ignored, Deleted       |
| Kind        | screen | Page, State                                                |
| Screenshots | screen | No screenshot, Couldn't reach, Changed, Outdated           |
| Design      | screen | Linked to a design, Not linked                             |
| Figma       | screen | Placed, Not placed                                         |
| Added by    | screen | Scan, You                                                  |

What each screen choice means (my calls):

- **No screenshot:** the screen has no screenshot in any variant.
- **Couldn't reach:** the last run ended for this screen with "Couldn't reach", or with a recipe that broke and was not fixed.
- **Changed:** the latest comparison of any variant says Changed.
- **Outdated:** Outdated or Maybe outdated, the two marks **Re-take outdated** counts today.
- **Placed:** any variant of the screen has a frame in the project's Figma file. The Figma filter shows only when the project has a Figma page.

Status uses the labels the table already shows, from `flowStatus`.

### How matching works

- Choices inside one filter add up: Logged in or Unknown. Different filters narrow each other: Logged in and Outdated.
- A screen matches when its flow passes every flow filter and the screen passes every screen filter.
- **Search.** Text found in the flow's name or start path passes all of that flow's screens. Otherwise only the screens whose own name holds the text pass. It ignores case and the spaces around the text, as the editor's filter does.
- A deleted screen never matches.
- A flow shows when at least one of its screens matches. A flow with no screens shows only while no screen filter is set.
- **Status with nothing chosen** means the active flows (Ready, New, Not found in last scan), which is what the table shows today. Ignored and Deleted flows show only when chosen. This replaces the Active / Hidden switch. Every Status choice shows its count ("Ignored · 3"), so hidden flows stay easy to find.

The matching is one plain function in `features/flows`, with no React in it. It takes the flow list, the screenshot record, the outdated report, the design links, the Figma frames and the filter. It returns the flows to show and, for each, the screens that match.

### The filter bar

It sits in the Flows panel, under the heading:

```
Flows  48 active · 310 screens                                        [+ Add flow]
[ Search flows and screens… ]  Access ▾  Status ▾  Screenshots ▾  Design ▾  More ▾
 Logged in ×   Outdated ×                      5 of 48 flows · 14 screens   Clear
```

- Each menu lists its choices with a tick and a count. Kind, Figma and Added by sit under **More** (my call: they are used less).
- Every choice in use shows as a chip that removes it. **Clear** removes all.
- The summary line shows only while a filter is set.
- A row whose flow matches only in part says so next to its screen count: "2 of 9 screens match".
- When nothing matches, the table's place says "No flows match these filters." with **Clear filters**.
- The look follows the Studio design in both themes and uses the window's own parts: the search box from the editor's filter, `Pill` for the chips and a menu for the choices.

### Take screenshots follows the filter

- **No filter set:** nothing changes. The header's button takes the whole project.
- **A filter set:** the button reads "Take screenshots (14 screens)". It opens the run sheet for exactly the matching screens of active flows, as a `screens` scope. The sheet already counts flows, screens and variants. It gains one line: "Only the screens that match your filter."
- **A flow's camera button** takes that flow's matching screens. When only some match, its label says so: "Take the 2 matching screens of this flow".
- **Ignored and deleted flows** never join a run. The count on the button leaves them out. When a filter shows only such flows, the button is off.
- **Nothing matches:** the button is off.
- **Re-take outdated** leaves the header. In its place a small link, "14 outdated", sets the Outdated filter (my call: the count stays visible, and there is still one button that starts a run).
- Placing in Figma after a run follows the run's scope, as today.

### State and data

- The filter lives on the project page, because the header's button and the Flows panel both read it.
- It is kept per project while the app is open. Going to another project and back keeps it. A restart clears it. It is never saved to disk and never travels in a share.
- It reads what the window already asks for: the flows, the screenshot record, the outdated report, the design links and the Figma frames. The project page loads the ones it does not load yet.
- No new bridge function, and no change in main or in storage. A `screens` scope exists already, main checks it, and it allows 5000 screens.

## Tests (what proves it)

- **Matching:**
  - choices inside a filter add up, and different filters narrow each other;
  - a flow filter passes or drops all of a flow's screens;
  - a screen filter keeps only the matching screens, and the flow still shows;
  - search on a flow's name or start path passes every screen, and search on a screen's name passes only that screen;
  - a deleted screen never matches;
  - no Status chosen gives the active flows, and Ignored or Deleted show only when chosen;
  - a flow with no screens hides as soon as a screen filter is set;
  - each of the Screenshots, Design, Figma and Added by choices, from the records they read.
- **The window:**
  - choosing and removing a choice changes the rows, the chips and the summary line;
  - a partly matching row says "2 of 9 screens match";
  - with a filter, the header's button shows the count and the run sheet starts with exactly the matching screens;
  - with no filter, the button starts a project run as before;
  - a flow's camera button starts a run for its matching screens only;
  - a filter that shows only hidden flows turns the button off;
  - the "outdated" link sets the Outdated filter, and **Re-take outdated** is gone;
  - the filter is still set after a visit to another project, and each project has its own.

New tests go at the top level of their files.

## Left to the builder

- The file and component names, and how the filter bar is split into parts.
- Whether `ui/Menu` grows ticked items or the bar gets a menu of its own. Either way it must work with the keyboard and say its state to a screen reader.
- Where exactly the "outdated" link and the row's match count sit.
- How the counts in the menus are worked out: over all flows, or over what the other filters leave. Pick the one that is cheaper to explain.
- The README: the Flows and Screenshots sections say how to hide and bring back flows and how to re-take outdated screens. Both change.
- `FLOW_VIEW=project` must still open the project page with no filter set.
