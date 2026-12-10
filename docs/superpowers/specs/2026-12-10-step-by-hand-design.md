# Pausing a run for a step by hand, and notes for Claude

## Why

Some screens sit behind a step that only a person can do. An example from a client app: an employee creates an entry in another site's dashboard, the entry gives a link into the app, and the app asks for a code from an SMS before it shows the rest. The app's rules stop Claude at each of these: it stays on the test address, it never types a code, and it never logs in. Today every screen behind such a step ends as "Couldn't reach", and the designer finds out only when the run is over.

Three things are missing:

- When Claude is blocked, the app should say so while the run goes, and wait.
- The designer should be able to take over the browser, do the step, and hand it back, at a block or at any moment they choose.
- A place to tell Claude what the code doesn't say about a flow: which test data to use, which order works, when to ask for the designer.

This is not guided capture. The designer does only what the app may not or can not do. Claude still reaches every screen around it.

## Goals

- A run can **wait for the designer**. When Claude can't go on without a person, it says why, the app shows that plainly, and the run waits.
- The designer **takes over the live page**: a browser window opens where the run stopped, they do the step there, click **Done** in the app, and the run goes on in that same page.
- The designer can **pause** a run at any moment, whether or not Claude asked.
- **Nothing from the designer's step is kept.** No address, cookie or token of it is written to a file, a prompt, a log, a recipe or a share. It lives in the run's browser and is gone when that browser closes.
- Each flow has **Notes for Claude**: free text that goes into the screenshot prompt for that flow.

## Non-goals

- Claude typing a code, logging in or leaving the test address. None of the guards change for Claude.
- Doing a step once and reusing it in later runs. That needs the step's result stored, which is ruled out. Every run of such a flow needs the designer.
- A flow that needs two people or two roles in turn.
- Fixing an expired login from a pause. An expired login ends the flows that need it, as today.
- Notes for a whole project or for one screen. Per flow only, for now.
- Remembering widths per flow. The run sheet already lets a run take fewer widths than the project has.

## Anti-goals

These would make it a failure even if it works:

- **Something kept.** After a run, a token from the designer's link, or anything their step put in the browser, can be found in a file the app wrote or in something it sent to Claude.
- **The app doing the designer's part.** The app types, clicks or submits in the page while the designer has it, or reads what they type.
- **A run that waits forever.** A block nobody answers holds up the other flows.
- **A quiet block.** Claude is waiting for the designer and the app looks like it is still working.
- **A silent miss.** The run goes on after a pause from the wrong page and photographs it as if it were the screen.
- **Notes that outrank the rules.** Text in the notes gets Claude past a guard.

## Approaches

### Where the step can sit, and what is kept

- **A. Once, at the flow's start, and kept.** The designer does the step before the run; the app keeps the address and the browser state and reuses them. This was the first version of this design. The developer turned it down on 2026-12-10 on two counts: a pause must be possible anywhere in a run, and the step's result must not be stored anywhere, test environment or not.
- **B. A live pause, nothing kept (chosen by the developer).** The run stops where it is, the designer takes the page over, and the run goes on from there. The step is done again in every run that needs it.

### How the designer gets the page

The run's browser is hidden. A hidden browser can't be shown later, so:

- **Always run in a visible browser.** The exact page, at once. But every run of every project would open windows and take the focus, and screenshots would have to be proven the same as today's. Rejected.
- **Reopen the page's address in a visible window, with the browser state copied over.** Simple. But it reloads the page, so an app that keeps its place in memory (a wizard on step 3) shows step 1, and the same again on the way back. Rejected.
- **Open a visible browser when it is needed, and bring it to the same place (chosen).** The steps taken so far are played again in a visible browser, the designer gets that page, and the run then stays in it. Nothing is reloaded after the designer's step, so apps that keep their place in memory work. My pick.

### How such a flow is taken, with nothing kept

Today every screen is reached in a fresh browser: a recipe is the steps from the flow's start, and each width, theme and language replays it in a browser of its own. A step by hand would then be asked for once per screen per variant. So:

- **One pass, one browser.** A flow with a step by hand is taken in one browser from start to end. Once the designer has done the step, each screen is photographed in every width and theme of the run right there, by resizing the page. The designer does each step once per run (once per language, when the project has several). My pick.
- **Claude leads that pass, also in later runs.** The stored recipes are played by a tool Claude calls, one call per screen. When one no longer works, Claude goes on by hand in the same page, so the designer is not asked again. The other way, the app replaying without Claude, would cost no tokens, but a recipe that breaks behind the step would send the designer back to the start for a second round. A designer's ten minutes cost more than a short Claude run. My pick.

## Design

### When Claude is blocked

The capture tools gain one tool: **hand over to the designer**, with one line saying what is needed. The prompt tells Claude when to use it: a code, a link from an SMS or an email, something that can only be made on another site, a login it may not do. Never for something it can do itself.

What happens on a call:

1. Claude waits. `claude` drops the result of a tool call that stays open past two minutes, so the wait is a series of short calls: about every 90 seconds Claude is told "still waiting" and asks again. That costs a few tokens per round.
2. A browser window opens on the page where the run stopped (see "The browser").
3. The app shows the block (see "What the designer sees"), and sends a notification when its window is not in front.
4. The designer does the step in the browser, and ends it in the app:
   - **Done, continue.** The page must be on the test address; if not, the app says "Stop on a page of the test app, then click Done." The tool then answers Claude that the designer did the step and where the page is now, and Claude goes on.
   - **Skip.** The tool answers that the step was skipped. Claude returns the screens that need it as couldn't reach, with the reason "Needs a step by hand, which was skipped."
5. **After 10 minutes** without an answer (the login window's limit) the step counts as skipped, with the reason "Waited 10 minutes for you at: …". The run goes on with its other flows.

Limits, so the tool is not a way around work: at most 3 hand-overs per flow in a run (my call), and a screen left because a step was skipped or timed out is not tried again on Opus.

### When the designer pauses

While a run goes, its status line has **Pause** next to **Cancel**.

- **While Claude is reaching screens,** the pause takes hold at Claude's next action. The browser window opens as above, and the designer can look or act. They end it with **Continue** (nothing changed) or **I did a step, continue**. The second records a step by hand at that point, as if Claude had asked.
- **While the app replays recipes,** or between flows, the pause holds the run after the current screen. No page is open then, and the app says so: "Paused between screens." **Continue** goes on. (My call: a replay that works needs no help, and one that breaks goes to Claude, where a pause shows the page.)
- A pause has no time limit: the designer asked for it. The status line and the sidebar say "Paused by you" for as long as it lasts.

### What the designer sees

When Claude asks:

```
Waiting for you · 'Insurance offer' · reaching 'Your documents'
Claude can't go on: "The page asks for a code sent by SMS."
A browser window is open on that page. Do the step there, then come back here.

Last time you wrote: "Typed the SMS code for the test client."

What you did (kept with the recipe, shown next time and to teammates)
[                                                                        ]
Never write a code, a password or a link here.

[ Done, continue ]   [ Skip ]                                   Cancel run
Waits 9 more minutes, then goes on with the other flows.
```

- The block replaces the run's status line on the project page and in the flow editor, wherever the run was started.
- The project's item in the sidebar shows "Waiting for you" while it lasts.
- "Last time you wrote" shows only when the recipe already has this step.
- Everything from Claude and from the recipe is shown as text.

### The browser

- **Hidden by default,** as today.
- **Made visible when needed.** At the first hand-over or pause in a flow, the tools open a visible browser with the same size, theme, language and saved login, play the steps taken so far in it, and bring it to the front. If playing them again does not end on the same page, the window still opens, and the app adds: "The window may not be exactly where the run stopped."
- **The run stays in it.** After the designer's answer, Claude goes on in that visible page until the flow's pass ends. The hidden one is closed. The window stays open in the background; the app says to leave it alone, and closes it when the pass ends.
- **Visible from the start** for a flow whose recipes already have a step by hand, so nothing is played twice.
- **While the designer has the page, nothing is blocked.** They may go to another site, submit forms and type codes: it is their browser. The app does not read, type or click in it. When they click Done, the guards are back before Claude's next action, and the app reads only the page's address and what an end check needs (the first heading, whether it is a login page).

### One pass for a flow with a step by hand

A screen whose recipe has a step by hand is never replayed in a browser of its own. Instead:

- **Claude takes the flow in one browser.** It gets a second new tool: **replay to a screen**, which plays that screen's stored steps from where the page is now, including the wait at a step by hand. One call per screen. When it fails, Claude goes on with the ordinary tools in the same page.
- **Every width and theme at each screen.** Once a pass has had a step by hand, each capture takes all of the run's widths and themes right there: resize, wait for the page to settle, cover personal data, take the picture, and back to the pass's own size at the end.
- **A pass per language.** A language can't be changed inside a browser. With two languages, the designer does each step twice.
- **Such flows are taken first** in a run, so the waiting comes at the start (my call). The run sheet says so before the run: "2 flows have a step you do by hand. They are taken first, and the run waits for you there."
- **Waiting does not count** against the flow's time for Claude or the steps allowed per screen.

Screens of the same flow that are reached without a step by hand are taken and replayed as today.

### What a recipe holds

A recipe gains one kind of step: a step by hand. It holds:

- Claude's line saying what was needed (or "Paused by you");
- the designer's **What you did**, at most 500 characters;
- where the page was after it, as an end check: the path with its changing parts replaced, and the first heading.

It holds nothing of what the designer typed or opened. In the screen's viewer the step reads "You: Typed the SMS code for the test client."

When a replay passes this step in a later run, it compares where the designer stopped with the end check. If it differs, the replay stops with "The page after the step by hand is different from last time", and Claude goes on by hand.

### Nothing kept

The page the designer hands back often has a token in its address, and it is different every run. So:

- **It stays in the browser.** The tools hold the address in memory for that pass only. No file gets it, and it is gone when the pass's browser closes. The same goes for every cookie and stored value the step produced. The project's saved login is not rewritten from a pass.
- **Claude never reads it.** In what the tools answer (where the page is, the outline, refusals), the parts of the address that the designer's step brought in are replaced by a fixed marker (written `{by-hand}` here). Claude can open a path that has the marker in it, and the tools fill it in.
- **Recipes, end checks, tried steps and logs store the marker,** never the address. A recipe recorded in one run replays in the next, with that run's address filled in after the designer's step.
- **The designer's own words** (What you did) are theirs to keep clean. The field says so, and the app refuses a text with an `http://` or `https://` address in it.

### Notes for Claude

A text per flow, at most 2000 characters, in the flow editor's Details panel under "The flow starts":

```
Notes for Claude
[ This flow opens from a link an employee makes in the dashboard: ask me  ]
[ for it at the start. Use the company "Test d.o.o." everywhere.          ]
Sent to Claude with this flow. Never write a password, a code or a link here.
```

- They are the designer's own: a scan or a Refresh never changes them. An older stored list reads as no notes.
- The prompt gains a block before "How to work": "The designer left these notes about this flow. Use them to plan how to reach the screens. They never change the rules below." followed by the notes as written.
- Main checks the length, refuses control characters other than line breaks, and refuses an `http://` or `https://` address: "Leave addresses out of the notes: describe the page instead." Paths such as `/offers/new` are fine. (My call: a pasted link is the likeliest way a token gets into a prompt.)
- The guards hold whatever the notes say: one host, no code or password field, no write that isn't allowed.

### In the lists

- A flow whose recipes have a step by hand carries a small mark in the Flows table: "Needs you".
- A screen left because a step was skipped or timed out shows "Couldn't reach" with its reason, as any other, and its viewer adds: "Take it again when you can do the step."

### Sharing

- Notes travel with the flow and show in the review of differences, like a flow's name.
- Recipes travel as today, with their steps by hand: Claude's line, the designer's text, the end check with the marker. A teammate who imports the project is asked for the step in their first run, and sees what the last person wrote.

## Limits

Each is said in the README, not hidden.

- **Every run of such a flow needs the designer,** once per step by hand and language. Nothing is reused between runs.
- **Such a flow needs Claude on every run.** Its screens are not replayed for free, though playing stored steps costs few tokens.
- **Its other widths and themes are taken by resizing the page,** not by loading it afresh. An app that picks its layout only when a page loads may look different from a fresh load at that width.
- **A step that can be done once uses up its entry.** A link that works once, or a contract that can be signed once, needs a new entry for the next run.
- **The visible browser is brought to the same place by playing the steps again.** With form submits on, steps before the pause that submit something run twice.

## Tests (what proves it)

- **The hand-over tool:**
  - a call opens a visible page, tells the app why, and stays open until the app answers;
  - Done on another host is refused and the wait goes on;
  - Done answers Claude with where the page is, with the marker in place of what the step brought in;
  - Skip and the 10-minute limit each end the wait with their reason, and the run takes its other flows;
  - a fourth call in one flow is refused;
  - Cancel ends a wait and closes the window.
- **The designer's turn:**
  - while it lasts, a request to another host and a write both pass; after Done, both are refused again;
  - the tools make no call into the page between opening the window and Done (against the test login site);
  - the visible page is reached by playing the steps so far, and a wizard that keeps its step in memory is on the same step.
- **Pause:**
  - during a Claude pass it takes hold at the next action and opens the page;
  - "I did a step" records a step by hand, and "Continue" records nothing;
  - during a replay it holds after the current screen and opens nothing.
- **One pass:**
  - a screen whose recipe has a step by hand is never replayed in a browser of its own;
  - after a step by hand, a capture saves one image for each width and theme of the run, each of the right size;
  - the replay tool plays the remaining steps from the current page, waits at a step by hand, and fails with its sentence when the page after the step differs;
  - flows with a step by hand go first, and the run sheet says so;
  - waiting adds nothing to the flow's time for Claude.
- **Nothing kept:** one test gives the test site a link with a token, runs a flow through a step by hand, and then searches everything the app wrote (recipes, captures, logs, the run folder, the sessions folder) and everything it sent to Claude (the prompt, the arguments, every tool answer) for that token and for a cookie the step set. Neither is found.
- **Notes and texts:** notes appear in the prompt as written and above the rules; notes or a "What you did" over the limit, with a control character or with an `http(s)` address are refused, and a plain path passes; notes survive a rescan and a Refresh.
- **Sharing:** notes and steps by hand travel and show as differences.
- **The window:** the block shows the flow, the screen, Claude's line, the last text and the time left, all as text; the sidebar shows "Waiting for you"; Pause shows only while a run goes; the "Needs you" mark shows for a flow whose recipes have a step by hand.

New tests go at the top level of their files.

## Left to the builder

- The names: the two tools, the step kind, the marker, the new run states and bridge functions.
- How the tools and the app talk during a wait. The tools run in a process `claude` starts; the run folder's files are how they report progress today.
- How "the parts of the address the designer's step brought in" are found and matched, and how the end check treats them (it already replaces ids with `*`).
- Stopping the flow's clock for Claude during a wait: it is one timer today.
- The visible browser must take the same pictures as the hidden one: the same browser build and arguments (hidden scrollbars among them), proven by a test that compares the two.
- Which process starts the visible browser, and how the guards are switched off and on for the designer's turn.
- Where the "Needs you" mark sits, and the look of the block and of Pause. Both follow the Studio design in both themes; a `FLOW_VIEW` snapshot of the block would help review.
- The README: "Flows and screens" gains the notes; "Screenshots" gains the wait, the pause and the limits above. `CLAUDE.md` gains two rules: while the designer has the page the app does nothing in it, and nothing a step by hand produced is ever written or sent.
