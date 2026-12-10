# Step by Hand and Notes for Claude Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A run can wait for the designer at a step only a person can do, the designer takes over the live page and hands it back, a run can be paused at any moment, each flow has notes for Claude, and nothing the designer's step produced is ever written or sent.

**Architecture:** The capture tools (the process `claude` starts) own the wait: a new `hand_over` tool opens a visible browser, plays the steps so far in it, lifts the guards and waits for the app's answer through two small files in the run folder. Main watches those files, shows the wait in the window and writes the answer. A recipe gains a `hand` step; a screen whose recipe has one is never replayed by main but taken by Claude in one browser, where a `replay` tool plays stored steps and each capture takes every width and theme. The parts of the address the designer's step brought in live only in the tool process's memory and are replaced by a marker in everything stored or sent.

**Tech Stack:** Electron main in erasable TypeScript run by node (`node:test`), `playwright-core` Chromium, a hand-written MCP stdio server, React 19 window with Vitest and Testing Library, TanStack Query.

**Spec:** `docs/superpowers/specs/2026-12-10-step-by-hand-design.md`

## Global Constraints

- Work on a branch named `step-by-hand`, made from `main` before Task 1.
- Erasable TypeScript only (no `enum`, `namespace`, parameter properties); `.ts` / `.tsx` in imports.
- Commands only through `run()` / `runStreaming()`; no shell.
- The window: values as text in JSX, no `dangerouslySetInnerHTML`, never an `href` or `src` from data; colours only through the tokens in `styles.css`; the font is Inter.
- Dependencies: none added.
- Main checks every value the window sends (`src/main/ipc-input.ts`).
- Claude never types a code or a password, never logs in, never leaves the test address. No guard changes for Claude.
- The app never types, clicks, submits or reads input in the page while the designer has it.
- Nothing a step by hand produced (an address, a token, a cookie, a stored value) is written to any file or sent to Claude. The saved login file is never rewritten from a run.
- New tests at the top level of a test file (plain `test(...)`, no new `describe`).
- Numbers (exact): flow notes at most `2000` characters; "What you did" at most `500`; Claude's line at most `200`; at most `3` hand-overs per flow in a run; a hand-over waits `10` minutes; a pause has no limit.
- A tool call never stays open longer than `90` seconds. Claude Code's docs say that in `claude -p` an MCP tool call that runs past two minutes is moved to the background and its result is lost. So a wait is one turn of the designer that several short tool calls look in on (Task 5).
- Copy (exact), all in `src/shared/by-hand.ts` unless a task says otherwise:
  - marker: `{by-hand}`, then `{by-hand-2}`, `{by-hand-3}`, …
  - screen reasons: `Needs a step by hand, which was skipped.` · `Waited 10 minutes for you at: <Claude's line>` · `The browser window was closed.`
  - Done on another host: `Stop on a page of the test app, then click Done.`
  - a replay past a step by hand that ends elsewhere: `The page after the step by hand is different from last time`
  - a pause recorded as a step: Claude's line is `Paused by you`
  - window not exact: `The window may not be exactly where the run stopped.`
  - pause with no page: `Paused between screens.`
  - pause asked, not yet in effect: `Pausing at Claude's next step…`
  - notes refusals: `Use at most 2000 characters.` · `Remove the characters that can't be shown.` · `Leave addresses out of the notes: describe the page instead.`
  - "What you did" refusals: `Use at most 500 characters.` · `Remove the characters that can't be shown.` · `Leave addresses out: describe what you did instead.`
  - editor field: label `Notes for Claude`, help `Sent to Claude with this flow. Never write a password, a code or a link here.`
  - wait panel: heading `Waiting for you`, `Claude can't go on:`, `A browser window is open on that page. Do the step there, then come back here.`, `Last time you wrote:`, field label `What you did (kept with the recipe, shown next time and to teammates)`, help `Never write a code, a password or a link here.`, buttons `Done, continue`, `Skip`, `Cancel run`, footer `Waits 9 more minutes, then goes on with the other flows.` (`1 more minute`)
  - pause panel: heading `Paused by you`, `A browser window is open where the run stopped. Leave it as it is, or do a step there.`, buttons `Continue`, `I did a step, continue`
  - status line button: `Pause`
  - after a wait, while the browser window is still open, the progress line ends with ` · Leave the browser window alone: it closes by itself.`
  - sidebar: `Waiting for you`, `Paused by you`
  - Flows table mark: `Needs you`
  - run sheet line: `2 flows have a step you do by hand. They are taken first, and the run waits for you there.` (`1 flow has a step you do by hand. It is taken first, and the run waits for you there.`)
  - viewer hint: `Take it again when you can do the step.`
  - recipe step text: `You: <What you did>`, or `A step you do by hand` when it is empty
  - notification: `<project name> is waiting for you: <Claude's line>`
- Gate per task: `pnpm format && pnpm typecheck && pnpm lint && pnpm format:check && pnpm test`, with no skipped and no cancelled test (tests that need Chromium skip only when it is not installed).
- Commits: no attribution lines, no `Co-Authored-By`. Stage only the task's files by name; never `git add -A` or `.`; never stage `docs/superpowers/plans/*`. Never push, never merge.

## Review Focus

1. **The designer closes the browser window during their turn.** Expected: the wait ends at once, the screens left get `The browser window was closed.`, the run takes its other flows, and no later tool call hangs. Test in Task 4 (the turn) and Task 5 (the session).
2. **An answer that arrives late or twice.** Done clicked as the 10 minutes end, a double click, an answer written for an earlier wait. Expected: it is ignored, and the next wait is not answered by it. Test in Task 4 (`takeAnswer`) and Task 7 (the desk).
3. **A token that does not look like an id.** The address after the step has a new segment of letters only, or shorter than 16 characters. Expected: it is still replaced by the marker in every path the tools return, record or log. Test in Task 3.
4. **Cancel, or the app quitting, during a wait.** Expected: the visible browser closes, the wait files are gone with the run folder, the run ends as cancelled and what was taken stays. Test in Task 5 (closing the session) and Task 8 (the flow).
5. **Texts on the edge.** Notes or "What you did" of spaces only, with `HTTPS://` in capitals, with `www.example.com` and no scheme, with a tab, or exactly at the limit. Expected: spaces only is saved as empty; any of the address forms is refused; a tab is refused; the limit itself passes. Ruling: `www.` counts as an address though the spec names only `http(s)://`. Test in Task 1.

---

## File Structure

| File                                                                                                                                                  | What it is for                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `src/shared/by-hand.ts` (new)                                                                                                                         | The limits, the marker, every sentence, and the check of a designer's text.                  |
| `src/shared/types.ts`                                                                                                                                 | `Flow.notes`, the `hand` step, `RunWait`, `RunAnswer`, two run states.                       |
| `src/shared/recipe-text.ts`, `src/shared/variants.ts`                                                                                                 | A hand step in plain words; variants grouped by language.                                    |
| `src/main/flows.ts`, `flow-check.ts`, `merge-scan.ts`, `share-merge.ts`, `ipc-input.ts`                                                               | Notes kept, checked, shared.                                                                 |
| `src/main/capture-claude.ts`                                                                                                                          | The prompt: notes, when to hand over, the replay tool.                                       |
| `src/main/capture-tools/recipe.ts`, `replay.ts`                                                                                                       | A valid hand step; `playSteps`, shared by main's replay and the tools.                       |
| `src/main/capture-tools/covered.ts` (new)                                                                                                             | The address parts a step by hand brought in: learned, replaced by markers, filled back in.   |
| `src/main/capture-tools/guards.ts`                                                                                                                    | The guard can be opened for the designer's turn and closed again.                            |
| `src/main/capture-tools/wait-files.ts` (new)                                                                                                          | The wait, its answer and the pause request, as files in the run folder.                      |
| `src/main/capture-tools/designer-turn.ts` (new)                                                                                                       | One turn of the designer: open the guard, wait, check, close the guard.                      |
| `src/main/capture-tools/visible.ts` (new), `src/main/browser.ts`                                                                                      | A visible browser brought to where the run is.                                               |
| `src/main/capture-tools/tools.ts`, `run-dir.ts`, `server.ts`                                                                                          | The `hand_over` and `replay` tools, the pause, every width and theme in one capture.         |
| `src/main/hand-desk.ts` (new)                                                                                                                         | Main's side of a wait: watches the run folder, pauses, answers, holds a run between screens. |
| `src/main/capture.ts`, `capture-flow.ts`                                                                                                              | The run: flows that need the designer first, one pass for them, the clock, the events.       |
| `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/bridge.ts`                                                                                  | `pauseCapture`, `answerCapture`.                                                             |
| `src/main/testing/login-site.ts`, `fake-claude.ts`                                                                                                    | Pages behind a link and a code; a fake Claude whose visible browser a test can reach.        |
| `src/renderer/features/flows/FlowDetails.tsx`, `FlowEditor.tsx`, `FlowsTable.tsx`                                                                     | The notes field; the "Needs you" mark.                                                       |
| `src/renderer/features/capture/RunWait.tsx` (new), `CaptureStatus.tsx`, `useCapture.ts`, `needsYou.ts` (new), `CaptureSheet.tsx`, `CaptureViewer.tsx` | The wait and pause panels, Pause, the run sheet line, the viewer hint.                       |
| `src/renderer/app/ProjectNavItem.tsx`                                                                                                                 | "Waiting for you" in the sidebar.                                                            |
| `README.md`, `CLAUDE.md`                                                                                                                              | What a designer and a developer need to know.                                                |

---

### Task 1: Notes for Claude in the store, the checks, a share and the prompt

**Files:**

- Create: `src/shared/by-hand.ts`, `src/main/by-hand.test.ts`
- Modify: `src/shared/types.ts`, `src/main/flows.ts`, `src/main/merge-scan.ts`, `src/main/flow-check.ts`, `src/main/share-merge.ts`, `src/main/ipc-input.ts`, `src/main/capture-claude.ts`, and every test helper that builds a `Flow` (typecheck names them)
- Test: `src/main/by-hand.test.ts`, `src/main/flows.test.ts`, `src/main/flow-check.test.ts`, `src/main/share-merge.test.ts`, `src/main/ipc-input.test.ts`, `src/main/capture-claude.test.ts`

**Interfaces:**

- Produces, in `src/shared/by-hand.ts`:

```ts
export const maxFlowNotes = 2000;
export const maxHandNote = 500;
export const maxHandReason = 200;
export const maxHandOvers = 3;
export const handWaitMs = 10 * 60_000;
export const byHandMarker = '{by-hand}';
/** `{by-hand}` for 1, `{by-hand-2}` for 2, … */
export function markerOf(place: number): string;
export const handSentences: {
	skipped: string;
	closed: string;
	offHost: string;
	differs: string;
	pausedByYou: string;
	inexact: string;
	between: string;
	pausing: string;
	retake: string;
	timedOut(reason: string): string;
};
/** Trimmed, with `\r\n` as `\n`. */
export function cleanDesignerText(text: string): string;
/** Null when the cleaned text may be kept, else the sentence to show. */
export function designerTextProblem(text: string, kind: 'notes' | 'note'): string | null;
```

- Produces, in `src/shared/types.ts`: `Flow.notes: string`; `FlowEdit.notes?: string` (left out: a save keeps the stored notes).

- [ ] **Step 1: Write the failing tests for the text check** in `src/main/by-hand.test.ts`

```ts
test('a designer text of spaces only is empty and passes', () => {
	assert.equal(cleanDesignerText('  \n  '), '');
	assert.equal(designerTextProblem('  \n  ', 'notes'), null);
});
test('the limit itself passes and one more is refused', () => {
	assert.equal(designerTextProblem('a'.repeat(2000), 'notes'), null);
	assert.equal(designerTextProblem('a'.repeat(2001), 'notes'), 'Use at most 2000 characters.');
	assert.equal(designerTextProblem('a'.repeat(501), 'note'), 'Use at most 500 characters.');
});
test('an address is refused in any spelling, a path is not', () => {
	for (const text of ['see https://x.test/a', 'HTTPS://X.TEST', 'http://x', 'www.example.com/a']) {
		assert.equal(designerTextProblem(text, 'notes'), 'Leave addresses out of the notes: describe the page instead.');
		assert.equal(designerTextProblem(text, 'note'), 'Leave addresses out: describe what you did instead.');
	}
	assert.equal(designerTextProblem('Start at /offers/new, then Next', 'notes'), null);
});
test('a control character other than a line break is refused', () => {
	assert.equal(designerTextProblem('a\tb', 'notes'), "Remove the characters that can't be shown.");
	assert.equal(designerTextProblem('a\nb', 'notes'), null);
});
test('markers count from the second on', () => {
	assert.deepEqual([markerOf(1), markerOf(2)], ['{by-hand}', '{by-hand-2}']);
});
```

- [ ] **Step 2: Run them.** `node --test src/main/by-hand.test.ts` → FAIL, the module does not exist.

- [ ] **Step 3: Write `src/shared/by-hand.ts`** with the interface above and the copy from Global Constraints. An address is `/(?:https?:\/\/|\bwww\.)/i`. The order of the checks: length, control character, address.

- [ ] **Step 4: Run them.** → PASS.

- [ ] **Step 5: Write the failing store tests** in `src/main/flows.test.ts`

```ts
test('a stored list from before notes reads with empty notes', …);          // file without `notes` → every flow.notes === ''
test('a save with notes keeps them, cleaned', …);                           // edit.notes '  Use Test d.o.o.\r\n ' → 'Use Test d.o.o.'
test('a save without notes keeps the stored notes', …);                     // edit has no `notes` key
test('notes with an address are refused by field', …);                      // errors['0.notes'] === 'Leave addresses out of the notes: describe the page instead.'
test('a rescan leaves notes as they are and does not mark the flow edited', …);
test('a scanned flow starts with empty notes', …);
```

- [ ] **Step 6: Run them.** `node --test src/main/flows.test.ts` → the six fail.

- [ ] **Step 7: Implement.** `Flow.notes` and `FlowEdit.notes` in `types.ts`; `withDefaults` fills `notes: typeof flow.notes === 'string' ? flow.notes : ''`; `validateEdits` adds `errors[`${i}.notes`]` from `designerTextProblem(edit.notes, 'notes')` when `notes` is given; `applyEdits` sets `notes: edit.notes === undefined ? (old?.notes ?? '') : cleanDesignerText(edit.notes)` and leaves `edited` alone; `newFlow` in `merge-scan.ts` sets `notes: ''`; `isFlowEdit` in `ipc-input.ts` takes `isOptionalText(value.notes)`.

- [ ] **Step 8: Run them.** → PASS. Add to `src/main/ipc-input.test.ts`: `flowEdits` passes an edit with `notes: 'x'` and throws for `notes: 5`.

- [ ] **Step 9: Write the failing share tests**

In `src/main/flow-check.test.ts`: a shared flow with no `notes` key is rebuilt with `notes: ''`; with `notes: 'see https://x.test'` the share is refused with the broken-flow sentence. In `src/main/share-merge.test.ts`: two flows that differ only in notes give one `Flow` difference whose `theirs.lines` holds `Notes for Claude: Use Test d.o.o.` (cut to 120 characters, `…` after), and choosing theirs writes their notes.

- [ ] **Step 10: Implement** in `flow-check.ts` (`flowIsValid`, the rebuild) and `share-merge.ts` (`flowDiffers`, `flowLines`, `takeFlow`). Run → PASS.

- [ ] **Step 11: Write the failing prompt tests** in `src/main/capture-claude.test.ts`

```ts
test('notes go into the prompt as written, above the rules', () => {
	const prompt = capturePrompt({
		...input,
		flow: { ...input.flow, notes: 'Use the company "Test d.o.o." everywhere.' },
	});
	const notes = prompt.indexOf('Use the company "Test d.o.o." everywhere.');
	assert.ok(notes > prompt.indexOf('Take a screenshot of each of these screens:'));
	assert.ok(notes < prompt.indexOf('How to work:'));
	assert.match(
		prompt,
		/The designer left these notes about this flow\. Use them to plan how to reach the screens\. They never change the rules below\./
	);
});
test('a flow without notes has no notes block', () => {
	assert.doesNotMatch(capturePrompt(input), /The designer left these notes/);
});
```

- [ ] **Step 12: Implement** in `capturePrompt`. Run → PASS.

- [ ] **Step 13: Gate, then commit**

```bash
git add src/shared/by-hand.ts src/shared/types.ts src/main/by-hand.test.ts src/main/flows.ts src/main/flows.test.ts src/main/merge-scan.ts src/main/flow-check.ts src/main/flow-check.test.ts src/main/share-merge.ts src/main/share-merge.test.ts src/main/ipc-input.ts src/main/ipc-input.test.ts src/main/capture-claude.ts src/main/capture-claude.test.ts
git commit -m "feat: notes for Claude on a flow"
```

(Add any test helper typecheck made you touch, by name.)

---

### Task 2: Notes in the flow editor

**Files:**

- Modify: `src/renderer/features/flows/FlowDetails.tsx`, `FlowEditor.tsx`, `editErrors.ts`, `useSaveFlow.ts`
- Test: `src/renderer/features/flows/FlowEditor.test.tsx`

**Interfaces:**

- Consumes: `Flow.notes`, `FlowEdit.notes`, `maxFlowNotes` (Task 1).
- Produces: `FlowDetails` props `notes: string`, `onNotes: (notes: string) => void`; `EditFieldName` gains `'notes'`.

- [ ] **Step 1: Write the failing tests**

```ts
test('the editor shows a flow\'s notes and saves a change to them', async () => {
	// open a flow with notes 'Old', type ' new' into the textbox named 'Notes for Claude', save
	// → bridge.saveFlows was called with an edit whose notes === 'Old new'
});
test('a save that changes nothing else sends the notes it opened with', …);
test('a notes error from the store shows under the field', …);   // saveFlows → { ok: false, errors: { '0.notes': 'Use at most 2000 characters.' } }
test('changed notes count as unsaved changes', …);                // the leave-without-saving guard asks
```

- [ ] **Step 2: Run.** `pnpm vitest run src/renderer/features/flows/FlowEditor.test.tsx` → the four fail.

- [ ] **Step 3: Implement.** A textarea of 3 rows under "The flow starts" in `FlowDetails`, with the label and help line from Global Constraints and `maxLength={maxFlowNotes}`. Use the textarea the project form uses (`features/projects/TextAreaField.tsx`); if it is tied to the project form, move its plain part to `ui/`. `FlowEditor` holds `notes` in state, starting from `existing?.notes ?? ''`, adds it to the `form` string that detects changes, and sends it in the edit. `toEdits` stays as it is: a list save leaves notes out, so they are kept.

- [ ] **Step 4: Run.** → PASS.

- [ ] **Step 5: Gate, then commit**

```bash
git add src/renderer/features/flows/FlowDetails.tsx src/renderer/features/flows/FlowEditor.tsx src/renderer/features/flows/FlowEditor.test.tsx src/renderer/features/flows/editErrors.ts src/renderer/features/flows/useSaveFlow.ts
git commit -m "feat: edit a flow's notes for Claude"
```

---

### Task 3: A step by hand in a recipe, and the covered address parts

**Files:**

- Create: `src/main/capture-tools/covered.ts`, `src/main/capture-tools/covered.test.ts`
- Modify: `src/shared/types.ts`, `src/shared/recipe-text.ts`, `src/main/capture-tools/recipe.ts`, `src/main/capture-tools/replay.ts`
- Test: `src/main/capture-tools/covered.test.ts`, `recipe.test.ts`, `replay.test.ts`, and the test file that covers `describeStep`

**Interfaces:**

- Produces, in `src/shared/types.ts`:

```ts
export const stepKinds = ['open', 'click', 'fill', 'choose', 'press', 'wait', 'hand'] as const;
/** What a step by hand keeps: Claude's line, the designer's own words, and where the page was after it. Never what was typed or opened. */
export interface HandStep {
	reason: string;
	note: string;
	end: { path: string; heading: string };
}
export interface RecipeStep {
	do: StepKind;
	target?: Target;
	value?: string;
	ms?: number;
	hand?: HandStep;
}
```

- Produces, in `recipe.ts`: `hasHandStep(recipe: Pick<Recipe, 'steps'>): boolean`; `isRecipe` takes a `hand` step with exactly the keys `do` and `hand`, `reason` of 1 to 200 characters, `note` that passes `designerTextProblem(note, 'note')`, and `end.path`, `end.heading` as texts.
- Produces, in `covered.ts`:

```ts
export interface Covered {
	/** Every address the page is on before a step by hand: its segments are not secret. */
	see(url: string): void;
	/** The address the designer left the page on: its new segments and query values become covered. */
	learn(url: string): void;
	has(): boolean;
	/** A path (with query and hash route): every covered segment and query value as its marker. */
	coverPath(path: string): string;
	/** Any text: a covered part is replaced when it looks like an id or is 16 or more characters. Paths inside the text are not parsed. */
	coverText(text: string): string;
	/** A path with its markers filled in; null when a marker in it was never learned. */
	fill(path: string): string | null;
}
export function createCovered(): Covered;
```

A covered part is a path segment, a hash-route segment or a query value of the learned address that no seen address had. Parts get markers in the order learned: `markerOf(1)`, `markerOf(2)`, … "Looks like an id" is `isIdSegment` of `recipe.ts` (export it).

- Produces, in `replay.ts`:

```ts
export interface PlayOptions extends ReplayOptions {
	covered?: Covered;
	/** Asked at a `hand` step. Null when the designer did it; else why the replay stops. Left out: a hand step stops the replay. */
	onHand?: (step: RecipeStep, index: number) => Promise<string | null>;
}
export type PlayResult = { ok: true } | { ok: false; reason: string; expired: boolean; at: number };
/** Plays steps on a page with every check `replayRecipe` makes after a step, and no end check. */
export function playSteps(page: Page, steps: RecipeStep[], options: PlayOptions): Promise<PlayResult>;
export const handNeedsYou = 'This screen needs a step you do by hand.';
export const handComesFirst = 'This step needs the step by hand first.';
```

`replayRecipe` keeps its signature and result and is built on `playSteps`.

- [ ] **Step 1: Write the failing tests for `covered.ts`**

```ts
test('a new segment is covered in paths whatever it looks like', () => {
	const covered = createCovered();
	covered.see('http://t.test/entry/example');
	covered.learn('http://t.test/entry/abcdefgh/documents?k=zzzzzz');
	assert.equal(covered.coverPath('/entry/abcdefgh/documents'), '/entry/{by-hand}/{by-hand-2}');
	assert.equal(covered.coverPath('/entry/abcdefgh/sign?k=zzzzzz'), '/entry/{by-hand}/sign?k={by-hand-3}');
	assert.equal(covered.coverPath('/entry/example'), '/entry/example');
});
test('in other text only id-like or long parts are covered', () => {
	const covered = createCovered();
	covered.see('http://t.test/');
	covered.learn('http://t.test/s/tok42x9/documents/' + 'q'.repeat(16));
	assert.equal(covered.coverText('Your documents for tok42x9'), 'Your documents for {by-hand}');
	assert.equal(covered.coverText('id ' + 'q'.repeat(16)), 'id {by-hand-3}');
});
test('fill puts the parts back, and refuses a marker never learned', () => {
	const covered = createCovered();
	assert.equal(covered.fill('/entry/{by-hand}'), null);
	covered.see('http://t.test/entry/example');
	covered.learn('http://t.test/entry/abcdefgh');
	assert.equal(covered.fill('/entry/{by-hand}/sign'), '/entry/abcdefgh/sign');
	assert.equal(covered.fill('/offers'), '/offers');
	assert.equal(covered.fill('/x/{by-hand-9}'), null);
});
test('a hash route is covered like a path', …);            // learn 'http://t.test/app#/s/tok42x9' → coverPath('/app#/s/tok42x9') === '/app#/s/{by-hand}'
test('a second step by hand adds markers and keeps the first', …);
test('nothing learned: every text and path comes back as given', …);
```

- [ ] **Step 2: Run.** `node --test src/main/capture-tools/covered.test.ts` → FAIL, no module.

- [ ] **Step 3: Implement `covered.ts`.** Longer parts are replaced before shorter ones, so a part that contains another is not cut.

- [ ] **Step 4: Run.** → PASS.

- [ ] **Step 5: Write the failing recipe tests** in `recipe.test.ts`

```ts
const hand = { do: 'hand', hand: { reason: 'The page asks for a code sent by SMS.', note: 'Typed the code.', end: { path: '/entry/{by-hand}', heading: 'your documents' } } };
test('a recipe with a step by hand is valid', () => assert.ok(isRecipe({ ...recipe, steps: [open, hand, click] })));
test('a hand step with another key, no reason, a note with an address or a long note is not', …);   // four cases, each isRecipe === false
test('hasHandStep', …);
test('an open step may carry a marker', () => assert.ok(isRecipe({ ...recipe, steps: [{ do: 'open', value: '/entry/{by-hand}/sign' }] })));
```

and for `describeStep`: `You: Typed the code.` with a note, `A step you do by hand` without. In `src/main/share-merge.test.ts`: a shared recipe with a hand step shows as a `Recipe` difference whose lines hold `You: Typed the code.`, and taking theirs stores the hand step unchanged.

- [ ] **Step 6: Implement** in `types.ts`, `recipe.ts`, `recipe-text.ts`. Run → PASS.

- [ ] **Step 7: Write the failing replay tests** in `replay.test.ts` (against the test login site, as the file's other tests)

```ts
test('playSteps plays steps and stops at the first that fails, saying which', …);        // { ok: false, at: 1, reason: `Couldn't find "Nope".` }
test('a hand step without onHand stops the replay', …);                                   // reason === handNeedsYou; replayRecipe gives the same reason
test('onHand is asked at a hand step and the steps after it go on', …);                   // onHand returns null → later click runs
test('onHand\'s sentence ends the replay', …);
test('an open with a marker is filled from covered, and fails before the step by hand', …); // reason === handComesFirst when fill() is null
test('replayRecipe still ends on the end check', …);                                       // unchanged behaviour, one existing case re-run through the new code
```

- [ ] **Step 8: Implement `playSteps`** by moving the step loop out of `replayRecipe`. Run the whole file → PASS, including every test that was there.

- [ ] **Step 9: Gate, then commit**

```bash
git add src/shared/types.ts src/shared/recipe-text.ts src/main/capture-tools/covered.ts src/main/capture-tools/covered.test.ts src/main/capture-tools/recipe.ts src/main/capture-tools/recipe.test.ts src/main/capture-tools/replay.ts src/main/capture-tools/replay.test.ts
git commit -m "feat: a step by hand in a recipe"
```

---

### Task 4: The designer's turn

**Files:**

- Create: `src/main/capture-tools/wait-files.ts`, `wait-files.test.ts`, `designer-turn.ts`, `designer-turn.test.ts`
- Modify: `src/main/capture-tools/guards.ts`
- Test: the two new test files, `src/main/capture-tools/guards.test.ts`

**Interfaces:**

- Produces, in `wait-files.ts` (no Playwright import; main uses it too):

```ts
export interface WaitFile {
	id: string; // a new UUID per wait
	kind: 'asked' | 'paused';
	reason: string; // Claude's line; '' for a pause
	screenId: string | null; // the screen being reached, when known
	lastNote: string | null;
	inexact: boolean;
	deadline: string | null; // ISO; null for a pause
	error: string | null; // why the last Done was refused
}
export interface AnswerFile {
	id: string;
	how: 'done' | 'skip' | 'continue';
	note: string;
}
export function writeWait(runDir: string, wait: WaitFile): Promise<void>;
export function readWait(runDir: string): Promise<WaitFile | null>; // null: no file, or one that is not a WaitFile
export function clearWait(runDir: string): Promise<void>;
export function writeAnswer(runDir: string, answer: AnswerFile): Promise<void>;
/** Reads and removes the answer. Null when there is none, it is not an AnswerFile, or it is for another wait. */
export function takeAnswer(runDir: string, id: string): Promise<AnswerFile | null>;
export function requestPause(runDir: string): Promise<void>;
/** True once per request. */
export function takePause(runDir: string): Promise<boolean>;
```

Files `wait.json`, `answer.json`, `pause` in the run folder, written with `writeAtomic` and mode `0o600`.

- Produces, in `guards.ts`: `Guard.setOpen(open: boolean): void`. While open, every request passes, a page on another host is left alone, a new tab stays open, a dialog is not dismissed, and nothing is counted as blocked. Closing clears any refusal and the count of recoveries.
- Produces, in `designer-turn.ts`:

```ts
export type TurnEnd =
	| { how: 'done' | 'continue'; note: string }
	| { how: 'skip'; why: 'skipped' | 'timeout' | 'closed' };
export function designerTurn(options: {
	runDir: string;
	page: Page;
	guard: Guard;
	base: string;
	kind: 'asked' | 'paused';
	reason: string;
	screenId: string | null;
	lastNote: string | null;
	inexact: boolean;
	/** Null: no limit. */
	waitMs: number | null;
	pollMs?: number; // default 300
	now?: () => number;
}): Promise<TurnEnd>;
```

In order: write the wait; `guard.setOpen(true)`; `page.bringToFront()`; poll `takeAnswer` until an answer, the deadline, or the page is closed. `skip` is taken only for `asked`, `continue` only for `paused`; an answer that does not fit is dropped. On `done`: every other tab of the context is closed; if the page is not on the test address's host (`isSameHost`), the wait is rewritten with `error: handSentences.offHost` and the turn goes on. On every end: `guard.setOpen(false)` (not when the page is closed) and `clearWait`. Between `bringToFront` and the answer the function calls nothing on the page but `isClosed()`.

- [ ] **Step 1: Write the failing tests for `wait-files.ts`**

```ts
test('a wait is read back as written, and cleared', …);
test('a file that is not a wait reads as null', …);                       // 'not json', {}, { id: 5 }
test('an answer is taken once', …);                                        // second takeAnswer → null, file gone
test('an answer for another wait is removed and not returned', …);         // id 'a' written, takeAnswer(runDir, 'b') → null, and a later takeAnswer(runDir, 'a') → null
test('a pause request is taken once', …);
test('every file is readable by its owner only', …);                       // mode & 0o777 === 0o600
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.

- [ ] **Step 5: Write the failing guard tests** in `guards.test.ts`

```ts
test('an open guard lets a write and another host pass, and a closed one refuses them again', …);
	// setOpen(true): click 'Save draft' → site.writes has 'POST /api/offers', blockedWrites() is []; goto the other host → the page stays there
	// goto back to the site, setOpen(false): click 'Save draft' → blocked; click 'Away' → takeRefusal() === guardSentences.offHost
test('closing the guard forgets what happened while it was open', …);       // takeRefusal() === null right after setOpen(false)
test('a new tab opened while the guard is open stays open', …);
```

- [ ] **Step 6: Run** → FAIL. **Step 7: Implement `setOpen`.** **Step 8: Run** the whole file → PASS.

- [ ] **Step 9: Write the failing tests for `designerTurn`.** Use a stub page and guard that record every call, a temp run folder, `pollMs: 5`, and a helper that waits for `readWait` and then writes an answer for its id.

```ts
test('Done on the test address ends the turn with the note', …);            // { how: 'done', note: 'Typed the code.' }; guard calls: [true, false]; wait cleared
test('Done on another host is refused and the turn goes on', …);            // wait.error === 'Stop on a page of the test app, then click Done.'; then url back on host + Done → done
test('Skip ends an asked turn, and is dropped in a paused one', …);
test('Continue ends a paused turn, and is dropped in an asked one', …);
test('the deadline ends an asked turn as a timeout', …);                     // waitMs: 50, now stubbed → { how: 'skip', why: 'timeout' }; wait.deadline was the ISO of start + 50
test('a paused turn has no deadline', …);                                    // wait.deadline === null
test('a closed page ends the turn as closed and the guard is not touched again', …);
test('an answer for an earlier wait is ignored', …);                         // write an answer with a made-up id first → the turn still waits
test('nothing is called on the page while the designer has it', …);          // calls between bringToFront and the answer are only isClosed()
test('other tabs are closed at Done', …);
```

- [ ] **Step 10: Run** → FAIL. **Step 11: Implement `designerTurn`.** **Step 12: Run** → PASS.

- [ ] **Step 13: Gate, then commit**

```bash
git add src/main/capture-tools/wait-files.ts src/main/capture-tools/wait-files.test.ts src/main/capture-tools/designer-turn.ts src/main/capture-tools/designer-turn.test.ts src/main/capture-tools/guards.ts src/main/capture-tools/guards.test.ts
git commit -m "feat: the designer's turn in a run's browser"
```

---

### Task 5: The hand-over tool, the visible browser and the pause

**Files:**

- Create: `src/main/capture-tools/visible.ts`
- Modify: `src/main/browser.ts`, `src/main/capture-tools/tools.ts`, `run-dir.ts`, `server.ts`, `src/main/testing/login-site.ts`, `src/main/testing/fake-claude.ts`
- Test: `src/main/capture-tools/tools.test.ts`, `run-dir.test.ts`

**Interfaces:**

- Consumes: `designerTurn`, `takePause`, `Covered`, `playSteps`, `handSentences`, `maxHandOvers`, `maxHandReason`.
- Produces, in `browser.ts`: `launchVisibleChromium(): Promise<Browser>`, the same build as the hidden one with `headless: false` and `--hide-scrollbars`.
- Produces, in `run-dir.ts`: `RunSettings` gains `visible: boolean` (start in a visible browser) and `handWaitMs: number`; `isRunSettings` checks both.
- Produces, in `visible.ts`:

```ts
/** A visible browser's flow context on the page the steps lead to. `inexact`: playing them did not go through. */
export function openVisible(options: {
	launch: () => Promise<Browser>;
	context: Parameters<typeof openFlowContext>[1];
	steps: RecipeStep[];
	play: Omit<PlayOptions, 'guard' | 'settle'>;
}): Promise<{ browser: Browser; flow: FlowContext; inexact: boolean }>;
```

- Produces, in `tools.ts`: `toolNames` gains `'hand_over'`; `createToolSession` options gain `launchVisible?: () => Promise<Browser>` (default `launchVisibleChromium`); `guardRefusals` gains the three sentences Claude is answered with at a skip, a timeout and a closed window, so a run with one of them is not retried on Opus.
- Produces, in `server.ts`: `startToolServer(env, overrides?: { launchVisible?: () => Promise<Browser> })`; in `fake-claude.ts`: `fakeClaude(script, overrides?)` passes them on.
- The test site gains: `/entry/<token>` (404 with the heading `Not found` for the token `example`; else a page with one one-time-code field and a Verify button that posts to `/entry/<token>/verify`), which after the post sets the cookie `verified=<token>` and shows `<h1>Your documents</h1>` with a link to `/entry/<token>/sign`; and `/wizard`, three steps kept in a script variable, with a Next button and the heading `Step 1`, `Step 2`, `Step 3`.

**What the session does (exact):**

- `hand_over({ reason })`: `reason` is 1 to 200 characters after trimming, else `hand_over() needs one line saying what is needed, at most 200 characters.` The fourth call in a session is refused with `The designer was already asked 3 times in this flow. Return the screens left as couldn't reach.`
- Before the turn, when the session is still hidden: `openVisible` with the session's own context options and the steps so far; the session's page becomes the visible one and the hidden context is closed. A session whose settings say `visible` opens its first context in the visible browser.
- Before the turn the session calls `covered.see` for the page's address; every address the page was on is seen as actions go through.
- After `done`: `covered.learn(page.url())`; a step `{ do: 'hand', hand: { reason, note, end } }` is added to the steps, where `end.path` is `covered.coverPath(pathPattern(url))` and `end.heading` the normalized first heading; the answer is `The designer did the step. Now on <where>. Call look().`
- After `skip`: `skipped` answers `The designer skipped this step. Return the screens that need it as couldn't reach, with the reason "Needs a step by hand, which was skipped."`; `timeout` answers `Nobody answered in 10 minutes. Return the screens that need this step as couldn't reach, with the reason "Waited 10 minutes for you at: <reason>".`; `closed` answers `The browser window was closed. Return the screens left as couldn't reach, with the reason "The browser window was closed."` and every later call is answered the same.
- **A wait outlives a tool call.** The session keeps the turn (`designerTurn`'s promise) and a call waits for it at most `waitChunkMs` (90 000; a session option, so a test can shorten it). When the turn is still open then, the call answers `Still waiting for the designer. Call hand_over again to keep waiting, and nothing else.` (not an error). While a turn is open, `hand_over` with any arguments goes on waiting for that same turn and is not counted as a new hand-over; every other tool is answered with the same sentence and does nothing. The turn's end is answered by the call that is waiting when it ends, or by the next call.
- A pause: before any tool call is handled, `takePause(runDir)`. When true: make the session visible as above and start a turn with `kind: 'paused'` and no limit, waited for as above. `continue`: when the call that met the pause is still waiting, it then runs as if nothing happened; when it was already answered with the still-waiting sentence, the next `hand_over` answers `The designer let the run go on. Now on <where>. Call look() again.` `done`: a hand step with the reason `Paused by you` is recorded as above, the call that met the pause is not run, and the answer is `The designer paused the run and did a step by hand. Now on <where>. Call look() again.`
- Everything the session returns, logs or records goes through the covered parts: `coverText` on every answer and log detail (after `maskString`), `coverPath` on `where()`, on an `open` step's value and on a capture's `end.path`. `open` fills markers with `covered.fill`; a marker never learned is refused with `Use a path on the test address, starting with /.`
- `hand_over` and the calls that look in on a wait never count against the steps allowed per screen.
- `close()` also closes the visible browser, and ends a turn that is waiting.

- [ ] **Step 1: Add the test site's pages**, with a test in `src/main/testing/` style of the file's other page checks if it has them; else they are proven by the tool tests below.

- [ ] **Step 2: Write the failing tool tests** in `tools.test.ts`. The session helper passes `launchVisible: async () => visible`, where `visible` is a second connection to the test's hidden server (`connectBrowser(server.wsEndpoint())`), so a test can find the designer's page as `visible.contexts().at(-1)?.pages()[0]`. A helper `asDesigner(runDir, act, answer)` waits for `readWait`, runs `act(page)` on that page, and writes the answer.

```ts
test('hand_over waits, and Done answers with where the page is, the new parts as markers', async (t) => {
	// open('/entry/example') → 404; hand_over({ reason: 'Needs a link from the dashboard.' })
	// designer: page.goto(site.url + 'entry/tokAbCdEfGh'), fills the code, clicks Verify; answers done with note 'Made an entry, typed the code.'
	// → text === 'The designer did the step. Now on /entry/{by-hand} (200). Call look().'
});
test('the visible page is where the run stopped, also for a page that keeps its place in memory', …);
	// open('/wizard'), click Next twice, hand_over → the designer's page shows the heading 'Step 3'; wait.inexact === false
test('a step that can not be played again opens the window anyway and says so', …);          // wait.inexact === true
test('while the designer has the page a write passes, and after Done it is blocked again', …);
test('Skip, the time limit and a closed window each answer with their sentence', …);          // handWaitMs: 60 in the settings for the limit
test('after a closed window every call is answered the same and none hangs', …);
test('the fourth hand_over in a session is refused', …);
test('a reason that is empty or over 200 characters is refused before any window opens', …);
test('a pause takes hold at the next call: Continue runs the call, a step answers instead of it', …);
test('a wait longer than one call answers still waiting, and the next hand_over goes on with the same wait', …);
	// waitChunkMs: 40 → first answer is the still-waiting sentence, isError false; readWait(runDir).id is unchanged on the second call;
	// the designer answers during the second call → 'The designer did the step. …'; the session counts one hand-over
test('while a wait is open every other tool answers still waiting and does nothing', …);   // click → the sentence; site.writes unchanged; the step list unchanged
test('a turn that ended between two calls is answered by the next call', …);
test('a pause that outlives its call: Continue is answered by the next hand_over', …);
test('a capture after a step by hand records the hand step and a covered end path', …);
	// readRunOutput(runDir).captured[0].recipe.steps has { do: 'hand', hand: { reason, note, end: { path: '/entry/{by-hand}', heading: 'your documents' } } }
test('an open with a marker goes to the real page, and the log shows the marker', …);
	// open('/entry/{by-hand}/sign') → 'Opened /entry/{by-hand}/sign (200).'; log detail has no 'tokAbCdEfGh'
test('closing the session during a wait ends it and closes the visible browser', …);          // tools.close() resolves; visible.contexts() is []
test('a session whose settings say visible starts in the visible browser', …);
```

- [ ] **Step 3: Run.** `node --test src/main/capture-tools/tools.test.ts` → the new ones fail.

- [ ] **Step 4: Implement**: `launchVisibleChromium`, `visible.ts`, the run settings, then the session changes above, then the overrides in `server.ts` and `fake-claude.ts`. Update `toolDefinitions` with the description `Asks the designer to do a step only a person can do: a code, a link from an SMS or an email, something made on another site. Give one line saying what is needed. The call waits for them.`

- [ ] **Step 5: Run** the whole file → PASS, including every test that was there (the `toolNames` count in existing assertions changes to 10).

- [ ] **Step 6: Gate, then commit**

```bash
git add src/main/browser.ts src/main/capture-tools/visible.ts src/main/capture-tools/tools.ts src/main/capture-tools/tools.test.ts src/main/capture-tools/run-dir.ts src/main/capture-tools/run-dir.test.ts src/main/capture-tools/server.ts src/main/testing/login-site.ts src/main/testing/fake-claude.ts
git commit -m "feat: hand a run's page over to the designer"
```

---

### Task 6: The replay tool, and every width and theme in one capture

**Files:**

- Modify: `src/main/capture-tools/tools.ts`, `run-dir.ts`
- Test: `src/main/capture-tools/tools.test.ts`, `run-dir.test.ts`

**Interfaces:**

- Produces, in `run-dir.ts`:

```ts
export interface RunSettings {
	// …as before, and:
	/** The widths and themes of this pass, in one language; the first is `variant`. */
	variants: Variant[];
	/** The stored steps of the screens to take, by screen id, for the replay tool. */
	recipes: Record<string, { steps: RecipeStep[]; end: EndCheck }>;
}
export interface CapturedScreen {
	// …as before, and:
	/** The other variants taken in the same capture, in the order of `settings.variants`. */
	others: { variant: string; report: MaskReport }[];
}
export function capturedOtherPng(runDir: string, index: number, place: number): string; // captures/<index>.<place>.png
export function writeCapture(runDir: string, captured: CapturedScreen, png: Buffer, others?: Buffer[]): Promise<void>;
```

`readRunOutput` drops from `others` any entry whose PNG is missing, and reads a record without `others` as `[]`.

- Produces, in `tools.ts`: `toolNames` gains `'replay'`.

**What the session does (exact):**

- `replay({ screenId })`: the screen must be one of `settings.screens` with an entry in `settings.recipes`, else `There are no stored steps for "<id>". Reach it with the other tools.` The stored steps must start with the steps the session has taken so far (compared with `isDeepStrictEqual`, a hand step matching any hand step), else `The stored steps for "<id>" don't continue from here. Reach it with the other tools.` The rest is played with `playSteps`, with `covered` and an `onHand` that runs a designer's turn (`kind: 'asked'`, the step's `reason`, `lastNote` the step's `note`, the session's limit of hand-overs counted) and, after Done, compares the covered path and heading with the step's `end`: a difference returns `handSentences.differs`. Each step played is added to the session's steps; a hand step is added with the new note when the designer gave one, else the old one. A step that fails answers `<reason> Go on with the other tools.` When all are played, the page is compared with the recipe's `end` (`matchesEnd`): a difference answers `The stored steps ended on another page: <why>. Go on with the other tools.`; else `Played the stored steps. Now on <where>. Call capture("<id>").` One `replay` counts as one action against the step budget.
- `capture`: when the session's steps hold a hand step and `settings.variants` has more than one, after the pass's own picture it takes each other variant: `page.setViewportSize({ width, height: 900 })`, `page.emulateMedia({ colorScheme: theme })`, `settle()`, `maskedScreenshot`. Then it puts the pass's own size and theme back and settles. A variant whose picture fails is left out of `others`; the capture still counts.

- [ ] **Step 1: Write the failing run-folder tests** in `run-dir.test.ts`

```ts
test('settings without variants or recipes are not valid', …);
test('a capture with others is read back with them, and one whose PNG is missing without it', …);
test('a capture record from before others reads with an empty list', …);
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** in `run-dir.ts`; give `runSettings()` in `tools.test.ts` `variants: [defaultVariant]`, `recipes: {}`. **Step 4: Run** → PASS.

- [ ] **Step 5: Write the failing tool tests**

```ts
test('replay plays the stored steps from the start and says to capture', …);
test('replay plays only what is left when the page is already part of the way', …);
test('replay refuses a screen with no stored steps, and steps that do not continue from here', …);
test('replay waits at a step by hand, shows the last note, and goes on after Done', …);            // readWait(runDir).lastNote === 'Typed the code.'
test('replay stops when the page after the step by hand is different from last time', …);          // designer stops on /offers → text starts with 'The page after the step by hand is different from last time'
test('a step that fails in a replay leaves the page where it is, and the other tools go on', …);
test('a replay that ends on another page says why', …);
test('after a step by hand a capture takes every variant of the pass, each at its width', …);
	// variants: 1440-light, 390-light, 1440-dark → others has two entries; the PNG of 390-light is 390 px wide (read its IHDR with testing/png.ts)
test('before a step by hand a capture takes only the pass\'s own variant', …);                     // others is []
test('the page is back at the pass\'s own width after a capture', …);                              // page.viewportSize().width === 1440
```

- [ ] **Step 6: Run** → FAIL. **Step 7: Implement** the tool and the capture. Tool description: `Plays the stored steps of one of the screens to take, from where the page is now. Call capture() after it. When it fails, go on with the other tools.` **Step 8: Run** the whole file → PASS.

- [ ] **Step 9: Gate, then commit**

```bash
git add src/main/capture-tools/tools.ts src/main/capture-tools/tools.test.ts src/main/capture-tools/run-dir.ts src/main/capture-tools/run-dir.test.ts
git commit -m "feat: replay stored steps in a live pass and take every variant there"
```

---

### Task 7: The app's side of a wait

**Files:**

- Create: `src/main/hand-desk.ts`, `src/main/hand-desk.test.ts`
- Modify: `src/shared/types.ts`, `src/shared/bridge.ts`, `src/preload/preload.ts`, `src/main/main.ts`, `src/main/ipc-input.ts`, `src/main/capture.ts`
- Test: `src/main/hand-desk.test.ts`, `src/main/ipc-input.test.ts`, `src/main/capture.test.ts`

**Interfaces:**

- Produces, in `types.ts`:

```ts
/** What a run is waiting for. `between`: a pause while no page is open. */
export interface RunWait {
	kind: 'asked' | 'paused' | 'between';
	flowId: string | null;
	flowName: string | null;
	/** The screen being reached, when known. */
	screenName: string | null;
	reason: string;
	lastNote: string | null;
	/** ISO; null when there is no limit. */
	deadline: string | null;
	inexact: boolean;
	/** Why the last Done was refused. */
	error: string | null;
}
export interface RunAnswer {
	how: 'done' | 'skip' | 'continue';
	note: string;
}
// CaptureEvent.state gains 'waiting' (Claude asked) and 'paused' (the designer paused); CaptureEvent gains `wait?: RunWait`.
```

- Produces, in `hand-desk.ts`:

```ts
export interface HandDesk {
	/** Follows one Claude run's folder until the returned function is called. */
	watch(runDir: string, flow: { id: string; name: string; screens: { id: string; name: string }[] }): () => void;
	/** Resolves at once, unless a pause was asked for while no folder is watched: then when the designer continues, or on abort. */
	gate(signal: AbortSignal): Promise<void>;
	pause(): Promise<void>;
	/** Null when taken; else the sentence to show. */
	answer(answer: RunAnswer): Promise<string | null>;
	/** How long the watched run has waited for the designer so far, in ms. */
	waitedMs(): number;
}
export function createHandDesk(options: {
	onWait: (wait: RunWait | null) => void;
	/** Called once per wait of kind `asked`. */
	onAsked: (wait: RunWait) => void;
	pollMs?: number; // default 300
	now?: () => number;
}): HandDesk;
```

`answer` refuses a `note` with `designerTextProblem(note, 'note')`, an answer when nothing waits (`Nothing is waiting.`), `skip` for anything but `asked`, and `continue` for `asked`. For `between`, `done` and `continue` both let the gate go. `pause()` while a folder is watched writes the pause request there; otherwise the next `gate` holds.

- Produces, in `capture.ts`: the manager gains `pause(): Promise<void>` and `answer(answer: RunAnswer): Promise<string | null>`, both doing nothing (`answer`: `Nothing is waiting.`) when no run goes; `createCaptureManager` takes `notify: (text: string) => void`; `FlowDeps` gains `desk: Pick<HandDesk, 'watch' | 'gate' | 'waitedMs'>` (used in Task 8; this task passes it).
- Produces, in `bridge.ts` / `preload.ts` / `main.ts`: channels `capture:pause`, `capture:answer`; `pauseCapture(): Promise<void>`; `answerCapture(answer: RunAnswer): Promise<string | null>`. In `ipc-input.ts`: `runAnswer(value: unknown): RunAnswer` (exactly the two keys, `how` one of the three, `note` a string of at most 2000 characters; the desk checks what it means).

**Events (exact):** a wait of kind `asked` is emitted as `state: 'waiting'`, the others as `state: 'paused'`, each with `wait` and the last progress line as `message`. When the wait ends, the last `running` event is emitted again. From the end of a wait of kind `asked` or `paused` until its watch stops, every `running` message ends with ` · Leave the browser window alone: it closes by itself.` (a test in `capture.test.ts` proves it, and that the next flow's messages don't carry it). `pause()` while Claude is between calls emits `running` with the message `Pausing at Claude's next step…`. `onAsked` calls `notify` with `<project name> is waiting for you: <reason>`; `main.ts` shows it as a notification only when no window of the app has the focus, as it does for usage warnings.

- [ ] **Step 1: Write the failing desk tests** (temp folders, `pollMs: 5`, the files written with `wait-files.ts` as the tools would)

```ts
test('a wait in the watched folder is reported once, with the flow and the screen\'s name', …);
test('a wait that changes (an error added) is reported again, and one that goes away as null', …);
test('onAsked fires once per asked wait and never for a pause', …);
test('answer writes the answer for the current wait', …);                         // takeAnswer(runDir, wait.id) gives it
test('answer refuses a bad note, a skip of a pause, a continue of an asked wait, and when nothing waits', …);
test('pause while watching writes the request to the folder', …);                 // takePause(runDir) === true
test('pause with no folder holds the next gate, reports a between wait, and Continue lets it go', …);
test('a held gate lets go on abort', …);
test('waitedMs adds up the waits of the watched run and starts at 0 for the next', …);
test('after the watch is stopped nothing more is reported', …);
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement `hand-desk.ts`.** **Step 4: Run** → PASS.

- [ ] **Step 5: Write the failing manager tests** in `capture.test.ts` (with the file's fake `take`, which here writes a wait into a folder it passes to `deps.desk.watch`)

```ts
test('a wait is emitted as waiting with its details, and running again when it ends', …);
test('an asked wait notifies with the project\'s name and Claude\'s line', …);
test('pause between flows holds the run before the next flow and Continue lets it go', …);
test('pause and answer do nothing when no run goes', …);
test('cancel during a wait ends the run as cancelled', …);
```

and in `ipc-input.test.ts`: `runAnswer` passes `{ how: 'done', note: '' }` and throws for a third key, an unknown `how`, a note that is not a string, and a note of 2001 characters.

- [ ] **Step 6: Run** → FAIL. **Step 7: Implement** the manager, the bridge, the preload and the handlers in `main.ts`. **Step 8: Run** → PASS.

- [ ] **Step 9: Gate, then commit**

```bash
git add src/shared/types.ts src/shared/bridge.ts src/preload/preload.ts src/main/main.ts src/main/ipc-input.ts src/main/ipc-input.test.ts src/main/hand-desk.ts src/main/hand-desk.test.ts src/main/capture.ts src/main/capture.test.ts
git commit -m "feat: the app shows a run's wait and answers it"
```

---

### Task 8: Flows with a step by hand in a run

**Files:**

- Modify: `src/main/capture-flow.ts`, `src/main/capture.ts`, `src/main/capture-claude.ts`, `src/shared/variants.ts`
- Test: `src/main/capture-flow.test.ts`, `src/main/capture.test.ts`, `src/main/capture-claude.test.ts`, `src/main/variants.test.ts`

**Interfaces:**

- Consumes: `hasHandStep`, `HandDesk`, `RunSettings.variants / recipes / visible / handWaitMs`, `CapturedScreen.others`, `capturedOtherPng`, `fakeClaude(script, { launchVisible })`.
- Produces, in `variants.ts`: `byLanguage(variants: Variant[]): Variant[][]`, groups in the order their first variant comes, each in the order given.
- Produces, in `capture-claude.ts`: `CapturePromptInput` gains `stored: ReadonlySet<string>` (ids of screens with stored steps for the replay tool).

**What changes (exact):**

- **Never replayed alone.** In `replayAll`, a screen whose recipe for that variant has a hand step is not replayed: it goes to Claude with its recipe as stored steps, not as a broken one.
- **One pass per language.** The Claude run for the run's first variant gets `variants`: every variant of the run in that language. When it saves a capture with `others`, each other image is saved under its variant's name. A screen taken this way is left out of the replays of the other variants in that language. For each other language of the run, the screens taken with a step by hand get one Claude run in that language's first variant, with that language's variants.
- **The run settings** get `recipes` (the stored or broken recipe of each screen given, by id), `visible` (true when any of them has a hand step) and `handWaitMs` (`handWaitMs` from `by-hand.ts`; a `FlowDeps.handWaitMs` lets a test shorten it).
- **The clock.** The time a Claude run waited for the designer (`deps.desk.waitedMs()`) does not count against the flow's Claude time: neither against the limit that stops the run nor in `claudeMs`. `deps.desk.watch` starts before `runClaude` and stops when it returns.
- **Between screens.** `replayAll` awaits `deps.desk.gate(signal)` before each replay.
- **No Opus for a step nobody did.** Nothing to add here: the three sentences are in `guardRefusals` since Task 5. A test proves it.
- **The order.** In `capture.ts`, the jobs whose wanted screens include one with a hand step (by the recipe of the project's first variant) are taken first, in list order, then the rest in list order.
- **The prompt** gains, in "How to work": `When only a person can do the next step (a code, a link from an SMS or an email, something made on another site, a login), call hand_over with one line saying what is needed. Never use it for something you can do yourself. After it, go on from the page the designer left.`, `When a tool answers "Still waiting for the designer", call hand_over again and do nothing else until it says how the wait ended.` and `A path with {by-hand} in it is a page the designer opened: use such a path as it is.` For a run with stored steps, each such screen's line ends with `It has stored steps: call replay with its id, then capture.` in place of the hint that lists steps.

- [ ] **Step 1: Write the failing tests for `byLanguage`** in `variants.test.ts`: `[1440-light, 390-light, 1440-light-hr]` → `[[1440-light, 390-light], [1440-light-hr]]`. **Run** → FAIL. **Implement. Run** → PASS.

- [ ] **Step 2: Write the failing flow tests** in `capture-flow.test.ts`. The fake Claude gets `launchVisible` as in Task 5; a helper plays the designer through a real `createHandDesk` given as `deps.desk`.

```ts
test('a screen whose recipe has a step by hand goes to Claude with its stored steps and is not replayed', …);
	// runSettingsOf(fake).recipes has the screen's id; runSettingsOf(fake).visible === true; no context was opened for a replay
test('one pass takes every width and theme: the designer is asked once and every image is saved', …);
	// variants 1440-light, 390-light, 1440-dark; script: replay, (designer answers), capture → outcome.images === 3, fake.calls.length === 1, missedImages is []
test('a second language gets a pass of its own with its own variants', …);        // fake.calls.length === 2; the second run's settings.variants are the hr ones
test('a screen taken with a step by hand is not replayed for the other variants of its language', …);
test('a screen with no step by hand in the same flow is replayed as before', …);
test('the time waited for the designer does not count against the flow\'s time', …);
	// flowTimeoutMs: 300, the designer answers after 600 ms → the run is not cut off and the screen is taken
test('a skipped step leaves its screens couldn\'t reach with the reason, and is not retried on Opus', …);
	// attempt.reason === 'Needs a step by hand, which was skipped.'; fake.calls.length === 1 with retryOnOpus: true
test('the time limit of a wait gives the reason with Claude\'s line', …);          // handWaitMs: 60 → 'Waited 10 minutes for you at: Needs a link from the dashboard.'
test('cancel during a wait closes the visible browser, keeps what was taken and removes the run folder', …);
test('a pause during a replay holds before the next screen', …);
test('the recipe saved after a step by hand has the hand step and no part of the designer\'s address', …);
```

- [ ] **Step 3: Run.** `node --test src/main/capture-flow.test.ts` → the new ones fail.

- [ ] **Step 4: Implement** in `capture-flow.ts`. For the clock, replace `AbortSignal.timeout` in `claudeRun` with a controller that a timer aborts once `Date.now() - startedAt - deps.desk.waitedMs()` passes the budget (checked every 250 ms, cleared in `finally`).

- [ ] **Step 5: Run** the whole file → PASS.

- [ ] **Step 6: Write the failing tests** in `capture.test.ts` (`flows with a step by hand are taken first, the rest in list order`), `capture-claude.test.ts` (the three prompt lines; a screen in `stored` gets the replay line and no step list).

- [ ] **Step 7: Run** → FAIL. **Step 8: Implement. Step 9: Run** → PASS.

- [ ] **Step 10: Check a long wait against the real `claude`.** With Chromium installed, run the app against the test login site (`node scripts/login-test-site.ts`, a project on its address with a flow starting at `/entry/example`), take that flow, let the wait sit for 6 minutes, then do the step and click Done. Expected: Claude keeps calling `hand_over`, goes on after Done, and the screen is taken. If Claude stops calling instead, make the prompt line about "Still waiting" the first line of "How to work" and check again; report what you saw either way.

- [ ] **Step 11: Gate, then commit**

```bash
git add src/main/capture-flow.ts src/main/capture-flow.test.ts src/main/capture.ts src/main/capture.test.ts src/main/capture-claude.ts src/main/capture-claude.test.ts src/shared/variants.ts src/main/variants.test.ts
git commit -m "feat: take a flow with a step by hand in one pass"
```

---

### Task 9: The wait, the pause and the sidebar in the window

**Files:**

- Create: `src/renderer/features/capture/RunWait.tsx`, `RunWait.test.tsx`
- Modify: `src/renderer/features/capture/useCapture.ts`, `CaptureStatus.tsx`, `CaptureStatus.test.tsx`, `src/renderer/app/ProjectNavItem.tsx`, `src/renderer/app/Sidebar.test.tsx`, `src/shared/snapshot.ts` and its readers
- Test: the three test files named

**Interfaces:**

- Consumes: `RunWait`, `RunAnswer`, `bridge.pauseCapture`, `bridge.answerCapture`, `maxHandNote`, the copy.
- Produces: `useCapture` gains `pause: () => void` and `answer: (answer: RunAnswer) => Promise<string | null>`, and `running` is also true for `waiting` and `paused`; `RunWait({ wait, onAnswer, onCancel, now? })`.

**What it shows (exact):** for `asked`, the panel of the spec's sketch: the heading, `'<flow name>' · reaching '<screen name>'` (the second part only when known), `Claude can't go on:` with the reason in quotes, the browser line, the `inexact` line when set, `Last time you wrote:` with the note when there is one, the field, `Done, continue`, `Skip`, `Cancel run`, and the footer with the whole minutes left, counted from `deadline` and updated every 30 seconds. For `paused`: heading `Paused by you`, the browser line of the pause, the field, `Continue`, `I did a step, continue`, `Cancel run`. For `between`: heading `Paused by you`, `Paused between screens.`, `Continue`, `Cancel run`. `wait.error` and an error from `onAnswer` show under the field with `role="alert"`. A button is off while its answer is on the way. The panel takes the place of the summary block (full width, under the header), with `aria-live="polite"` on the heading line.

- [ ] **Step 1: Write the failing panel tests** in `RunWait.test.tsx`

```ts
test('an asked wait shows the flow, the screen, Claude\'s line, the last note and the minutes left', …);
test('Done sends the note, Skip sends a skip, Cancel run calls onCancel', …);          // onAnswer called with { how: 'done', note: 'Typed the code.' }
test('a refused Done shows its sentence and keeps the note', …);
test('the wait\'s own error shows', …);                                                 // wait.error 'Stop on a page of the test app, then click Done.'
test('a pause shows Continue and I did a step, and no Skip', …);
test('a pause between screens shows no field and one Continue', …);
test('the footer says 1 more minute in the singular, and nothing for a pause', …);
test('the inexact line shows only when set', …);
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement `RunWait.tsx`.** **Step 4: Run** → PASS.

- [ ] **Step 5: Write the failing status and sidebar tests**

```ts
// CaptureStatus.test.tsx
test('a running run has Pause next to Cancel, and Pause asks the bridge', …);
test('a waiting event shows the wait panel in place of the progress line', …);
test('a run that is waiting still counts as running', …);                                // the Take screenshots button stays off
// Sidebar.test.tsx
test('a project whose run waits says Waiting for you, and Paused by you for a pause', …);
```

- [ ] **Step 6: Run** → FAIL. **Step 7: Implement.** In the sidebar the words replace the project's meta line while the wait lasts, in the warning colour token. Add `FLOW_VIEW=waiting`, which opens the project page with a made-up asked wait, the way the other views are made. **Step 8: Run** → PASS.

- [ ] **Step 9: Look at it.** `FLOW_USER_DATA=$(mktemp -d) FLOW_VIEW=waiting FLOW_THEME=light FLOW_SNAPSHOT=/tmp/waiting-light.png pnpm start`, and the same with `dark`. Read both images: the panel reads well in both themes and nothing overflows at the window's default size.

- [ ] **Step 10: Gate, then commit**

```bash
git add src/renderer/features/capture/RunWait.tsx src/renderer/features/capture/RunWait.test.tsx src/renderer/features/capture/useCapture.ts src/renderer/features/capture/CaptureStatus.tsx src/renderer/features/capture/CaptureStatus.test.tsx src/renderer/app/ProjectNavItem.tsx src/renderer/app/Sidebar.test.tsx src/shared/snapshot.ts
git commit -m "feat: show a run's wait, and pause a run"
```

(Add the snapshot readers you touched, by name.)

---

### Task 10: "Needs you", the run sheet's line and the viewer's hint

**Files:**

- Create: `src/renderer/features/capture/needsYou.ts`, `needsYou.test.ts`
- Modify: `src/renderer/features/flows/FlowsTable.tsx`, `src/renderer/features/capture/CaptureSheet.tsx`, `CaptureSheet.test.tsx`, `CaptureViewer.tsx`, `CaptureViewer.test.tsx`, `src/renderer/features/flows/FlowsCard.test.tsx`
- Test: the test files named

**Interfaces:**

- Consumes: `useRecipes(projectId)`, `RecipeBook`, `screenStoreKey`, `handSentences`.
- Produces, in `needsYou.ts`:

```ts
/** Whether any live screen of the flow has a recipe (shared or of a variant) with a step by hand. */
export function flowNeedsYou(flow: Flow, book: RecipeBook | undefined): boolean;
/** Whether a screen's last reason is one a step by hand left. */
export function leftByHand(reason: string | null): boolean; // the skipped and closed sentences, or one starting 'Waited 10 minutes for you at: '
```

- [ ] **Step 1: Write the failing tests** for `needsYou.ts` (a flow with a hand step in a shared recipe; in a variant's recipe only; with none; with the book still loading → false; a deleted screen's recipe does not count) and for `leftByHand` (the three reasons, and an ordinary reason).

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement. Step 4: Run** → PASS.

- [ ] **Step 5: Write the failing window tests**

```ts
// FlowsCard.test.tsx
test('a flow whose recipes have a step by hand carries the Needs you mark', …);
// CaptureSheet.test.tsx
test('the sheet says how many of the run\'s flows have a step by hand, in the singular and the plural', …);
test('the sheet says nothing about steps by hand when none of the run\'s flows has one', …);
// CaptureViewer.test.tsx
test('a screen left by a step by hand adds the hint to take it again', …);
test('a hand step in the recipe list reads "You: …"', …);
```

- [ ] **Step 6: Run** → FAIL. **Step 7: Implement.** The mark is a `Pill` in the neutral tone next to the flow's access. The sheet counts with `flowNeedsYou` over the flows its scope takes. **Step 8: Run** → PASS.

- [ ] **Step 9: Gate, then commit**

```bash
git add src/renderer/features/capture/needsYou.ts src/renderer/features/capture/needsYou.test.ts src/renderer/features/flows/FlowsTable.tsx src/renderer/features/flows/FlowsCard.test.tsx src/renderer/features/capture/CaptureSheet.tsx src/renderer/features/capture/CaptureSheet.test.tsx src/renderer/features/capture/CaptureViewer.tsx src/renderer/features/capture/CaptureViewer.test.tsx
git commit -m "feat: mark the flows and screens that need the designer"
```

---

### Task 11: Proof that nothing is kept, and the docs

**Files:**

- Create: `src/main/nothing-kept.test.ts`
- Modify: `README.md`, `CLAUDE.md`
- Test: `src/main/nothing-kept.test.ts`

**Interfaces:**

- Consumes: everything above, through `createCaptureManager` with real stores in a temp data folder, the test login site, `fakeClaude` with `launchVisible`, a real `createHandDesk`.

- [ ] **Step 1: Write the test**

```ts
test("after a run through a step by hand, the designer's token and cookie are nowhere", async (t) => {
	// A project on the test site with the saved login; a flow starting at /entry/example with two screens, in two widths.
	// Fake Claude: open('/entry/example'), hand_over, look, capture('documents'), open the sign path it read from look, capture('sign').
	// The designer: goto /entry/tokAbCdEfGhIjKlMn, type the code, Verify; Done with the note 'Made an entry, typed the code.'
	// Record every prompt and argument the fake got and every tool answer it read.
	// Then a second run, where the fake calls replay + capture for both screens, and the designer uses another token.
	//
	// Assert, for both tokens and for the cookie value 'verified=':
	//  - no file under the data folder holds it (walk every file: projects, sessions, flows, recipes, captures, runs, usage);
	//  - no PNG file name or JSON under the screenshot folder holds it;
	//  - no prompt, argument or tool answer holds it;
	//  - the saved login file has the same bytes as before the runs;
	//  - the runs folder is empty.
	// And that it worked: both screens are taken in both widths in both runs, and the second run asked the designer once.
});
```

- [ ] **Step 2: Run.** `node --test src/main/nothing-kept.test.ts` → PASS. If it finds the token anywhere, fix the place that wrote it (in the task that owns the file) before going on; do not loosen the test.

- [ ] **Step 3: Write the README.** In "Flows and screens": the notes, where they are, that they go to Claude, what not to write. In "Screenshots": what happens when Claude needs you, Pause, the 10 minutes, that such a flow is taken first, in one browser, needs Claude and you on every run, and the limits of the spec's "Limits" section, in the README's own plain words.

- [ ] **Step 4: Add two rules to `CLAUDE.md`,** after the rule about passwords:

```markdown
- While the designer has a run's page (a hand-over or a pause), the app does nothing in it: no typing, clicking, submitting or reading. The guards are off only for that turn (`Guard.setOpen`), and back on before Claude's next action.
- Nothing a step by hand produced is ever written or sent: no address, token, cookie or stored value, in no file, prompt, log, recipe or share. Such parts of an address live in the tool process's memory (`src/main/capture-tools/covered.ts`) and show everywhere else as `{by-hand}`. `src/main/nothing-kept.test.ts` proves it; keep it passing.
```

- [ ] **Step 5: Gate, then commit**

```bash
git add src/main/nothing-kept.test.ts README.md CLAUDE.md
git commit -m "test: prove a step by hand leaves nothing behind"
```
