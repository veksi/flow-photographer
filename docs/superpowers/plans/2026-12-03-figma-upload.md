# Screenshots in Figma Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a capture run ends and the project has a Figma page, the app places the run's new and changed screenshots on that page through the designer's Figma connector, one `claude -p` run that only calls the app's own script, and the window links each placed screen to its frame.

**Architecture:** A pure planner picks what to place and builds one script per batch (a fixed function plus a `JSON.stringify` data literal). A placer runs `claude -p` with only `create_session`, `use_figma` and `upload_assets` allowed and a `PreToolUse` hook (a node script from the app folder) that swaps each batch name for its script and checks every upload call. Main reads the frame ids and upload addresses from the stream's tool results, saves the ids at once, and POSTs the PNGs itself. The capture manager runs the placer before it lets go of its lock.

**Tech Stack:** Electron main in TypeScript run by node (`node:test`), React 19 window with Vitest, TanStack Query, the existing usage hub, `claude -p --output-format stream-json`.

**Spec:** `docs/superpowers/specs/2026-12-03-figma-upload-design.md`

## Global Constraints

- Erasable TypeScript only (no `enum`, `namespace`, parameter properties); `.ts` in imports.
- Commands through `run()` / `runStreaming()` (`src/main/run.ts`), no shell, arguments as an array. The hook command string is run by `claude`, not by the app: it is a constant with single-quoted paths (Task 8), and CLAUDE.md names it as an exception (Task 12).
- Headless runs: `--setting-sources user`, `--permission-mode dontAsk`, `--no-session-persistence` unless the probe rules otherwise, the designer's own allow rules denied again. No password, session or cookie in a prompt. Never read `<userData>/sessions/`.
- Screenshot pixels never pass through Claude. Upload addresses come only from the connector's tool result, never from Claude's text, and only `https:` on the pinned host is posted to.
- Screen and flow names reach Figma only inside the script's `JSON.stringify` literal; never in the prompt, never joined into code.
- The script never deletes, moves or renames a node it didn't make in the same call.
- A failed or skipped placement never fails the capture run or loses a screenshot.
- Window: values as text in JSX, no `dangerouslySetInnerHTML`, never an `href`/`src` from data. Links open through main, which builds `https://www.figma.com/design/<fileKey>/?node-id=<a>-<b>` from what it stored.
- Main checks every value the window sends (known project, existing screen refs, the project's variant names).
- Copy (exact): skip line `Not placed in Figma: connect Figma to Claude (claude.ai, Settings, Connectors).`; denial `Claude tried a Figma call the app didn't plan; nothing more was placed.`; `Placed 12 screenshots in Figma.`; `Placed 10 of 12 in Figma: <reason>.`; buttons **Open page**, **Compare linked screens (N)**, menu item **Open in Figma**; job labels `Place in Figma` (Settings) and `Figma` (Usage); step `Placing in Figma`.
- New job `figma`: default model `haiku`, effort `low`.
- Connector limits: `code` ≤ 50,000 characters; ≤ 60 pictures per `upload_assets` call; ≤ 10 MB per image; no `loadAllPagesAsync`, `setPluginData`, `createImageAsync` in the script.
- Stream fixtures are hand-written in `src/main/testing/streams.ts`. Never paste real `claude` or connector output into the repo. Probe output stays out of the repo.
- New tests at the top level of a test file (no new `describe`).
- Dependencies: none added.
- Gate per task: `pnpm format && pnpm typecheck && pnpm lint && pnpm format:check && pnpm test`, with `skipped 0` and `cancelled 0`.
- Commits: no attribution lines, no `Co-Authored-By`. Stage only the task's files by name; never `git add -A`/`.`; never stage `docs/superpowers/plans/*`, `review-handoff.md`, `brief.md` or `.superpowers/`. Never push, never merge.

## Review Focus

1. **Names that look like code.** A flow or screen named `'); figma.root.remove(); //`, `${x}`, `</script>`, a backtick, an emoji or a 300-character name: the script must run unchanged and the frame name must equal the text. Test in Task 5.
2. **The Figma page moved to another file.** Frames stored for the old `fileKey` are ignored: new frames are made in the new file and nothing is uploaded to the old ids. Test in Task 6.
3. **The screenshot file changed or went missing between the capture and the POST** (another tool, a second Mac syncing the folder): that screen is left out with a reason, the rest are placed, and the recorded `sha256` is that of the bytes posted. Test in Task 9.
4. **The designer's own `~/.claude/settings.json` allows `mcp__claude_ai_Figma__*` or has its own hooks.** The placing run must still deny every Figma tool but the three, and the hook's deny must win. Test in Task 3 (rules) and the probe in Task 1 (hook precedence).
5. **The project deleted, or the app quit, while placing.** Delete waits for the capture lock, which placing holds; the frames file must not come back after the delete, and the run folder is removed. Test in Task 10.

---

### Task 1: Probe the connector and the hook

No repo changes. Everything the probe writes goes to this plan's git-ignored workspace (`.superpowers/sdd/2026-12-03-figma-upload/probe/`), never into `src/` or `docs/`.

**Needs from the user:** a Figma test file they can edit, given as a link. Ask for it at the start of this task if it isn't in the ledger.

**Produces (written to `probe/answers.md` and copied into the ledger as `Task 1: Ruling:` lines):**

- `uploadHost`: the host of the upload addresses (exact string, e.g. `figma-alpha-api.s3.us-west-2.amazonaws.com`).
- The stream line shapes for `tool_use` and `tool_result` of the three tools (field names only; no real values kept).
- Whether `use_figma` returns the script's `return` value as text JSON, and in which `content` element.
- The `upload_assets` result: where each address and its `nodeId` sit.
- Parameter names: whether `use_figma` and `upload_assets` take `sessionId`; whether `use_figma` requires `description`.
- Whether `--tools ''` leaves no built-in tools (check the `system`/`init` line's `tools`).
- Hook facts with `--settings '{"hooks":…}' --setting-sources user --no-session-persistence`: it runs; `permissionDecision: "deny"` stops an MCP call; `updatedInput` replaces `code`; `transcript_path` is set and the file holds the `use_figma` tool result by the time the next `PreToolUse` fires; whether the transcript's `tool_use` shows Claude's input or the updated one; that a user-level `PreToolUse` hook answering `allow` doesn't override our `deny`.

- [ ] **Step 1: Write a probe hook** in the workspace (`probe/hook.mjs`): logs its stdin to `probe/hook-<n>.json`; for `use_figma` with `code === 'probe batch'` answers `updatedInput` with a one-line script that makes one 100×100 frame named `probe` and returns its id; denies `use_figma` with any other code; allows the rest.
- [ ] **Step 2: Run the probe** from the workspace with the user's test file key: `claude -p "<steps>" --output-format stream-json --verbose --tools '' --allowedTools <3 tools> --permission-mode dontAsk --setting-sources user --no-session-persistence --settings '<hooks json>' > probe/stream.jsonl`. The prompt asks for `create_session`, `use_figma` with code `probe batch`, `upload_assets` count 1 with the returned id, then `use_figma` with code `figma.root.name`.
      Expected: the frame `probe` exists on the file; the last `use_figma` is denied.
- [ ] **Step 3: POST a 100×100 PNG** to the returned address with `curl -sS -X POST -H 'Content-Type: image/png' --data-binary @probe/p.png '<url>'`.
      Expected: 2xx, and the frame shows the picture.
- [ ] **Step 4: Repeat Step 2 with a user-level allow hook** added to a throwaway `CLAUDE_CONFIG_DIR` copy of the settings (never the designer's real file).
      Expected: our deny still stops the second `use_figma`.
- [ ] **Step 5: Write `probe/answers.md`** and the ledger rulings. Delete the probe frame from the test file by hand.
- [ ] **Step 6: Gate.** If the hook can't deny an MCP call, can't replace `code`, or can't read the `use_figma` result from `transcript_path`, **stop and ask the user**: the design depends on it. Otherwise continue; later tasks use these answers in the fixtures (shapes only, values made up).

---

### Task 2: The `figma` Claude job (settings side)

**Files:**

- Modify: `src/shared/types.ts:673` (`claudeJobs`)
- Modify: `src/shared/settings-defaults.ts:6`
- Modify: `src/main/claude.ts:19` (`effortFor`)
- Modify: `src/renderer/features/settings/SettingsPage.tsx:19` (`jobLabels`)
- Test: `src/main/claude.test.ts`, `src/main/settings.test.ts`, `src/main/ipc-input.test.ts`, `src/renderer/features/settings/SettingsPage.test.tsx`

**Interfaces:**

- Produces: `ClaudeJob` includes `'figma'`; `defaultSettings.models.figma === 'haiku'`; `effortFor('figma') === 'low'`.
- `runJobs`, `jobLabels` (usage-numbers.ts), `UsageWarnings` and the Usage page change in Task 10, with the bridge's `cancelFigmaPlacement`.

- [ ] **Step 1: Write failing tests**

```ts
test('effortFor: placing in Figma runs at low effort', () => {
	assert.equal(effortFor('figma'), 'low');
});

test('a settings file without the figma job reads Haiku for it', async (t) => {
	// write a settings file whose models has only scan, capture, explain, review
	assert.equal((await settings.get()).models.figma, 'haiku');
});

test('settings input: models must name the figma job too', () => {
	assert.throws(() =>
		settingsInput({ ...valid, models: { scan: 'sonnet', capture: 'sonnet', explain: 'haiku', review: 'sonnet' } })
	);
	assert.doesNotThrow(() => settingsInput({ ...valid, models: { ...valid.models, figma: 'haiku' } }));
});
```

Window: `'Settings lists Place in Figma with Haiku chosen'` — renders SettingsPage with defaults and expects the row label `Place in Figma` and its model select at `Haiku`.

- [ ] **Step 2: Run them.** `node --test src/main/claude.test.ts src/main/settings.test.ts src/main/ipc-input.test.ts && pnpm vitest run src/renderer/features/settings`. Expected: FAIL (`figma` not a job).
- [ ] **Step 3: Implement.** Add `'figma'` last in `claudeJobs`; `figma: 'haiku'` in defaults; `effortFor` returns `'low'` for `explain` and `figma`; `figma: 'Place in Figma'` in SettingsPage's `jobLabels`. Update the `valid` fixtures that list models.
- [ ] **Step 4: Gate.** Expected: green, `skipped 0`, `cancelled 0`.
- [ ] **Step 5: Commit** `feat: a Claude job for placing screenshots in Figma` (the files above only).

---

### Task 3: Figma page links and placing tool rules

**Files:**

- Modify: `src/main/design-link.ts` (export a page parser)
- Modify: `src/main/figma-tools.ts` (place tools, `allowed(names)`, shared deny rules)
- Modify: `src/main/design-review-claude.ts:105-151,194-216` (use the shared deny rules)
- Test: `src/main/design-link.test.ts`, `src/main/figma-tools.test.ts`, `src/main/design-review-claude.test.ts`

**Interfaces:**

- Produces:
  - `figmaPageOf(text: string): { fileKey: string; nodeId: string | null } | null` in design-link.ts. Uses the private `fileKeyOf` (branch URLs give the branch key); `nodeId` is `node-id` with `-` → `:`, null when absent; null for anything `isFigmaPage` rejects.
  - `figmaPlaceTools = ['create_session', 'use_figma', 'upload_assets'] as const` in figma-tools.ts.
  - `FigmaTools.allowed(names?: readonly string[]): Promise<string[]>`; default `figmaCompareTools`, so the review is unchanged.
  - `figmaDenyRules({ prefixes, allowed, allowRules }: { prefixes: string[]; allowed: readonly string[]; allowRules: string[] }): string[]` in figma-tools.ts: every prefix × every tool in `figmaDeniedTools` ∪ `figmaCompareTools` that is not in `allowed`, plus what today's `mcpDenies(allowRules, prefixes)` adds (moved here, with "not compare tools" becoming "not in `allowed`"). `userAllowRules` moves here too.
- Consumes: nothing new.

- [ ] **Step 1: Write failing tests**

```ts
test('figmaPageOf: a page link gives its file key and node', () => {
	assert.deepEqual(figmaPageOf('https://www.figma.com/design/AbC123/Shots?node-id=12-34'), {
		fileKey: 'AbC123',
		nodeId: '12:34',
	});
	assert.deepEqual(figmaPageOf('https://www.figma.com/design/AbC123/Shots'), { fileKey: 'AbC123', nodeId: null });
	assert.equal(figmaPageOf('https://www.figma.com/board/AbC123/Jam'), null);
});

test('figmaPageOf: a branch link uses the branch key', () => {
	assert.equal(figmaPageOf('https://www.figma.com/design/AbC123/branch/BrX9/Shots')?.fileKey, 'BrX9');
});

test('figmaDenyRules: placing allows the three tools and denies get_screenshot and get_metadata', () => {
	const rules = figmaDenyRules({ prefixes: ['mcp__claude_ai_Figma__'], allowed: figmaPlaceTools, allowRules: [] });
	assert.ok(rules.includes('mcp__claude_ai_Figma__get_screenshot'));
	assert.ok(!rules.includes('mcp__claude_ai_Figma__use_figma'));
});

test('figmaDenyRules: a user allow rule for the whole Figma server is denied again tool by tool', () => {
	const rules = figmaDenyRules({
		prefixes: ['mcp__claude_ai_Figma__'],
		allowed: figmaPlaceTools,
		allowRules: ['mcp__claude_ai_Figma__*', 'mcp__github'],
	});
	assert.ok(rules.includes('mcp__github'));
	assert.ok(rules.includes('mcp__claude_ai_Figma__generate_image'));
});

test('allowed: the place tools under every known prefix', async () => {
	assert.deepEqual(await tools.allowed(figmaPlaceTools), [
		'mcp__claude_ai_Figma__create_session',
		'mcp__claude_ai_Figma__use_figma',
		'mcp__claude_ai_Figma__upload_assets',
	]);
});
```

Keep every existing `reviewArgs` test passing unchanged: that proves the move.

- [ ] **Step 2: Run** `node --test src/main/design-link.test.ts src/main/figma-tools.test.ts src/main/design-review-claude.test.ts`. Expected: FAIL (not exported).
- [ ] **Step 3: Implement** as in Interfaces. `reviewArgs` calls `figmaDenyRules({ prefixes, allowed: figmaCompareTools, allowRules })`.
- [ ] **Step 4: Gate.**
- [ ] **Step 5: Commit** `refactor: Figma tool rules for any set of allowed tools`.

---

### Task 4: Where placed frames are kept

**Files:**

- Create: `src/main/figma-store.ts`
- Modify: `src/shared/types.ts` (types below)
- Test: `src/main/figma-store.test.ts`

**Interfaces:**

- Produces (types.ts):

```ts
/** A frame the app placed or found for one screen and variant. */
export interface PlacedFrame {
	fileKey: string;
	nodeId: string; // '123:456'
	/** Of the bytes last posted into it; null while the frame is known but its picture isn't placed. */
	sha256: string | null;
	/** ISO time of the last change. */
	at: string;
}

export interface FigmaPlacements {
	version: 1;
	/** By `screenStoreKey`, then variant name. */
	frames: Record<string, Record<string, PlacedFrame>>;
	/** By flow id. */
	sections: Record<string, { fileKey: string; nodeId: string }>;
}

/** What the window may know: which variants of which screens have a frame in the current file. By `screenStoreKey`. */
export type FigmaFrames = Record<string, string[]>;
```

- Produces (figma-store.ts): `createFigmaStore({ dataDir }: { dataDir: string })` → `<dataDir>/figma/<projectId>.json`, through `readStored`, `writeAtomic` and one `createQueue()`, with:
  - `get(projectId: string): Promise<FigmaPlacements>`
  - `saveFrames(projectId: string, fileKey: string, frames: { ref: ScreenRef; variant: string; nodeId: string }[], sections: { flowId: string; nodeId: string }[], at: string): Promise<void>` — sets `sha256: null` on every frame given.
  - `markPlaced(projectId: string, ref: ScreenRef, variant: string, sha256: string, at: string): Promise<void>` — only when a frame is stored for it.
  - `frames(projectId: string, fileKey: string): Promise<FigmaFrames>` — only frames whose `fileKey` matches.
  - `remove(projectId: string): Promise<void>`
- The check function rejects a file whose ids aren't `^\d+:\d+$` or whose `sha256` isn't 64 hex or null, entry by entry (keep the good ones), like the other stores.

- [ ] **Step 1: Write failing tests**

```ts
test('figma store: frames saved after the script read back without a picture yet', async (t) => {
	await store.saveFrames(
		projectId,
		'AbC',
		[{ ref, variant: 'default', nodeId: '1:2' }],
		[{ flowId: 'f1', nodeId: '1:1' }],
		now
	);
	assert.deepEqual((await store.get(projectId)).frames[screenStoreKey('f1', 's1')].default, {
		fileKey: 'AbC',
		nodeId: '1:2',
		sha256: null,
		at: now,
	});
});

test('figma store: markPlaced records the posted bytes', async (t) => {
	/* saveFrames, markPlaced(sha) → sha256 === sha */
});
test('figma store: markPlaced without a saved frame changes nothing', async (t) => {
	/* … */
});
test('figma store: frames lists only the current file', async (t) => {
	/* frames in 'AbC' and 'Old' → frames(id,'AbC') has only AbC's */
});
test('figma store: a damaged entry is dropped, the rest kept', async (t) => {
	/* nodeId 'x' dropped */
});
test('figma store: remove deletes the file', async (t) => {
	/* … */
});
```

- [ ] **Step 2: Run** `node --test src/main/figma-store.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Gate.**
- [ ] **Step 5: Commit** `feat: keep the Figma frames placed for each screen`.

---

### Task 5: The placing script and a small fake of the Plugin API

**Files:**

- Create: `src/main/figma-script.ts`
- Create: `src/main/testing/fake-figma.ts`
- Test: `src/main/figma-script.test.ts`

**Interfaces:**

- Produces (figma-script.ts):

```ts
export interface ScriptFrame {
	variant: string;
	/** `NN Screen name · variant`. */
	name: string;
	width: number;
	height: number;
	knownId: string | null;
	/** The linked design frame, when it is in this file. */
	designId: string | null;
}
export interface ScriptScreen {
	id: string;
	row: number;
	frames: ScriptFrame[];
}
export interface ScriptFlow {
	id: string;
	name: string;
	sectionId: string | null;
	screens: ScriptScreen[];
}
export interface ScriptData {
	pageId: string | null;
	/** Ids of every section the app made on this page, to place a new one below them. */
	appSections: string[];
	flows: ScriptFlow[];
}
export interface ScriptResult {
	sections: { flowId: string; nodeId: string; how: 'made' | 'found' | 'reused' }[];
	frames: { flowId: string; screenId: string; variant: string; nodeId: string }[];
}

/** The `use_figma` code for one batch: the data as one JSON literal, then the fixed script. */
export function scriptFor(data: ScriptData): string;

/** What main accepts back: one frame per asked screen and variant, ids in `123:456` form, nothing else. Null otherwise. */
export function checkedResult(data: ScriptData, value: unknown): ScriptResult | null;

/** The subset of Figma's Plugin API the script uses; member names as in Figma's documented API. */
export interface FigmaSubset {
	/* root, currentPage, getNodeByIdAsync, setCurrentPageAsync, createSection, createFrame */
}
```

- The fixed script is a plain function `placeFrames(figma: FigmaSubset, data: ScriptData): Promise<ScriptResult>` in the same file. `scriptFor` returns `const data = ${JSON.stringify(data)};\nreturn await (${String(placeFrames)})(figma, data);` and throws when the result is over 50,000 characters. `placeFrames` uses only its parameters and the API subset: no imports, no closures over module values, no `loadAllPagesAsync`, `setPluginData`, `createImageAsync`.
- Behaviour (the spec's "The app's script"):
  - Page: `pageId` → `getNodeByIdAsync`, walk `parent` up to the `PAGE`; null → `figma.root.children[0]`. `await figma.setCurrentPageAsync(page)`.
  - Section per flow: by `sectionId` if it still exists on that page and is a `SECTION`; else a `SECTION` named exactly `flow.name` among the page's children; else `createSection()`, named `flow.name`, at `x = 0`, `y` = 400 below the lowest bottom of `appSections` still on the page (else of all page children; 0 on an empty page).
  - Frame: by `knownId` if `getNodeByIdAsync` gives a `FRAME`; else a `FRAME` named exactly `name` in the section (or, when `designId` is set, in the design frame's parent); else `createFrame()`, named `name`, resized to `width × height`, `fills = []`. A made frame goes right of the last frame in its screen's row (gap 80; rows stacked by `row` order, 160 between rows, 80 padding inside the section), or, with a `designId` that resolves, right of the design frame (gap 80, same `y`) in its parent. The section is grown to fit what was made.
  - A frame or section that already existed keeps its size, place and name.
  - Returns ids for every asked frame in data order.
- Produces (testing/fake-figma.ts): `fakeFigma(): { figma: FigmaSubset; page(name): FakeNode; node(id): FakeNode | undefined; changes: string[] }` — nodes with `id` (`'<n>:<m>'`), `type`, `name`, `x`, `y`, `width`, `height`, `parent`, `children`, `appendChild`, `resize`, `resizeWithoutConstraints`, `fills`, `remove`; `changes` logs every write as `'<id> <prop>'` so tests can assert nothing else was touched.
- Tests run the **built string**, not the function: `new (async () => {}).constructor('figma', scriptFor(data))(fake.figma)`.

- [ ] **Step 1: Write failing tests**

```ts
test('script: an empty page gets one section per flow and one frame per variant, sized to the screenshot', async () => {
	const fake = fakeFigma();
	const result = await runScript(fake, data({ flows: [flowA(2 screens × 2 variants)] }));
	assert.equal(fake.page('Shots').children.filter((n) => n.type === 'SECTION').length, 1);
	assert.deepEqual(result.frames.map((f) => [f.screenId, f.variant]), [['s1', 'default'], ['s1', 'dark'], ['s2', 'default'], ['s2', 'dark']]);
	assert.equal(fake.node(result.frames[0].nodeId)?.width, 1440);
});

test('script: a known frame id is reused, and it keeps its place and size', async () => { /* move it to x=5000, resize to 10×10, run again with knownId → same id, x 5000, width 10 */ });
test('script: a frame found by name when its id is gone', async () => { /* knownId of a removed node, a frame named `01 Home · default` in the section → its id */ });
test('script: a known id that is now a text node makes a new frame', async () => { /* … */ });
test('script: a deleted frame is made again', async () => { /* remove the frame, run → new id, in the row */ });
test('script: a linked design frame in this file gets the screenshot to its right, top-aligned', async () => { /* design at x 0 y 0 w 1440 → new frame x 1520 y 0, parent = design's parent */ });
test('script: other nodes on the page are never touched', async () => { /* page with a text node and an unrelated frame → changes has no entry for their ids */ });
test('script: a new section goes below the sections the app made', async () => { /* … */ });
test('script: a page link to a node inside a page uses that page', async () => { /* … */ });
test('script: names that look like code stay text', async () => {
	const name = "'); figma.root.remove(); // ${x} `</script>` 🙂 " + 'x'.repeat(300);
	const result = await runScript(fake, data({ flows: [flowNamed(name)] }));
	assert.equal(fake.node(result.sections[0].nodeId)?.name, name);
});
test('scriptFor: a batch over the code limit throws', () => { /* 2000 frames → throws */ });
test('scriptFor: never uses loadAllPagesAsync, setPluginData or createImageAsync', () => { /* regex on scriptFor(small) */ });
test('checkedResult: a missing, extra or malformed id is refused', () => { /* three cases → null */ });
```

- [ ] **Step 2: Run** `node --test src/main/figma-script.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `placeFrames`, `scriptFor`, `checkedResult` and the fake.
- [ ] **Step 4: Gate.**
- [ ] **Step 5: Commit** `feat: the app's own script for placing frames in Figma`.

---

### Task 6: What a placement places, in batches

**Files:**

- Create: `src/main/figma-work.ts`
- Test: `src/main/figma-work.test.ts`

**Interfaces:**

- Consumes: `ScriptData`, `scriptFor` (Task 5); `FigmaPlacements` (Task 4); `figmaPageOf` (Task 3); `captureFile`/`CaptureEntry`; `variantList`; `compareVariant`; `screenStoreKey`; `DesignLink`.
- Produces:

```ts
export interface PlannedPicture {
	ref: ScreenRef;
	variant: string;
	/** Absolute path from the capture record. */
	file: string;
	/** Of the capture, to tell later whether it changed. */
	sha256: string;
	linked: boolean;
}
export interface Batch {
	/** `flow-photographer batch <n>`, from 1. */
	name: string;
	code: string;
	/** In the order the script returns its frames, which is the order of `upload_assets`' nodeIds. */
	pictures: PlannedPicture[];
}
export interface PlacementWork {
	fileKey: string;
	batches: Batch[];
	total: number;
}

export const batchName = (n: number) => `flow-photographer batch ${n}`;

/** Null when nothing is to be placed (no Figma page, nothing new or changed in scope). */
export function placementWork(input: {
	project: Project;
	flows: Flow[];
	scope: CaptureScope;
	captures: Record<string, ScreenCaptures>; // by screenStoreKey
	placed: FigmaPlacements;
	links: Record<string, DesignLink>; // by screenStoreKey
}): PlacementWork | null;
```

- Rules:
  - Scope as `jobsOf` in capture.ts reads it: active flows only, live screens only, a screen's `row` = its 1-based place among live screens (same as the file name's `NN`). Move `jobsOf`'s scope part into an exported `screensInScope(flows, scope): { flow: Flow; screens: { screen: Screen; place: number }[] }[]` in `src/main/capture-scope.ts` and use it from both (capture.ts keeps its behaviour; its tests prove it).
  - Variants in `variantList(project.variants)` order; only those with a current capture.
  - A picture is planned when there's no stored frame for it in this `fileKey`, or its `sha256` is null, or differs from the capture's.
  - Stored frames and sections whose `fileKey` isn't the page's are ignored (`knownId`/`sectionId` null).
  - `designId` only for the screen's compared variant (`compareVariant(variants, captures, null)`) and only when the link's `fileKey` is the page's; `linked` = the screen has a link in the page's file and this is its compared variant.
  - `appSections` = every stored section id in this file.
  - Batches: walk flows in order; start a new batch when the next flow, or the next screen of a flow that alone is over 60 pictures, would take the batch past 60 pictures or `scriptFor` past 50,000 characters. A screen's variants stay in one batch.

- [ ] **Step 1: Write failing tests**

```ts
test('placementWork: new and changed screenshots are planned, unchanged ones not', () => {
	/* placed sha equal → absent; differs → present; none stored → present */
});
test('placementWork: a frame known but never filled is planned again', () => {
	/* sha256 null → present, knownId set */
});
test('placementWork: a one-screen run never plans the rest of the project', () => {
	/* scope screens [s2] → only s2 */
});
test('placementWork: inactive flows and deleted screens are left out', () => {
	/* … */
});
test('placementWork: frames stored for another file are ignored', () => {
	/* placed in 'Old', page in 'New' → knownId null everywhere, sectionId null */
});
test('placementWork: a design link in another file gets no side-by-side', () => {
	/* designId null, linked false */
});
test('placementWork: only the compared variant goes beside the design frame', () => {
	/* 2 widths, frame link → designId on the first only */
});
test('placementWork: no Figma page, or nothing changed, is null', () => {
	/* … */
});
test('placementWork: 61 pictures in one flow make two batches, a screen never split', () => {
	/* 61 screens × 1 → [60, 1]; 30 screens × 3 → [60, 30] */
});
test('placementWork: batches named from 1 in flow order', () => {
	/* names */
});
```

Add to `src/main/capture.test.ts`: `'screensInScope keeps flow order and counts places among live screens'` only if no existing capture test covers `place` (check first; the existing `jobsOf` behaviour tests are the guard).

- [ ] **Step 2: Run** `node --test src/main/figma-work.test.ts src/main/capture.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Gate.**
- [ ] **Step 5: Commit** `feat: choose what to place in Figma and split it into batches`.

---

### Task 7: Tool results in the stream, and posting pictures

**Files:**

- Create: `src/main/figma-stream.ts`
- Create: `src/main/figma-uploads.ts`
- Modify: `src/main/testing/streams.ts`
- Test: `src/main/figma-stream.test.ts`, `src/main/figma-uploads.test.ts`

**Interfaces:**

- Produces (figma-stream.ts, imports nothing from electron, so the hook can use it):

```ts
export interface ToolUse {
	id: string;
	name: string;
	input: Record<string, unknown>;
}
export interface ToolResult {
	toolUseId: string;
	text: string;
	isError: boolean;
}
/** From one stream-json line, or one transcript line: they share the `message.content` shape. */
export function toolUses(line: string): ToolUse[];
export function toolResults(line: string): ToolResult[];
/** The tool name without its server prefix: `use_figma` for `mcp__claude_ai_Figma__use_figma`. */
export function bareTool(name: string): string;
```

`text` joins the result's text blocks (a string `content` counts as one). Shapes as the probe recorded.

- Produces (figma-uploads.ts):

```ts
/** Pinned from the probe (Task 1). */
export const uploadHost = '<from probe>';
export const maxImageBytes = 10 * 1024 * 1024;
/** Upload addresses and their target nodes from `upload_assets`' result text; null when it isn't that shape. */
export function uploadTargets(text: string): { url: string; nodeId: string }[] | null;
export function isUploadAddress(url: string, host?: string): boolean; // https:, exact host, no credentials
export type PostPng = (url: string, bytes: Uint8Array, signal: AbortSignal) => Promise<boolean>;
/** POST with `Content-Type: image/png`; true on 2xx. One retry on failure. */
export function postPng(fetchFn?: typeof fetch): PostPng;
```

- Produces (streams.ts): `toolUseLine({ id, name, input }): string` and `toolResultLine({ toolUseId, text, isError? }): string`, hand-written, made-up ids, in the shapes the probe recorded.

- [ ] **Step 1: Write failing tests**

```ts
test('toolResults: a tool result line gives its text', () => {
	assert.deepEqual(toolResults(toolResultLine({ toolUseId: 'toolu_1', text: '{"a":1}' })), [
		{ toolUseId: 'toolu_1', text: '{"a":1}', isError: false },
	]);
});
test('toolUses: an assistant line gives its tool calls', () => {
	/* … */
});
test('toolResults: other lines give nothing', () => {
	/* planLine, resultLine, 'not json' → [] */
});
test('bareTool: strips any server prefix', () => {
	/* … */
});
test('uploadTargets: reads each address with its node', () => {
	/* fixture text → [{url,nodeId}] */
});
test('uploadTargets: an entry without its node is left out', () => {
	/* … */
});
test('isUploadAddress: only https on the pinned host', () => {
	assert.equal(isUploadAddress(`https://${uploadHost}/x`), true);
	for (const url of [
		'http://' + uploadHost + '/x',
		'https://evil.example/x',
		`https://${uploadHost}.evil.example/x`,
		`https://u:p@${uploadHost}/x`,
		'not a url',
	])
		assert.equal(isUploadAddress(url), false);
});
test('postPng: a failed POST is retried once', async () => {
	/* fake fetch 500 then 200 → true, 2 calls, header image/png */
});
test('postPng: two failures give false', async () => {
	/* … */
});
```

- [ ] **Step 2: Run** `node --test src/main/figma-stream.test.ts src/main/figma-uploads.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Gate.**
- [ ] **Step 5: Commit** `feat: read Figma tool results from the stream and post pictures`.

---

### Task 8: The hook and the placing run's arguments

**Files:**

- Create: `src/main/figma-hook.ts` (run by `claude` as `node <file> <runDir>`; `if (import.meta.main)` entry; imports only `node:` modules and figma-stream.ts)
- Create: `src/main/figma-place-claude.ts`
- Test: `src/main/figma-hook.test.ts`, `src/main/figma-place-claude.test.ts`

**Interfaces:**

- Consumes: `toolUses`, `toolResults`, `bareTool` (Task 7); `checkedResult`, `ScriptData` (Task 5); `Batch`, `batchName` (Task 6); `figmaDenyRules`, `figmaPlaceTools` (Task 3); `streamArgs`, `effortFor` (claude.ts).
- Produces (figma-place-claude.ts):

```ts
/** What the hook reads from the run folder: written by main only, before the run starts. */
export interface HookPlan {
	fileKey: string;
	/** Full tool names allowed, by bare name. */
	tools: Record<(typeof figmaPlaceTools)[number], string[]>;
	batches: { name: string; code: string; data: ScriptData }[];
}
export const hookPlanFile = 'plan.json';
export const deniedMessage = "Claude tried a Figma call the app didn't plan; nothing more was placed.";
export const hookPath: string; // fileURLToPath(new URL('./figma-hook.ts', import.meta.url))
/** Single-quoted for the shell `claude` runs hooks with. */
export function shellQuote(text: string): string;
export function placePrompt(input: { fileKey: string; batches: { name: string; count: number }[] }): string;
export function placeArgs(input: {
	prompt: string;
	runDir: string;
	tools: string[]; // every allowed full name
	prefixes: string[];
	allowRules: string[];
	model: ModelChoice;
}): string[];
```

`placeArgs` gives `['-p', prompt, ...streamArgs(model, effortFor('figma')), '--tools', '', '--allowedTools', tools.join(','), '--permission-mode', 'dontAsk', '--settings', JSON.stringify({ permissions: { deny: figmaDenyRules({ prefixes, allowed: figmaPlaceTools, allowRules }) }, hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `node ${shellQuote(hookPath)} ${shellQuote(runDir)}` }] }] } }), '--setting-sources', 'user', '--no-session-persistence']`, adjusted only as Task 1's rulings say.

`placePrompt` names `create_session`, then per batch `use_figma` with the file key and `code` set exactly to the batch name, then `upload_assets` with the file key, `count` and the `nodeIds` from that batch's result in order; then answer `done`. It holds the file key, batch names and counts only.

- Produces (figma-hook.ts):

```ts
export type HookAnswer =
	| { decision: 'allow'; updatedInput?: Record<string, unknown> }
	| { decision: 'deny'; reason: string };
/** One PreToolUse decision. `transcript` is the transcript's lines (read by the caller from `transcript_path`). */
export function decide(
	plan: HookPlan,
	input: { tool_name: string; tool_input: Record<string, unknown> },
	transcript: string[]
): HookAnswer;
```

Rules:

- `create_session` (any allowed full name): allow only when `fileKey` is `plan.fileKey`.
- `use_figma`: allow only when `fileKey` is the plan's and `code` equals a batch name; answer `updatedInput` = the input with `code` replaced by that batch's `code`.
- `upload_assets`: find the last `use_figma` tool use in the transcript whose `code` (as the probe says the transcript records it) is a batch name, and its tool result; `checkedResult(batch.data, JSON.parse(text))`; allow only when `fileKey` is the plan's, `nodeIds` deep-equals that result's frame ids in order, and `count` equals their number.
- Any other tool, a tool name not in `plan.tools`, a missing or unreadable plan or transcript: deny with `deniedMessage`.
- The entry reads stdin, `plan.json` from `argv[2]` and the transcript from `transcript_path`, and prints `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":…,"permissionDecisionReason"?,"updatedInput"?}}`. Any thrown error prints a deny. It never reads any other path.

- [ ] **Step 1: Write failing tests**

```ts
test('hook: a batch name is swapped for its script', () => {
	const answer = decide(
		plan,
		{ tool_name: useFigma, tool_input: { fileKey: 'AbC', code: batchName(1), description: 'x' } },
		[]
	);
	assert.deepEqual(answer, {
		decision: 'allow',
		updatedInput: { fileKey: 'AbC', code: plan.batches[0].code, description: 'x' },
	});
});
test('hook: use_figma with any other code is denied', () => {
	/* code 'figma.root.remove()' → deny deniedMessage */
});
test('hook: another file key is denied', () => {
	/* use_figma and upload_assets */
});
test('hook: upload_assets with exactly the returned ids is allowed', () => {
	/* transcript = [toolUseLine(use_figma batch 1), toolResultLine(script result)] */
});
test('hook: upload_assets with other, fewer or reordered ids is denied', () => {
	/* three cases */
});
test('hook: upload_assets before any script result is denied', () => {
	/* empty transcript */
});
test('hook: any other tool is denied', () => {
	/* get_screenshot, Bash */
});
test('hook script: answers from stdin and denies when the plan is missing', async (t) => {
	// spawn `node figma-hook.ts <tmpdir>` through run() with stdin; parse stdout
});

test('placeArgs: only the three tools, no built-ins, user sources, the hook from the app folder', () => {
	const args = placeArgs({ prompt: 'p', runDir: '/tmp/run x', tools, prefixes, allowRules: [], model: 'haiku' });
	assert.equal(args[args.indexOf('--tools') + 1], '');
	assert.equal(args[args.indexOf('--setting-sources') + 1], 'user');
	const settings = JSON.parse(args[args.indexOf('--settings') + 1]);
	assert.equal(settings.hooks.PreToolUse[0].hooks[0].command, `node ${shellQuote(hookPath)} '/tmp/run x'`);
});
test('shellQuote: a single quote in a path stays inside the word', () => {
	/* "a'b" → `'a'\\''b'` */
});
test('placePrompt: holds batch names and counts, never screen or flow names', () => {
	/* no 'Home' in prompt */
});
```

If `run()` can't pass stdin, the spawn test uses `node:child_process` directly (test code only) — note it as a ruling.

- [ ] **Step 2: Run** `node --test src/main/figma-hook.test.ts src/main/figma-place-claude.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Gate.**
- [ ] **Step 5: Commit** `feat: hold the placing run to the app's script with a PreToolUse hook`.

---

### Task 9: The placer

**Files:**

- Create: `src/main/figma-place.ts`
- Modify: `src/shared/types.ts` (result type below)
- Test: `src/main/figma-place.test.ts`

**Interfaces:**

- Consumes: Tasks 3–8; `UsageHub` (`start`, `wrap`, `finish`, `stopped`), `stoppedEnd`; `RunClaude`; `FigmaTools`; `CaptureStore.get`; `DesignStore.get`; `readInside` behaviour via the capture store (read the PNG only inside the screenshot folder).
- Produces (types.ts):

```ts
export const placementStates = ['placed', 'partial', 'failed', 'skipped', 'cancelled'] as const;
export interface FigmaPlacementResult {
	state: (typeof placementStates)[number];
	placed: number;
	total: number;
	/** Why some or all weren't placed; null when all were. */
	reason: string | null;
	/** Screens with a design link in the page's file that this placement placed. */
	linked: ScreenRef[];
}
```

- Produces (figma-place.ts):

```ts
export function createFigmaPlacer(deps: {
	captures: CaptureStore;
	design: DesignStore;
	store: FigmaStore;
	figma: FigmaTools;
	dataDir: string;
	settings: () => Promise<AppSettings>;
	usage: UsageHub;
	runClaude?: RunClaude;
	post?: PostPng;
	allowRules?: () => Promise<string[]>;
	now?: () => Date;
}): {
	/** Null when there is nothing to place. Never throws: every failure is a result. */
	place(input: {
		project: Project;
		flows: Flow[];
		scope: CaptureScope;
		signal: AbortSignal;
		progress: (placed: number, total: number) => void;
	}): Promise<FigmaPlacementResult | null>;
};
```

- Flow (spec "A placement, step by step"):
  1. `placementWork(...)`; null → return null.
  2. `figma.check()` not `connected` → `skipped`, reason `Not placed in Figma: connect Figma to Claude (claude.ai, Settings, Connectors).`, no run.
  3. Run folder `path.join(dataDir, 'runs', randomUUID())`, `plan.json` written (mode 0o600); removed in `finally`.
  4. `usage.start({ job: 'figma', projectId, projectName, cancel })` with its own `AbortController` chained to `signal`; `run.wrap(runClaude)` with `placeArgs`, `cwd: runDir`, `timeoutMs: 10 * 60_000`.
  5. `onLine`: for each `toolUses` remember id → bare name and input. For each `toolResults`:
     - result of `use_figma` for batch k: `checkedResult`; null → abort, `failed` with reason `Figma's answer didn't match what the app asked for.`; else `store.saveFrames` at once.
     - result of `upload_assets` for batch k: `uploadTargets`; for each target whose `nodeId` is one of the batch's frames and `isUploadAddress(url)`: read the PNG (≤ `maxImageBytes`, else left out with `over 10 MB`), hash the bytes read, `post`, then `store.markPlaced(sha)` and `progress`. A batch picture with no target, or a target on another host, is left out (`Figma gave no upload address`). Posts run as results arrive; the placer awaits them all before it ends.
     - any `isError` result whose text contains `deniedMessage` → abort, `failed` with `deniedMessage`.
     - `create_session` error → abort, `failed` with the result text shortened to its first sentence (≤ 120 characters).
  6. End: aborted by `signal`/`cancel` → `cancelled` (stop by the hub → its `stoppedEnd` message as reason); the run failed (`claudeFailure`) → `failed`; all placed → `placed`; some → `partial` with the first left-out reason; none and nothing failed outright → `failed`. `usage.finish` with the matching ending. `figma.markWorked(now)` when any picture was placed. When the run's output shows Figma tools refused by name, call `figma.learn(prefixesFromDenials(stdout), offered)` as design-review.ts does, but don't retry: the next run uses the learned prefix.
  7. `linked` = refs of placed pictures with `linked: true`.

- [ ] **Step 1: Write failing tests** (fake `runClaude` that feeds `onLine` hand-written lines; fake `post`; real stores in a temp dir; `memoryHub()`)

```ts
test('placer: frames are saved right after the script, before any upload', async (t) => {
	/* post never resolves until checked: store has nodeIds with sha256 null */
});
test("placer: pictures go to the addresses in the tool result, not to one in Claude's text", async (t) => {
	/* assistant text line has an https://uploadHost/evil url → never posted */
});
test('placer: an address on another host is never posted to', async (t) => {
	/* … partial, reason */
});
test('placer: a failed POST is retried once, then left for next time', async (t) => {
	/* post false → partial, sha256 stays null */
});
test('placer: a screenshot over 10 MB is left out, the rest placed', async (t) => {
	/* … */
});
test('placer: the recorded sha256 is of the bytes posted', async (t) => {
	/* replace the file after capture → markPlaced sha = hash of new bytes */
});
test('placer: a screenshot gone from the folder is left out, the rest placed', async (t) => {
	/* … */
});
test("placer: a script answer that doesn't match fails the placement", async (t) => {
	/* extra id → failed, no post */
});
test('placer: a denied call fails the placement with the plain message', async (t) => {
	/* isError result with deniedMessage → failed, reason deniedMessage */
});
test('placer: not connected is skipped without a Claude run', async (t) => {
	/* runClaude never called */
});
test('placer: nothing new to place gives null', async (t) => {
	/* … */
});
test('placer: a cancel between batches keeps the first batch placed', async (t) => {
	/* abort after batch 1 posts → cancelled, placed = batch 1 */
});
test('placer: one Usage row for the figma job, with its meter, warning and stop', async (t) => {
	// memoryHub(settings with stop at 50%); feed planLine({ five: 0.6 }) → stopped; lines[0].job === 'figma'; warnings has the figma warning
});
test('placer: linked lists the placed screens with a design link in this file', async (t) => {
	/* … */
});
test('placer: the run folder is removed afterwards', async (t) => {
	/* … */
});
```

- [ ] **Step 2: Run** `node --test src/main/figma-place.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Gate.**
- [ ] **Step 5: Commit** `feat: place a capture run's screenshots in Figma`.

---

### Task 10: Capture runs place, and the bridge

**Files:**

- Modify: `src/main/capture.ts:93-531` (deps, `start`, `cancel`)
- Modify: `src/shared/types.ts` (`CaptureEvent`, `RunSummary`, `runJobs`)
- Modify: `src/shared/usage-numbers.ts:4` (`jobLabels.figma = 'Figma'`)
- Modify: `src/shared/bridge.ts`, `src/preload/preload.ts`, `src/main/ipc-input.ts`, `src/main/main.ts`
- Create: `src/main/linked-compare.ts`
- Modify: `src/renderer/features/usage/UsageWarnings.tsx:16`, `src/renderer/test/fakeBridge.ts`
- Test: `src/main/capture.test.ts`, `src/main/linked-compare.test.ts`, `src/main/ipc-input.test.ts`, `src/main/usage-store.test.ts`

**Interfaces:**

- Consumes: `createFigmaPlacer().place` (Task 9); `createFigmaStore` (Task 4); `figmaPageOf` (Task 3); `compareVariant`; the review manager's `start(projectId, ref): Promise<void>` (it resolves when the comparison ends) and `cancel()`.
- Produces:
  - `CaptureEvent.state` gains `'placing'`; `CaptureEvent.placing?: { placed: number; total: number }`.
  - `RunSummary.figma?: FigmaPlacementResult` (absent when nothing was placed or there is no page).
  - `runJobs` gains `'figma'` (last).
  - capture deps gain `place?: (input) => Promise<FigmaPlacementResult | null>` (the placer's `place`); the manager gains `cancelPlacement(): void`.
  - In `start`, after `captures.setLastRun` and `stoppedEnd`: when the run ended `done` and wasn't cancelled or stopped, emit `{ state: 'placing', message: 'Placing in Figma…', placing: { placed: 0, total } }` on progress, `await place(...)` with its own `AbortController`, then `setLastRun` again with `figma` and emit `done` with the summary. Still inside the `try`, so `running` holds the lock until placing ends. `cancel()` during placing aborts only the placement.
  - `createLinkedCompare({ reviews }: { reviews: { start(projectId: string, ref: ScreenRef): Promise<void>; cancel(): void } })` → `{ start(projectId: string, refs: ScreenRef[]): Promise<void>; cancel(): void }`: one review after another; `cancel()` stops the current one and the rest.
  - Bridge (channels, `FlowBridge`, preload, main handlers):

```ts
getFigmaFrames: (projectId: string) => Promise<FigmaFrames>;
openFigmaFrame: (projectId: string, flowId: string, screenId: string, variant: string | null) => Promise<boolean>;
openFigmaPage: (projectId: string) => Promise<boolean>;
cancelFigmaPlacement: (projectId: string) => Promise<void>;
compareLinked: (projectId: string, screens: ScreenRef[]) => Promise<void>;
```

    Spec's `openFigmaFrame(projectId, screenId, variant)` and `compareLinked(projectId, screenIds)` take refs here, because screen ids are unique only within a flow (ruling). `variant: null` = the screen's compared variant. Main validates with `projectId`, `itemId`, `variantName` (or null), a new `screenRefs(value)` (array of `{flowId, screenId}`, at most the project's screen count); refs must exist in the project's flows; `compareLinked` refs must each have a design link. `openFigmaFrame`/`openFigmaPage` build the address from stored ids / the project's own `figmaPage` (re-checked with `isFigmaPage`) and call `shell.openExternal`; false when there is none.

- main.ts: build the placer and figma store; pass `place` into the capture manager; `cancelDesignReview` also calls `linked.cancel()`; `deleteProject` also `figmaStore.remove`.
- `UsageWarnings` `cancels.figma = () => bridge.cancelFigmaPlacement(projectId)`; `fakeBridge.emptyUsage.byJob.figma`; fakeBridge defaults for the five functions.

- [ ] **Step 1: Write failing tests**

```ts
test('capture: a finished run places its screenshots before it lets go of the lock', async (t) => {
	// place resolves only when released; a second start meanwhile is refused; events include 'placing' then 'done' with summary.figma
});
test('capture: a cancelled run places nothing', async (t) => {
	/* place never called */
});
test('capture: a run stopped at the limit places nothing', async (t) => {
	/* … */
});
test('capture: cancel while placing stops placing only, and the run still ends done', async (t) => {
	/* … */
});
test('capture: a failed placement leaves the run done with its screenshots', async (t) => {
	/* place → failed; state done; captures saved */
});
test('capture: runningProjectId stays set while placing, so a delete waits for it', async (t) => {
	/* place pending → runningProjectId() === id; released → null */
});
test('linked compare: one review after another, and cancel stops the rest', async (t) => {
	/* 3 refs, cancel during 2nd → 3rd never started */
});
test('ipc input: screen refs must be objects with two ids', () => {
	/* … */
});
test('usage store: a log line for the figma job is kept', async (t) => {
	/* … */
});
```

Main handlers are thin; their checks are covered by the ipc-input tests.

- [ ] **Step 2: Run** `node --test src/main/capture.test.ts src/main/linked-compare.test.ts src/main/ipc-input.test.ts src/main/usage-store.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Gate.**
- [ ] **Step 5: Commit** `feat: capture runs place in Figma; bridge for frames and linked comparisons`.

---

### Task 11: The window

**Files:**

- Modify: `src/renderer/features/capture/CaptureStatus.tsx`, `src/renderer/features/capture/useCapture.ts`, `src/renderer/features/capture/summaryText.ts`
- Modify: `src/renderer/features/design/ScreenDesignActions.tsx`, `src/renderer/features/capture/CaptureViewer.tsx`
- Modify: `src/renderer/lib/queries.ts`, `src/renderer/lib/events.ts`
- Test: matching `*.test.tsx` / `summaryText.test.ts` / `events.test.ts`

**Interfaces:**

- Consumes: the Task 10 bridge, `CaptureEvent.placing`, `RunSummary.figma`.
- Produces:
  - `keys.figmaFrames(projectId)`; `useFigmaFrames(projectId)`; added to `projectQueryKeys`; `onCaptureEvent` invalidates it on `done`.
  - `useCapture().running` is true for `'placing'` too.
  - `figmaLine(result: FigmaPlacementResult): string` in summaryText.ts, and `summaryLines` appends it after the first line:
    - `placed` → `Placed ${placed} screenshot(s) in Figma.`
    - `partial` → `Placed ${placed} of ${total} in Figma: ${reason}.`
    - `skipped` / `failed` → `reason` (failed: `Not placed in Figma: ${reason}` unless it already starts with `Not placed`)
    - `cancelled` → `Placing in Figma cancelled: placed ${placed} of ${total}.`
- CaptureStatus while `placing`: heading `Placing in Figma`, `Placed {placed} of {total}`, `<UsageMeter job="figma" projectId>`, Cancel → `cancelFigmaPlacement`. After `done` with `summary.figma`: **Open page** (→ `openFigmaPage`) when anything was placed, and **Compare linked screens (N)** with N = `summary.figma.linked.length`, shown when N > 0, calling `compareLinked(projectId, linked)` once and hidden after the click.
- ScreenDesignActions: **Open in Figma** (→ `openFigmaFrame(projectId, flowId, screenId, null)`) when `useFigmaFrames` lists the screen. CaptureViewer: **Open in Figma** for the variant it shows, when listed.

- [ ] **Step 1: Write failing tests**

```ts
test('placing step shows progress, the Figma meter and Cancel', async () => {
	/* emitCapture placing {3,12} → 'Placing in Figma', 'Placed 3 of 12'; Cancel → cancelFigmaPlacement('p1') */
});
test('summary: placed, partial, skipped, failed and cancelled lines', () => {
	/* figmaLine for each, exact text from Global Constraints */
});
test('summary: Open page and Compare linked screens (2) after placing', async () => {
	/* click → compareLinked('p1', refs); button gone */
});
test('summary: no Compare button when no placed screen is linked', async () => {
	/* … */
});
test('menu: Open in Figma only for a placed screen', async () => {
	/* getFigmaFrames → {key: ['default']} → item present; click → openFigmaFrame(p, f, s, null) */
});
test('viewer: Open in Figma opens the shown variant', async () => {
	/* … */
});
```

- [ ] **Step 2: Run** `pnpm vitest run src/renderer`. Expected: FAIL.
- [ ] **Step 3: Implement.** No `href` from data: buttons call the bridge.
- [ ] **Step 4: Gate.** Then `FLOW_USER_DATA=$(mktemp -d) FLOW_VIEW=settings FLOW_SNAPSHOT=<scratch>/settings.png pnpm start` and `FLOW_VIEW=usage`, both themes; look at both pictures (the Figma row shows).
- [ ] **Step 5: Commit** `feat: placing step, Figma summary and Open in Figma in the window`.

---

### Task 12: Docs and a live check

**Files:**

- Modify: `README.md` (new section "Screenshots in Figma" after "Screenshots"; "Claude models and usage" names the Figma job)
- Modify: `CLAUDE.md` (Rules)

- [ ] **Step 1: README** "Screenshots in Figma": what is placed where (section per flow, row per screen, frame per variant, side by side for a linked design frame in the same file); that it needs the Figma connector in claude.ai; what Claude may do in the file (only the app's script and uploads into frames it named); that frames are never deleted or moved; that frame ids stay on this Mac; Compare linked screens.
- [ ] **Step 2: CLAUDE.md** Rules: the headless-run line names the exception — "The Figma placing run (`src/main/figma-place*.ts`) gets Figma write tools only through a `PreToolUse` hook that allows nothing but the app's own script and checked uploads." The `run()` line adds the hook command (a constant, paths single-quoted) to its exceptions.
- [ ] **Step 3: Gate.**
- [ ] **Step 4: Commit** `docs: screenshots in Figma`.
- [ ] **Step 5: Live check** (needs the user's test file; nothing from it goes into the repo): set the test project's Figma page to the test file, take screenshots of one flow, and check: one section, one frame per variant, pictures in, Open in Figma opens the frame. Move a frame and retake: same frame, same place, new picture. Record the result in the ledger. If the real API differs from the fake, fix the fake and the script with a failing test first.

---

## Self-review notes

- Spec coverage: goals → Tasks 5, 6, 9, 10, 11; anti-goals → Tasks 3, 7, 8, 9; storage → 4; window → 11; bridge → 10; failures → 9; tests list → each task; left-to-builder → 1 (probe), 5 (fake, spacing), 10 (capture channel), 11 (wording), 12 (README).
- Rulings already in the plan: refs instead of bare screen ids on two bridge functions; placement events on the capture channel; `node-id` written `a-b` in links; a missing `node-id` uses the file's first page; `unknown` connector state skips like `not-connected`; no in-run retry when tool prefixes are wrong (the placer calls `figma.learn` so the next run works).
