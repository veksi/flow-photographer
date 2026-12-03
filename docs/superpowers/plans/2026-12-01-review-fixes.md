# Review fixes: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix what the whole-app review of 1 December 2026 found: every behaviour that differs from a spec, every breach of a written rule, and the few smells that are real bugs. No new features.

**Architecture:** No new modules except three small ones (`src/main/single-instance.ts`, `src/renderer/ui/Modal.tsx`, `scripts/install-launcher.ts`). Each fix goes where the finding points. Five phases, each its own branch and pull request, so a reviewer can take one area at a time. Phase 1 lands on `feature/sharing` before that branch merges; phases 2 to 5 branch from `main` after it.

**Tech Stack:** Electron 45 main process in TypeScript run as is (`node:test`), Playwright core (`playwright-core` 1.65.1), React 19 + Tailwind 4 + TanStack Query window (Vitest, Testing Library).

**Spec:** the review: `review-handoff.md` at the repo root (local only, listed in `.git/info/exclude`). Each task names the finding it fixes as `handoff: <section> <number>`. The specs the findings measure against are in `docs/superpowers/specs/`. Line numbers below are from commit `fa3dc21`.

## Global Constraints

- `pnpm typecheck`, `pnpm test`, `pnpm lint` and `pnpm format:check` pass after every task. Run `pnpm format` before each commit. Prettier: tabs, single quotes, 120 columns.
- Main-process code and `node:test` tests run as `.ts` with no build. Erasable syntax only (no `enum`, `namespace` or constructor parameter properties); imports name `.ts` files. Tests sit next to the code.
- Run one main test file with `node --test src/main/<file>.test.ts`; one window test file with `pnpm vitest run src/renderer/<path>.test.tsx`.
- Chromium must be installed before phase 2 and phase 3: browser tests skip in silence without it (`src/main/login.test.ts:16`, `capture-tools/tools.test.ts:19`, `capture-tools/guards.test.ts:12`). Check the test output says `skipped 0`.
- The window has no Node access. Anything that touches the Mac goes through a named function in `src/preload/preload.ts`, with its channel in `src/shared/bridge.ts`, handled in `src/main/main.ts`, every value checked in `src/main/ipc-input.ts`.
- Run commands with `run()` (`src/main/run.ts`): no shell, arguments as an array.
- The app never types into a login form, never stores a password or code, and never reads a session file. A fix that touches the guards keeps "one host, no login, no writes unless allowed".
- The updater only fast-forwards.
- The repo is public: tests and fixtures use `example.com` (and `other.example` for a second host), made-up names, and no client name. This plan names no client either.
- No new dependency.
- Commit messages: conventional prefix, plain English, no attribution lines, no `Co-Authored-By`. Never push unless asked.
- Before each pull request: `pr-review-code-simplicity`, and `ui-validation` when the phase changes the window (phases 1, 4 and 5).

## Decisions the review left open

Each is applied in the task named; the executor does not revisit them.

1. **Ids stay free text.** `src/shared/screen-key.ts` says flow and screen ids are raw text from the scan, and stored lists on designers' Macs already hold such ids. A pattern on ids would break exports and Update mine for those lists. The fix is prototype-safe lookups (`Map`, `Object.create(null)` or `Object.hasOwn`) wherever an id indexes an object. New ids are kept off `Object.prototype` names at the points that make them (Task 1).
2. **One size cap.** The per-scan caps (`maxFlows = 40`, `maxScreens = 15`) go. The scan parse and the prompt use `maxStoredFlows` (500) and `maxStoredScreens` (100), as the stack-and-refresh spec says (Task 9).
3. **A start path is a local path.** Every check of a flow's start uses `isLocalPath` (`src/main/capture-tools/recipe.ts:114`), which refuses `//host`, backslashes and control characters. One start length everywhere: `maxStart = 2000`, moved from `flow-check.ts` to `flows.ts` (Tasks 2 and 10).
4. **An off-host landing in a session flow asks the session first.** When the guard refuses a page on another host and the flow uses the session, the run asks `sessionGone()` before calling it off host. Gone means expired, with the expired sentence; otherwise it stays an off-host refusal (Task 5).
5. **The guard recovers once per refusal.** After one automatic back or reopen, a second off-host landing before the refusal is taken sends the page to `about:blank` and stops (Task 6).
6. **Code fields.** A visible text-like input counts as a one-time-code field when any of these holds: `autocomplete` has `one-time-code`; it is numeric (`inputmode="numeric"` or `type="number"`) with `maxlength` 4 to 8 and the form has at most 3 text-like fields; it has `maxlength` 4 to 8, the form has at most 3 text-like fields, and its `name`, `id`, `placeholder`, `aria-label` or `pattern` matches `/otp|one.?time|\bcode\b|\bpin\b|token|2fa|mfa|totp|verif|\[0-9\]|\\d/i`; or it is one of 4 to 8 one-digit boxes. Both copies of the rule (`mask.ts`, `login-page.ts`) carry the same rule, and the login-page probe walks open shadow roots (Task 7).
7. **The shared variant** is the project's first variant (`variantList(project.variants)[0]`), not the run's first. Only that variant reads and writes the shared recipe (Task 8).
8. **The design comparison's tool limits** need a run against a real `claude` with the Figma connector first. It costs tokens, so it waits for the developer's go-ahead (Task 18).
9. **Exceptions to "run commands with `run()`"** are written into `CLAUDE.md` instead of rewriting code that is safe: the login shell in `shell-path.ts` (a constant command string, needed to read the PATH) and `scripts/` (build tooling, no shell, arrays). The launcher becomes TypeScript (Task 20).
10. **`tsconfig.node.json` keeps the `DOM` lib.** Main-process files hold functions that run inside the page (`probeLoginFields`, `maskString`), and they need DOM types. The react-typescript spec is amended to say so (Task 20).

## Review Focus

1. A session flow on an app whose login sits on another host, with a session that is still good, where a step opens a page that redirects to that host for another reason (a profile page on the identity provider). The run must not call it expired: `sessionGone()` decides. Test in Task 5.
2. A test address that redirects off host on its very first load, with no session (the whole app behind SSO). The run must report "another host" once per step and not call the identity provider in a loop. Test in Task 6.
3. A stored flow list written by an older build, with ids such as `Login_Page` or `offers/new` from an earlier scan. Export, Update mine and Refresh must keep working on it. Test in Task 1.
4. A project whose screenshot folder is on a disk that is full or read-only. The previous screenshot and its record must stay as they were, and the other screens of the same Claude run must still be saved. Test in Task 8.
5. A designer who opens the app twice right after an update. Only one build runs, and the second open brings the first window forward. Test in Task 16.

---

## Phase 1: on `feature/sharing`, before it merges

Answers question 9 of the handoff: the findings that belong to the sharing branch, plus the id and start-path fixes they depend on.

### Task 1: Prototype-safe ids

handoff: Spec, design vs build and sharing 1 (confirmed, two reviewers).

**Files:**

- Modify: `src/main/scan.ts:213-232` (`checkAccess`), `src/main/flows.ts:432-445` (`setCheckedAccess`)
- Modify: `src/main/capture-claude.ts:72-82` (`screenLines`), `src/main/capture-flow.ts:424-428` (`hints`)
- Modify: `src/main/flow-ids.ts` (`uniqueId`)
- Modify: every other plain object indexed by a flow or screen id. Start from `grep -rn "\[[a-zA-Z.]*\.id\]" src/main src/renderer`; at `fa3dc21` that also lists `share-merge.ts`, `renderer/features/flows/FlowsCard.tsx` and `renderer/features/share/ShareReview.tsx`.
- Test: `src/main/flows.test.ts`, `src/main/scan.test.ts`, `src/main/capture-claude.test.ts`, `src/main/flow-ids.test.ts`, `src/main/share.test.ts`

**Interfaces:**

- Produces: `setCheckedAccess(projectId: string, checked: ReadonlyMap<string, Access>)`; `checkAccess(...)` returns `Promise<Map<string, Access>>`; `CapturePromptInput.hints: ReadonlyMap<string, RecipeStep[]>`; `reservedIds: ReadonlySet<string>` exported from `flow-ids.ts` (every own property name of `Object.prototype`, plus `prototype`).

- [ ] **Step 1: Write the failing tests**

```ts
// flows.test.ts
test('a checked access for a flow with id "constructor" is stored as given', async () => {
	// list with active flows "constructor" and "toString", access unknown, accessFrom 'scan'
	await store.setCheckedAccess(id, new Map([['constructor', 'logged-in']]));
	const list = await store.get(id);
	assert.equal(list.flows[0].access, 'logged-in');
	assert.equal(list.flows[1].access, 'unknown'); // "toString" was not checked
	assert.equal(checkFlowList(list).ok, true);
});

// capture-claude.test.ts
test('a screen with id "constructor" and no hint gets no hint line', () => {
	const prompt = capturePrompt({ ...input, screens: [{ ...screen, id: 'constructor' }], hints: new Map() });
	assert.doesNotMatch(prompt, /An earlier run reached it/);
});

// flow-ids.test.ts
test('uniqueId never hands out a name from Object.prototype', () => {
	assert.equal(uniqueId(slug('Constructor'), new Set()), 'constructor-2');
	assert.equal(uniqueId('to-string', new Set()), 'to-string'); // only exact names are reserved
});

// share.test.ts
test('a list with legacy ids such as "Login_Page" and "offers/new" exports and updates', async () => {
	/* export, then Update mine with every choice "theirs": both ok */
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test src/main/flows.test.ts src/main/capture-claude.test.ts src/main/flow-ids.test.ts src/main/share.test.ts`
Expected: FAIL. The first with `checkFlowList` false (access dropped), the second with `steps.map is not a function`.

- [ ] **Step 3: Implement**

Swap the plain objects for `Map`s in the files above. `uniqueId` treats every id in `reservedIds` as taken. Where a window component indexes by id, use `Object.hasOwn` before reading, or a `Map`. Imported ids are not refused (Decision 1).

- [ ] **Step 4: Run the tests again**

Run: same command. Expected: PASS.

- [ ] **Step 5: Commit**

`fix: a flow or screen id such as "constructor" no longer reads a value from Object.prototype`

### Task 2: A start path never names another host

handoff: Spec, projects 4 and design vs build 2 (confirmed, two reviewers); projects 5.

**Files:**

- Modify: `src/main/flows.ts:58,124-126,175,247`, `src/main/flow-check.ts:15,72`, `src/main/scan.ts:226`
- Test: `src/main/flows.test.ts`, `src/main/flow-check.test.ts`, `src/main/scan.test.ts`

**Interfaces:**

- Consumes: `isLocalPath(value: unknown): value is string` from `src/main/capture-tools/recipe.ts`.
- Produces: `export const maxStart = 2000` in `flows.ts` (moved from `flow-check.ts`); `export const isStartPath = (value: unknown): value is string` in `flows.ts`, true when `isLocalPath(value)` and `value.length <= maxStart`.

- [ ] **Step 1: Write the failing tests**

```ts
test('parseScanResult refuses a flow whose start is //other.example/x', () => {
	/* ok: false, message names the flow */
});
test('the editor refuses a start of //other.example/x', async () => {
	const result = await store.saveEdits(id, [{ ...edit, start: '//other.example/x' }]);
	assert.deepEqual(result, { ok: false, errors: { '0.start': 'Start with a /, e.g. /offers/new.' } });
});
test('checkFlowList refuses a share with start //other.example/x', () => {
	/* error: 'This share has a broken flow "…".' */
});
test('a start of 300 characters is kept whole by the editor and by Ignore', async () => {
	/* start.length === 300, edited unchanged */
});
test('checkAccess opens no page for a flow whose stored start is //other.example/x', async () => {
	/* fake prober records no url */
});
```

- [ ] **Step 2: Run them to see them fail.** Run: `node --test src/main/flows.test.ts src/main/flow-check.test.ts src/main/scan.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** Use `isStartPath` in `parseScanResult`, `validateEdits`, `flowIsValid` and as the guard in `checkAccess` (skip a flow whose start fails it). `text(…)` for a start uses `maxStart` instead of `maxName`, so nothing is cut at 120.

- [ ] **Step 4: Run the tests again.** Expected: PASS.

- [ ] **Step 5: Commit.** `fix: a flow's start must be a path on the test address, and is never cut at 120 characters`

### Task 3: Update mine: right blame, refetch on failure, and the merge rules

handoff: Spec, design vs build 5, 6 and 7; Standards, stores 1 and 2; and the cache-key smell in "The window".

**Files:**

- Modify: `src/main/share.ts:186-190`, `src/main/share-merge.ts:180-188,340-356,405-425`, `src/main/share-bundle.ts:80-95`
- Modify: `src/renderer/lib/queries.ts`, `src/renderer/features/share/ShareReview.tsx:124-136`, `src/renderer/features/share/ImportModal.tsx:108-116`, `src/renderer/features/projects/useDeleteProject.ts:28-31`
- Modify: `src/main/projects.test.ts:47` (`https://evil.com` becomes `https://example.com`)
- Test: `src/main/share.test.ts`, `src/main/share-merge.test.ts`, `src/main/share-bundle.test.ts`, `src/renderer/features/share/ShareReview.test.tsx`

**Interfaces:**

- Produces: `projectQueryKeys(projectId: string): QueryKey[]` in `lib/queries.ts`: every per-project key (`session`, `flows`, `scan`, `capture`, `captures`, `outdated`, `recipes`, `designLinks`, and the prefix `['designReview', projectId]`). `sharedRecipe(recipe: Recipe): Recipe` and `sharedScreenRecipes(value: ScreenRecipes): ScreenRecipes` in `share-bundle.ts`, built field by field.

- [ ] **Step 1: Write the failing tests**

```ts
// share.test.ts (replaces the assertion at :500)
test('Add on a full list blames my list, not the share', async () => {
	// mine holds maxStoredFlows flows; theirs adds one; choice "add"
	assert.deepEqual(result, {
		ok: false,
		error: 'Your flow list is full (500 flows). Leave out the new flows, or delete some of yours first.',
	});
});
test('Apply failing at the recipes step says which parts were saved', async () => {
	/* recipes.replace rejects: error names "flows" as saved, "recipes" and "design links" as not saved */
});
test('Apply failing at the design links step says which parts were saved', async () => {
	/* same, links */
});

// share-merge.test.ts
test('taking their screen with a new kind marks it edited', () => {
	/* mine page, theirs state → edited true */
});
test('their resolved key for a flow matched by path is rewritten to my id', () => {
	// mine id "offers", theirs id "offer-list", same start; theirs.resolved holds flowKey('offer-list', '/offers')
	assert.ok(merged.list.resolved.includes(flowKey('offers', '/offers')));
	assert.ok(!merged.list.resolved.includes(flowKey('offer-list', '/offers')));
});
test('two of their flows matching one of mine: the second is offered as new', () => {
	/* by id one, by path the other */
});

// share-bundle.test.ts
test('a recipe field the format does not name does not travel', () => {
	/* book entry with extra key "note" → bundle recipe has no "note" */
});

// ShareReview.test.tsx
test('a failed Update mine reads the project again', async () => {
	/* bridge.applyShareChoices resolves { ok: false, … }; expect bridge.getFlows called again */
});
```

- [ ] **Step 2: Run them to see them fail.** Run: `node --test src/main/share.test.ts src/main/share-merge.test.ts src/main/share-bundle.test.ts && pnpm vitest run src/renderer/features/share/ShareReview.test.tsx`. Expected: FAIL.

- [ ] **Step 3: Implement**
  - `share.ts`: before `checkFlowList(merged.list)`, refuse with the sentence above when `merged.list.flows.length > maxStoredFlows`, and with `Your flow "<name>" is full (100 screens). Leave out its new screens.` when one flow holds more than `maxStoredScreens`.
  - `share-merge.ts`: `takeScreen` sets `edited: mine.edited || mine.name !== theirs.name || mine.kind !== theirs.kind`. Their `resolved` and `dismissed` entries are mapped through the matched pairs (their id to my id, via `parseKey` and `flowKey`/`screenKey`) before the union.
  - `share-bundle.ts`: build recipes with `sharedScreenRecipes`, never `structuredClone(book.screens)`.
  - Window: `ShareReview` invalidates `projectQueryKeys(projectId)` and `keys.projects` when the result is not ok or the call throws. `ImportModal` and `useDeleteProject` use `projectQueryKeys` instead of their own lists (delete removes them all).

- [ ] **Step 4: Run the tests again.** Expected: PASS.

- [ ] **Step 5: Commit.** `fix: Update mine blames a full list on mine, reloads after a failure, and maps their remembered keys to my ids`

**Phase 1 closes with:** whole-branch review, `pr-review-code-simplicity`, `ui-validation`, then the developer decides on the pull request for `feature/sharing`.

---

## Phase 2: screenshots and the guards (`fix/capture-guards`, from `main`)

Highest harm to a real test environment. The order inside the phase follows the handoff's ranking.

### Task 4: One place for the guard sentences

handoff: Standards, screenshot pipeline smell "Shotgun Surgery" (needed by Tasks 5 and 6).

**Files:**

- Create: `src/shared/guard-sentences.ts`
- Modify: `src/main/capture-tools/guards.ts:35`, `src/main/capture-tools/tools.ts:126-135`, `src/main/capture-flow.ts:92`, `src/shared/run-summary.ts:19`
- Test: existing tests, unchanged sentences.

**Interfaces:**

- Produces: `export const guardSentences = { offHost, expired, tooManySteps, popup }` in `src/shared/guard-sentences.ts`, with today's exact text for the first three and `popup: 'That opened a new window, so it was closed.'`. Every literal copy points at it.

- [ ] **Step 1: Move the sentences; run `pnpm test`.** Expected: PASS with no test changed except imports.
- [ ] **Step 2: Commit.** `refactor: the guard sentences live in one module`

### Task 5: A login on another host counts as an expiry

handoff: Spec, screenshots 1; Standards, screenshot pipeline 1 (late redirect after the last replay step). Decision 4.

**Files:**

- Modify: `src/main/capture-tools/tools.ts:513-530` (`act`), `src/main/capture-tools/replay.ts:128-145,160-170` (`finish` and the step loop), `src/main/capture-flow.ts:200-220` (`replay`)
- Test: `src/main/capture-tools/tools.test.ts`, `src/main/capture-tools/replay.test.ts`, `src/main/capture-flow.test.ts`

- [ ] **Step 1: Write the failing tests** (two local servers: the app on `127.0.0.1`, the "identity provider" on `localhost`, each counting its requests)

```ts
// tools.test.ts
test('a click that lands on a login on another host ends a session flow as expired', { skip }, async () => {
	// usesSession, sessionGone → true; the click goes to /dash, which 302s to the other host
	assert.equal(result.text, guardSentences.expired);
});
test('the same landing with a good session is only an off-host refusal', { skip }, async () => {
	// sessionGone → false
	assert.match(result.text, /another host/);
});

// replay.test.ts
test('a replay step that lands on another host in a session flow asks the session', { skip }, async () => {
	assert.deepEqual(result, { ok: false, reason: 'The saved login no longer works.', expired: true });
});
test('a redirect off host after the last step fails the replay', { skip }, async () => {
	// last step opens /late, which redirects off host after 300 ms
	assert.equal(result.ok, false);
});

// capture-flow.test.ts
test('an expiry seen as an off-host login stops the session flows and runs Claude for none', async () => {
	/* fake replay returns expired; claude stub never called; outcome.expired */
});
```

- [ ] **Step 2: Run them to see them fail.** Run: `node --test src/main/capture-tools/tools.test.ts src/main/capture-tools/replay.test.ts src/main/capture-flow.test.ts`. Expected: FAIL, with `skipped 0`.

- [ ] **Step 3: Implement**
  - `act()`: when `guardRefusal` is the off-host refusal and `usesSession`, return `refused(guardSentences.expired, …)` if `await sessionGone()`.
  - `replayRecipe`: on a guard refusal in the loop, ask `options.sessionGone` (once) before returning broken. `finish()` takes the guard's refusal after the end check and fails on it.
  - `capture-flow.ts` `replay()`: after the second `settle()`, fail with `guardSentences.offHost` when `guard.takeRefusal()` is not null or `!isSameHost(page.url(), project.testAddress)`.

- [ ] **Step 4: Run the tests again.** Expected: PASS, `skipped 0`.
- [ ] **Step 5: Commit.** `fix: a login on another host ends a session flow as expired, and a late redirect off host fails the replay`

### Task 6: The guard can't loop, and pop-ups are refused

handoff: Spec, screenshots 2 and partial "Pop-ups". Decision 5.

**Files:**

- Modify: `src/main/capture-tools/guards.ts:169-175` (`isMainFrameNavigation`), `:186-195` (route), `:211-219` (pop-ups), `:238-255` (`framenavigated`)
- Test: `src/main/capture-tools/guards.test.ts`

**Interfaces:**

- Produces: `isTopLevelNavigation(request: Request): boolean` replaces `isMainFrameNavigation`: a navigation request whose frame can't be read (a pop-up's first) or has no parent.

- [ ] **Step 1: Write the failing tests**

```ts
test('a page that keeps redirecting off host is recovered once, then left on about:blank', { skip }, async () => {
	// /loop 302s to the other host, whose page redirects back to /loop by script
	await page.goto(`${base}/loop`).catch(() => undefined);
	await delay(3000);
	assert.ok(otherHostRequests <= 2);
	assert.equal(page.url(), 'about:blank');
	assert.equal(guard.takeRefusal(), guardSentences.offHost);
});
test('a pop-up is closed and the click that opened it is refused', { skip }, async () => {
	assert.equal(guard.takeRefusal(), guardSentences.popup);
});
test("a pop-up's first request to another host never leaves the browser", { skip }, async () => {
	assert.equal(otherHostRequests, 0);
});
```

- [ ] **Step 2: Run them to see them fail.** Run: `node --test src/main/capture-tools/guards.test.ts`. Expected: FAIL, `skipped 0`.
- [ ] **Step 3: Implement.** A counter `recoveries`, reset in `takeRefusal()`. The first off-host landing recovers as today; any later one before the reset runs `page.goto('about:blank')` and nothing else. A second page sets `refusal = guardSentences.popup` before closing it. The route aborts any off-host top-level navigation.
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit.** `fix: the guard brings a page back from another host once, and refuses pop-ups`

### Task 7: Code fields without `type=password`

handoff: Spec, screenshots 3. Decision 6.

**Files:**

- Modify: `src/main/capture-tools/mask.ts:85-120` (`makeIsSecret`), `src/main/login-page.ts:85-120` (`probeLoginFields`)
- Test: `src/main/capture-tools/mask.test.ts`, `src/main/login.test.ts` (or `login-page.test.ts` if it exists)

- [ ] **Step 1: Write the failing tests** (pages set with `page.setContent`)

```ts
test('a 6-character tel field named "otp" is secret', { skip }, …);           // <input type="tel" maxlength="6" name="otp">
test('a 6-character text field with placeholder "Code" is secret', { skip }, …);
test('a 5-character text field named "postcode" in a long address form is not secret', { skip }, …); // 6 text fields
test('a page with only <input type="text" maxlength="6" name="otp"> is a login page', { skip }, …);
test('a login form inside an open shadow root is a login page', { skip }, …);
test('fill into the tel code field is refused', { skip }, …);                  // tools.test.ts: refused, value never logged
```

- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** the rule in Decision 6 in both functions. `probeLoginFields` collects inputs from `document` and every open shadow root, walking as `outline.ts:278` does, inside its own body (it runs in the page).
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit.** `fix: one-time-code fields without type=password, and login forms in shadow roots, count as secret`

### Task 8: The shared recipe, a failed write, and masked hints

handoff: Spec, screenshots 4 and 5; Standards, screenshot pipeline 2. Decision 7.

**Files:**

- Modify: `src/main/capture-flow.ts:108,250-320,424-440,480-500`, `src/main/captures.ts:294-377` (`saveImage`), `src/main/capture-claude.ts:72-82`
- Test: `src/main/capture-flow.test.ts`, `src/main/captures.test.ts`, `src/main/capture-claude.test.ts`

**Interfaces:**

- Consumes: `variantList` (`src/shared/variants.ts`), `maskString(text, enabled)` (`capture-tools/mask.ts`).
- Produces: `CapturePromptInput.masking: Detector[]` (the project's enabled detectors).

- [ ] **Step 1: Write the failing tests**

```ts
// capture-flow.test.ts
test("a run of only the 390 variant replays its own recipe and saves Claude's path under 390", async () => {
	// project variants 1440 and 390; book has recipe (shared) and byVariant['390']; run chooses 390 only
	assert.equal(replayed, byVariant390);
	assert.deepEqual(savedUnder, ['390']); // never null
	assert.equal(markedBroken.length, 0); // the shared recipe untouched
});
test('one screenshot that fails to save does not drop the others of the Claude run', async () => {
	/* saveImage rejects for screen 2 of 3; screens 1 and 3 saved; screen 2 recorded couldnt "Couldn't save the screenshot." */
});

// captures.test.ts
test('a failed write of the new file leaves the previous slot and the record as they were', async () => {
	/* screenshot folder made read-only after the first save; second save rejects; record and previous file unchanged */
});

// capture-claude.test.ts
test('a hint step value is masked like tool output', () => {
	// hint: fill "Email" with "jane@example.com"
	assert.doesNotMatch(prompt, /jane@example\.com/);
});
```

- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement**
  - `capture-flow.ts`: `const shared = variantList(project.variants)[0]?.name`. A variant whose name is `shared` reads `recipe` and saves under `null`; any other reads `byVariant[name] ?? recipe` and saves under its name. `keptAs` follows the same rule. Each `saveImage` in the Claude loop and in `replayAll` is caught on its own and records `couldnt` with `Couldn't save the screenshot.`.
  - `captures.ts`: write the new PNG to `meta.file` first; only then write the previous slot, the diff and the record. A throw before the record leaves the stored record as it was.
  - `capture-claude.ts`: each hint step's `describeStep(...)` text passes through `maskString(…, masking)`.
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit.** `fix: a run without the first variant keeps the shared recipe, a failed save keeps the old screenshot, and hints are masked`

### Task 9: Small capture rules

handoff: Spec, screenshots partial "`/` as a write path"; Standards, screenshot pipeline 3.

**Files:**

- Modify: `src/main/capture-settings.ts:31` (`isWritePath`), `src/main/outdated.ts:25` (`commitPattern`)
- Test: `src/main/capture-settings.test.ts`, `src/main/outdated.test.ts`

- [ ] **Step 1: Write the failing tests:** `checkCaptureSettings` refuses `allowedWritePaths: ['/']` with an error on that field; `outdated` treats a capture commit of 7 hex characters as `reasons.noCommit` and never calls git with it.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.** `isWritePath`: `/^\/\S+$/`. `outdated.ts`: capture commits must match `fullCommitPattern`; drop `commitPattern`.
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit.** `fix: "/" is not a write path, and only full commits reach git`

---

## Phase 3: projects, scan and refresh (`fix/projects-scan`, from `main`)

### Task 10: A read error never erases the flow list

handoff: Spec, projects 6; Standards, stores smell (confirmed, two reviewers).

**Files:**

- Modify: `src/main/flows.ts:372-391` (`read`)
- Test: `src/main/flows.test.ts`

**Interfaces:**

- Consumes: `readStored<T>(file, check, empty)` from `src/main/storage.ts:50`.

- [ ] **Step 1: Write the failing test**

```ts
test("a flow file that can't be read for the moment is left alone and the save fails", async () => {
	// write a list, chmod 000 the file
	await assert.rejects(store.saveEdits(id, edits));
	// chmod back: the original list is still there
});
```

- [ ] **Step 2: Run it to see it fail.** Expected: FAIL (the save succeeds and replaces the list).
- [ ] **Step 3: Implement.** `read` is `readStored(fileOf(id), (list) => isFlowFile(list) ? withDefaults(list) : null, emptyList)`, with `isFlowFile` the check now inline.
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Commit.** `fix: a flow list that can't be read is never written over`

### Task 11: One size cap for a scan

handoff: Spec, projects 1 (confirmed). Decision 2.

**Files:**

- Modify: `src/main/flows.ts:41-42,122,132`, `src/main/scan.ts:6,120`, `src/main/capture-claude.ts:7,157`
- Test: `src/main/flows.test.ts`, `src/main/merge-scan.test.ts`

- [ ] **Step 1: Write the failing tests:** `parseScanResult` keeps 41 flows and 16 screens; a Refresh after a scan of 41 flows marks none of them missing.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.** Delete `maxFlows` and `maxScreens`; use `maxStoredFlows` and `maxStoredScreens` (`merge-scan.ts`) in the parse, the prompt and `capture-claude.ts`.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit.** `fix: a scan may return as many flows and screens as the list holds`

### Task 12: Access check and session check

handoff: Spec, projects 2 and 3.

**Files:**

- Modify: `src/main/scan.ts:145-155` (`accessFromProbe`), `src/main/login.ts:234-270` (`runCheck`)
- Test: `src/main/scan.test.ts`, `src/main/login.test.ts`

**Interfaces:**

- Consumes: `isSameHost(a: string, b: string)` and the host helper in `src/main/address.ts`.

- [ ] **Step 1: Write the failing tests**

```ts
// scan.test.ts
test('a login page reached from http://example.com/login at https://www.example.com/login/ is the login itself', () => {
	assert.equal(
		accessFromProbe('http://example.com/login', { ok: true, loginPage: true, url: 'https://www.example.com/login/' }),
		'logged-out'
	);
});
test('a redirect from /offers to /login on www is behind the login', () => {
	/* 'logged-in' */
});

// login.test.ts
test('a check whose project moved to a new address during the probe answers for the new one', { skip }, async () => {
	// old address answers expired; the address is saved while the probe runs; result is for the new address
});
```

- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement**
  - `accessFromProbe`: redirected when `!isSameHost(requested, landed)` or the paths differ after `normalizedPath` (`merge-scan.ts`).
  - `runCheck`: after the probe, read the project again; when its `testAddress` or `session.savedAt` differs from the one probed, run the check again (as the logged-in branch already does). This applies to every branch, expired and unreachable included.
- [ ] **Step 4: Run them again.** Expected: PASS, `skipped 0`.
- [ ] **Step 5: Commit.** `fix: the access check compares hosts as the spec does, and a session check answers for the address saved now`

### Task 13: Git and the scan's deny rule

handoff: Standards, platform smells "Fail-open default", "Duplicated Code for git" (LC_ALL), and "git.ts:8 copies process.env" (unverified).

**Files:**

- Modify: `src/main/git.ts:8-20`, `src/main/updater.ts:11,24`, `src/main/scan.ts:137,205,277`, `src/main/main.ts:400-404` (`head`)
- Test: `src/main/git.test.ts`, `src/main/updater.test.ts`, `src/main/scan.test.ts`

**Interfaces:**

- Produces: `gitEnv(): NodeJS.ProcessEnv` (a function, read at call time, so the PATH from `loadShellPath()` counts) with `LC_ALL: 'C'` always; `git(cwd, args)` stays the one runner, and `updater.ts` and `main.ts` `head()` use it. `createScanManager({ dataDir: string })`: required; `scanArgs(list, stacks, denyFolders: string[])`: no default.

- [ ] **Step 1: Write the failing tests:** `gitEnv().PATH` equals `process.env.PATH` set after import; the updater's error line reads git's English message when the Mac's language is not English (`LANG=de_DE.UTF-8` in the test env); `scanArgs` called without deny folders fails to type-check (assert with a `// @ts-expect-error` line).
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit.** `fix: git runs with the login shell's PATH and in English everywhere, and a scan always denies the app's data folder`

### Task 14: Break the circular import

handoff: Standards, stores smell "Circular import".

**Files:**

- Create: `src/main/flow-limits.ts` holding `maxName`, `maxStart`, `maxFiles`, `repoPaths`, `isStartPath`
- Modify: `src/main/flows.ts`, `src/main/flow-check.ts`, and their importers

- [ ] **Step 1: Move them; `flows.ts` re-exports nothing.** Run `pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 2: Commit.** `refactor: flow limits live in a leaf module`

---

## Phase 4: build, startup and the design comparison (`fix/build-safety`, from `main`)

### Task 15: The CSP check reads the page as a browser would

handoff: Spec, react-typescript 1 and 4.

**Files:**

- Modify: `vite/csp.ts:36-58`, `src/main/build-check.ts` (`buildErrorLine`)
- Test: `vite/csp.test.ts`, `src/main/build-check.test.ts`

**Interfaces:**

- Produces: `tagAttributes(tag: string): Map<string, string>` in `vite/csp.ts`: lower-case names; double-quoted, single-quoted and unquoted values.

- [ ] **Step 1: Write the failing tests:** each of these pages gives at least one problem:
  - the strict meta inside `<!-- … -->` plus a live `<meta content="default-src *" http-equiv="Content-Security-Policy">`;
  - the strict meta in `<body>`; the strict meta inside `<template>` in `<head>`;
  - `<script src=https://cdn.example.com/x.js>`; `<script src='https://cdn.example.com/x.js'>`.
    And the page Vite builds today gives none. `buildErrorLine` on output holding `index.html breaks the window's security rules:` followed by `- The page must carry…` returns a line that includes `The page must carry`.
- [ ] **Step 2: Run them to see them fail.** Run: `node --test vite/csp.test.ts src/main/build-check.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Strip comments first. Count every `<meta>` whose `http-equiv` is `content-security-policy` (any case, any attribute order, any quoting): exactly one, its `content` equal to `strictCsp`, inside `<head>`, not inside `<template>` or `<noscript>`, and before the first `<script>` or `<link>`. Read `src` and `href` with `tagAttributes`. `buildErrorLine` appends the `- ` lines that follow the security-rules line.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit.** `fix: the CSP check can't be passed by a commented, misplaced or reordered meta tag`

### Task 16: A broken `dist/` is rebuilt, and only one copy runs

handoff: Spec, react-typescript 2 and 3; Review Focus 5.

**Files:**

- Create: `src/main/single-instance.ts`
- Modify: `src/main/build-check.ts` (`readStamp`), `scripts/stamp-build.ts`, `package.json` (`build` script), `src/main/main.ts:94,435-440`
- Test: `src/main/build-check.test.ts`, `src/main/single-instance.test.ts`

**Interfaces:**

- Produces: `claimSingleInstance(app: Pick<App, 'requestSingleInstanceLock' | 'quit' | 'on'>, focus: () => void): boolean` (false: this copy quits); `forgetBuild(distDir: string): Promise<void>` (removes `build.json`); `readStamp` returns null when `dist/renderer/index.html` or `dist/preload.cjs` is missing. `scripts/stamp-build.ts --clear` removes `dist/build.json`; the `build` script runs it first.

- [ ] **Step 1: Write the failing tests:** `readStamp` is null with a good `build.json` and no `dist/preload.cjs`; `claimSingleInstance` with a fake app whose lock is taken calls `quit` and returns false, and with the lock calls `focus` on `second-instance`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.** Call `claimSingleInstance` at the top of `main.ts`, before `launch()`, without awaiting `whenReady` at the top level. The `loadFile` at `main.ts:94` catches: `forgetBuild`, then the build window shows `buildingPage("The app's files are incomplete. Quit the app and open it again to rebuild them.", true)`.
- [ ] **Step 4: Run them again,** then `pnpm build` and `FLOW_SNAPSHOT=/tmp/w.png pnpm start`. Expected: PASS; the window text prints.
- [ ] **Step 5: Commit.** `fix: one copy of the app runs at a time, and a broken build is rebuilt instead of showing a blank window`

### Task 17: The comparison's state lives in main

handoff: Spec, design vs build 4. Must not copy today's shape (the E2E feature will build on this one).

**Files:**

- Modify: `src/main/design-review.ts` (manager), `src/shared/bridge.ts`, `src/preload/preload.ts`, `src/main/main.ts`, `src/main/ipc-input.ts`, `src/renderer/features/design/useDesignReview.ts:20-60`, `src/renderer/lib/queries.ts`
- Test: `src/main/design-review.test.ts`, `src/renderer/features/design/useDesignReview.test.tsx`

**Interfaces:**

- Produces: manager `running(projectId: string): ScreenRef | null`; bridge `getRunningDesignReview(projectId: string): Promise<ScreenRef | null>`, channel `getRunningDesignReview`; `keys.designReviewRunning(projectId)`.

- [ ] **Step 1: Write the failing tests:** `running(id)` returns the ref while a review runs and null after it ends or is cancelled; a hook mounted while main reports this screen running shows the running state and Cancel without any event.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.** The hook seeds `keys.designReviewRun(…)` with `running` from `getRunningDesignReview` when its ref matches; events keep it current as today.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit.** `fix: a window opened during a comparison shows it running, with Cancel`

### Task 18: Tool limits on the comparison (gated)

handoff: Spec, design vs build 3; Loose ends, the real `claude` check. Decision 8.

**Wait for the developer's go-ahead: this task costs tokens.**

- [ ] **Step 1: Run one comparison against a real `claude` with the Figma connector.** Record: do the connector's tools work under `--tools Read`; is `create_session` needed first; do claude.ai connectors load in `-p`; does `--strict-mcp-config` with an empty config drop them.
- [ ] **Step 2: Pick the fix from what Step 1 shows:** `--strict-mcp-config` with an MCP config that names only the Figma server, if connectors survive it; otherwise deny rules for every MCP server prefix the designer's settings list except the Figma read tools.
- [ ] **Step 3: Test it** in `src/main/design-review-claude.test.ts`: the arguments for a designer whose settings allow `mcp__other__write` leave that tool uncallable (`--strict-mcp-config` present, or a deny rule for it).
- [ ] **Step 4: Commit.** `fix: the design comparison can call only Figma's read tools`

---

## Phase 5: written rules (`chore/standards`, from `main`)

### Task 19: One `ui/Modal`, and components under 150 lines

handoff: Standards, window 1 and the dialog-scaffold smell; Spec, react-typescript "150-line rule".

**Files:**

- Create: `src/renderer/ui/Modal.tsx`, `src/renderer/ui/Modal.test.tsx`
- Modify: the seven dialogs listed in the handoff, then split the ten files over 150 lines (the list is in the handoff, "The window", item 1).

**Interfaces:**

- Produces: `Modal({ open, onClose, labelledBy, size = 'md', children }: { open: boolean; onClose: () => void; labelledBy: string; size?: 'md' | 'lg' | 'full'; children: ReactNode })`: a `<dialog>` opened with `showModal`, closed on Escape and on a backdrop click.

- [ ] **Step 1: Write the failing tests:** Escape calls `onClose`; a click on the backdrop calls `onClose`; a click inside does not; the dialog has `aria-labelledby`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement `Modal`, then move the seven dialogs onto it,** one commit each, the window tests passing after each.
- [ ] **Step 4: Split what is still over 150 lines** (`wc -l src/renderer/**/*.tsx`), by the parts each file already has (a viewer's toolbar, a form's sections, a modal's steps). One commit per file.
- [ ] **Step 5: Check:** `find src/renderer -name '*.tsx' ! -name '*.test.tsx' -exec wc -l {} + | awk '$1 > 150'` prints only the total line. Then `ui-validation`.

### Task 20: Rules, tokens and small breaches

handoff: Standards, platform 1 to 5; window 2 and 3; Spec, react-typescript "42px fields" and "DOM lib". Decisions 9 and 10.

**Files:**

- Modify: `CLAUDE.md` (the `run()` rule names the two exceptions), `README.md` (`scripts/`), `docs/superpowers/specs/2026-11-27-react-typescript-design.md` (DOM lib)
- Create: `scripts/install-launcher.ts`; delete `scripts/install-launcher.sh`; `package.json` `install-launcher` runs `node scripts/install-launcher.ts`
- Modify: `package.json` (move `@fontsource-variable/inter` to `devDependencies`, same exact version)
- Modify: `src/main/ipc-input.ts:129-136` (`flowEdits` checks each field's type: `id` an optional string, `name` and `start` strings, `access` optional, `state` a string, `screens` an array of objects with `id?`, `name`, `kind`, `deleted`)
- Modify: `ui/Button.tsx:9`, `ui/PageTitle.tsx:9`, `app/SidebarHeader.tsx:13`, `features/design/DesignReviewModal.tsx:33`, `features/share/ShareReview.tsx:89` (colour tokens in `styles.css` for "text on accent" and "card surface", light and dark); `features/flows/FlowItem.tsx:82`, `DuplicateCard.tsx:62`, `FlowDetails.tsx:44` (drop `font-mono`); `styles.css:126` (fallback `system-ui, sans-serif`); `ui/TextInput.tsx:13` (`h-[42px]`)
- Test: `src/main/ipc-input.test.ts`, `src/renderer/ui/TextInput.test.tsx`

- [ ] **Step 1: Write the failing tests:** `flowEdits([{ name: 1 }])` throws `Not a list of flows.`; the launcher script's AppleScript quoting of a repo path holding `"` and `\` matches today's shell output (extract `appleScriptString(path: string): string` and test it).
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.** The launcher runs `osacompile` through `run()`, with the same checks and messages as the shell script.
- [ ] **Step 4: Run all four gates,** then `FLOW_SNAPSHOT=/tmp/w.png FLOW_THEME=dark pnpm start` and `FLOW_THEME=light`: no colour changed by eye. Expected: PASS.
- [ ] **Step 5: Commit,** one per group: `docs: name the two exceptions to run()`, `chore: the launcher script is TypeScript`, `chore: the font is a dev dependency`, `fix: main checks the type of every field the flow editor sends`, `fix: the window uses its colour tokens and Inter only`.

---

## Not in this plan

Each is a judgement call or new work, for the developer to pick up later:

- The remaining smells in the handoff (duplicated helpers, long closures in `capture-flow.ts` and `tools.ts`, mysterious names, data clumps, the 46 preload functions, Middle Man in `ScreensPanel.tsx`, tests that assert Tailwind classes).
- An HTTP 401 or 403 after expiry reading as "Can't reach the address" (`probe.ts:72`): behaviour nobody asked for; it needs a decision.
- Accessibility: reduced motion in `ui/ImageCanvas.tsx:107`, `--c-faint` at 4.34:1 in light, `aria-live` on the whole page. No spec rule; cheap if wanted.
- Missing tests for login on window close, "I'm logged in", the 10-minute timeout and certificate errors.
- CI on GitHub, so browser tests can't skip in silence. It is in the handoff's feature list.
- Deleting `.superpowers/sdd/2026-11-30-design-vs-build/`, once the developer agrees.
