# Claude Models and Usage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Claude job runs on a model the designer picks (cheap defaults), token and plan usage are measured live, the designer is warned and can cancel, a run stops itself at 40% of the 5-hour window, and a Usage page shows the history.

**Architecture:** `claude -p` switches to `--output-format stream-json --verbose`, run through a new streaming runner; the runner hands each line to a per-run usage tracker and still returns the final `result` line as `stdout`, so every existing parser keeps working unchanged. A usage hub in main owns settings, the latest plan values, warnings and the usage log; managers (scan, capture, comparison) open one tracker per run. The window gets Settings and Usage pages, a live meter line and warning notices.

**Tech Stack:** Electron 45 main process (TypeScript run directly, `node:test`), React 19 + Tailwind 4 + TanStack Query window (Vitest), `claude` CLI 2.1.333.

**Spec:** `docs/superpowers/specs/2026-12-03-claude-usage-design.md`

## Global Constraints

- `pnpm typecheck`, `pnpm test`, `pnpm lint` and `pnpm format:check` pass after every task; node test summary says `skipped 0`.
- Erasable TypeScript only (no `enum`, `namespace`, constructor parameter properties); `.ts` extensions in imports.
- Commands run without a shell, arguments as an array (`run()` / the new `runStreaming()` in `src/main/run.ts`).
- Headless Claude runs keep read-only tools, the deny rules, `--setting-sources user`; the new flags are added, nothing is removed.
- The window has no Node access; main checks every value the window sends (`src/main/ipc-input.ts`). Values shown as text in JSX; no `dangerouslySetInnerHTML`; no `href`/`src` from data.
- Model aliases are exactly `haiku`, `sonnet`, `opus`. Effort per job is fixed: scan `medium`, capture `medium`, explain `low`, review `medium`; the Opus retry uses `medium`.
- Defaults: scan `sonnet`, capture `sonnet`, explain `haiku`, review `sonnet`; `opusRetry: true`; `warnRunPercent: 10`; `warnPlanPercent: 80`; `stopRunPercent: 40`; `stopEnabled: true`.
- The usage log never holds prompts, answers, repo paths or session data: numbers, model names, job, project id, times, outcome only. Settings and usage are never exported or shared.
- The repo is public: test fixtures are hand-written from the stream shape in the spec, never pasted from a real run (a real stream carries local paths and hook output).
- "at API prices" labels every dollar figure.
- No new dependencies.
- Commit after each task with the message it gives; no attribution lines; never push.

## Review Focus

1. **A cancelled or killed `claude` has no `result` line.** `runClaude` must return `stdout: ''` then, and every caller must report it as today's unreadable/cancelled answer, not crash. Test in Task 1.
2. **Huge output.** A capture stream can run to many MB; the runner must not hold every line: it keeps only the last `result` line and a capped stderr, and splits lines correctly across chunks. Test in Task 1.
3. **Two runs at once** (a scan and a comparison): each has its own tracker and share, but a plan warning (80%, Claude's own warning) shows once per window reset across both. Test in Task 5.
4. **A hand-edited or corrupt `settings.json` / `usage.jsonl`.** Unknown model, out-of-range percentage, stop at or below the warning, broken JSON line: each field falls back on its own, each bad log line is skipped. Tests in Tasks 2 and 5.
5. **Odd plan numbers:** `utilization` missing, not a number, negative or above 1, `resetsAt` missing, the 5-hour window resetting mid-run. No warning or stop from bad data; a reset keeps the share so far. Test in Task 4.

---

## File structure

| File                                                                                                                                           | Responsibility                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `src/main/run.ts` (modify)                                                                                                                     | `runStreaming()`: spawn, line callback, same `RunResult` contract.                                                |
| `src/main/claude.ts` (modify)                                                                                                                  | `runClaude` streams; `RunClaude` options get `onLine`; `readOnlyArgs` gets `model`/`effort` and the stream flags. |
| `src/shared/types.ts` (modify)                                                                                                                 | Settings, usage and plan types.                                                                                   |
| `src/main/settings.ts` (new)                                                                                                                   | Defaults, per-field reading, `createSettingsStore`, `effortFor`.                                                  |
| `src/main/usage-stream.ts` (new)                                                                                                               | Pure parsing of one stream line into a fact.                                                                      |
| `src/main/usage.ts` (new)                                                                                                                      | The usage hub and its per-run tracker: sums, share, warnings, stop, finishing a run.                              |
| `src/main/usage-store.ts` (new)                                                                                                                | `usage.jsonl`: append, prune at 90 days, the report.                                                              |
| `src/main/scan.ts`, `capture.ts`, `capture-flow.ts`, `capture-claude.ts`, `explain.ts`, `design-review.ts`, `design-review-claude.ts` (modify) | Model and effort per job; one tracker per run; Opus retry.                                                        |
| `src/main/main.ts`, `src/main/ipc-input.ts`, `src/shared/bridge.ts`, `src/preload/preload.ts` (modify)                                         | Wiring, checks, bridge functions and events, macOS notification.                                                  |
| `src/renderer/features/settings/` (new)                                                                                                        | Settings page.                                                                                                    |
| `src/renderer/features/usage/` (new)                                                                                                           | Usage page, `UsageMeter`, `UsageWarnings`.                                                                        |
| `src/renderer/app/` (modify)                                                                                                                   | Sidebar items, `View` kinds, snapshot views.                                                                      |
| `README.md` (modify)                                                                                                                           | A "Claude models and usage" section.                                                                              |

---

### Task 1: Streaming runner

**Files:**

- Modify: `src/main/run.ts`, `src/main/claude.ts`
- Test: `src/main/run.test.ts`, `src/main/claude.test.ts`

**Interfaces:**

- Produces:
  - `runStreaming(command: string, args: string[], options: RunOptions & { onLine: (line: string) => void; keep: (line: string) => boolean }): Promise<RunResult>` — `stdout` is the last line for which `keep` returned true (or `''`), `stderr` capped at 64 KB (last part kept).
  - `RunClaude` options become `{ cwd: string; signal: AbortSignal; timeoutMs?: number; onLine?: (line: string) => void }`.
  - `runClaude` uses `runStreaming` with `keep = isResultLine`; exported `isResultLine(line: string): boolean` (parses JSON, `type === 'result'`).

- [ ] **Step 1: Write the failing tests** in `run.test.ts` (top level), using `process.execPath` with `-e` scripts:
  - `runStreaming delivers every line in order, including a last line without a newline` — script writes `'a\nb\nc'` in three chunks split mid-line (`'a\nb'`, `'\nc'`); `onLine` gets `['a','b','c']`.
  - `runStreaming returns only the last kept line as stdout` — lines `x1`, `keep1`, `x2`, `keep2`, `x3` with `keep = (l) => l.startsWith('keep')`; `stdout === 'keep2'`.
  - `runStreaming keeps no line when none is kept` — `stdout === ''`, `ok === true`.
  - `runStreaming behaves like run on timeout, signal and a missing command` — `ok: false`, `code: null` for each, as the existing `run` tests assert.
  - `runStreaming does not hold every line` — script prints 200 000 lines of 100 chars; resolves `ok: true` (proves no `maxBuffer` failure) and `onLine` count is 200 000.
- In `claude.test.ts`: `runClaude returns the result line as stdout` and `runClaude returns an empty stdout when the run has no result line` — inject the runner by testing through a small exported `claudeRunner(runner: typeof runStreaming): RunClaude` factory, with `runClaude = claudeRunner(runStreaming)`.

- [ ] **Step 2: Run and see them fail**

Run: `node --test src/main/run.test.ts src/main/claude.test.ts`
Expected: FAIL, `runStreaming` / `claudeRunner` not exported.

- [ ] **Step 3: Implement** `runStreaming` with `spawn` (`shell: false`, `stdio: ['ignore', 'pipe', 'pipe']`), a partial-line buffer per stdout chunk, flush of the remainder on close, `setTimeout` + `kill()` for the timeout and `signal` passed to `spawn`. Same 15-minute default from `runClaude`. Then `claudeRunner` and `isResultLine` in `claude.ts`.

- [ ] **Step 4: Run and see them pass**

Run: `node --test src/main/run.test.ts src/main/claude.test.ts`
Expected: PASS.

- [ ] **Step 5: Full gate and commit**

Run: `pnpm format && pnpm typecheck && pnpm lint && pnpm format:check && pnpm test`

```bash
git add src/main/run.ts src/main/run.test.ts src/main/claude.ts src/main/claude.test.ts
git commit -m "feat: stream claude output line by line"
```

---

### Task 2: Settings

**Files:**

- Modify: `src/shared/types.ts`, `src/main/ipc-input.ts`, `src/shared/bridge.ts`, `src/preload/preload.ts`, `src/main/main.ts`
- Create: `src/main/settings.ts`
- Test: `src/main/settings.test.ts`, `src/main/ipc-input.test.ts`

**Interfaces:**

- Produces (in `types.ts`):
  - `modelChoices = ['haiku', 'sonnet', 'opus'] as const`; `ModelChoice`.
  - `claudeJobs = ['scan', 'capture', 'explain', 'review'] as const`; `ClaudeJob`.
  - `interface AppSettings { version: 1; models: Record<ClaudeJob, ModelChoice>; opusRetry: boolean; warnRunPercent: number; warnPlanPercent: number; stopRunPercent: number; stopEnabled: boolean }`.
  - `type SaveSettingsResult = { ok: true; settings: AppSettings } | { ok: false; errors: Record<string, string> }`.
- Produces (in `settings.ts`):
  - `defaultSettings: AppSettings` (values from Global Constraints).
  - `effortFor(job: ClaudeJob): 'low' | 'medium'`.
  - `readSettings(raw: unknown): AppSettings` — per-field fallback.
  - `settingsErrors(input: AppSettings): Record<string, string>` — empty when valid.
  - `createSettingsStore({ dataDir }): { get(): Promise<AppSettings>; save(input: AppSettings): Promise<SaveSettingsResult> }` — file `<dataDir>/settings.json`, written with `writeAtomic`.
- Produces (bridge): `getSettings: () => Promise<AppSettings>` (`'settings:get'`), `saveSettings: (input: AppSettings) => Promise<SaveSettingsResult>` (`'settings:save'`).
- Produces (`ipc-input.ts`): `appSettingsInput(value: unknown): AppSettings` — throws on a wrong shape (unknown job key, model not in `modelChoices`, non-integer percentage, non-boolean switch), like the other checks there.

- [ ] **Step 1: Write the failing tests** in `settings.test.ts`:
  - `get returns the defaults when settings.json is missing` — deep-equals `defaultSettings`.
  - `readSettings keeps good fields and falls back one by one` — `{ models: { scan: 'opus', capture: 'gpt' }, warnRunPercent: 150, stopEnabled: false, warnPlanPercent: 'x' }` → `models.scan === 'opus'`, `models.capture === 'sonnet'`, `models.explain === 'haiku'`, `warnRunPercent === 10`, `stopEnabled === false`, `warnPlanPercent === 80`.
  - `readSettings falls back to default stop and warn when the stop is not above the run warning` — `{ warnRunPercent: 50, stopRunPercent: 40 }` → `10` and `40`.
  - `readSettings survives broken JSON` — file text `'{'` → defaults.
  - `save refuses a stop at or below the run warning` — `errors.stopRunPercent === 'Stop must be above the run warning.'`, file unchanged.
  - `save refuses percentages outside 1 to 100` — `errors.warnPlanPercent === 'Use a whole number from 1 to 100.'`.
  - `save writes and get reads back` — round trip.
  - `effortFor gives low for explain and medium for the rest`.
- In `ipc-input.test.ts`: `appSettingsInput refuses an unknown model`, `refuses an unknown job`, `refuses 12.5`, `accepts the defaults`.

- [ ] **Step 2: Run and see them fail**

Run: `node --test src/main/settings.test.ts src/main/ipc-input.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement** types, `settings.ts`, `appSettingsInput`, the two channels, preload functions and the `ipcMain.handle` pair in `registerProjectHandlers` (`saveSettings` runs `appSettingsInput` first).

- [ ] **Step 4: Run and see them pass**

Run: `node --test src/main/settings.test.ts src/main/ipc-input.test.ts`
Expected: PASS.

- [ ] **Step 5: Full gate and commit**

```bash
git add src/shared/types.ts src/main/settings.ts src/main/settings.test.ts src/main/ipc-input.ts src/main/ipc-input.test.ts src/shared/bridge.ts src/preload/preload.ts src/main/main.ts
git commit -m "feat: global settings for Claude models and usage limits"
```

---

### Task 3: Model, effort and stream flags on every Claude job

**Files:**

- Modify: `src/main/claude.ts`, `src/main/scan.ts`, `src/main/capture-claude.ts`, `src/main/explain.ts`, `src/main/design-review-claude.ts`, `src/main/capture.ts`, `src/main/capture-flow.ts`, `src/main/design-review.ts`, `src/main/main.ts`
- Test: `src/main/claude.test.ts`, `src/main/scan.test.ts`, `src/main/capture-claude.test.ts`, `src/main/explain.test.ts`, `src/main/design-review-claude.test.ts`, `src/main/capture.test.ts`

**Interfaces:**

- Consumes: `AppSettings`, `effortFor`, `defaultSettings` (Task 2).
- Produces:
  - `readOnlyArgs({ prompt, schema, denyFolders, model, effort }: {...; model: ModelChoice; effort: 'low' | 'medium'})` — `--output-format stream-json --verbose --model <model> --effort <effort>` replace `--output-format json`.
  - `scanArgs(list, stacks, denyFolders, model: ModelChoice)`, `captureArgs({ prompt, mcpConfig, dataDir, model })`, `explainArgs(prompt, denyFolders, model)`, `reviewArgs({ ..., model })` — effort from `effortFor` of their job (`captureArgs` takes `effort` too, so the retry can pass `'medium'` on Opus).
  - Managers (`createScanManager`, `createCaptureManager`, `createDesignReviewManager`) get an optional dep `settings?: () => Promise<AppSettings>`, default `async () => defaultSettings`; each run reads it once at start. `FlowDeps` gets `model: ModelChoice`; `explainChanges` gets `model: ModelChoice`. `main.ts` passes `settings: () => settingsStore.get()`.

- [ ] **Step 1: Write the failing tests:**
  - `claude.test.ts`: `readOnlyArgs streams and names the model and effort` — args contain the sequence `'--output-format', 'stream-json'`, `'--verbose'`, `'--model', 'haiku'`, `'--effort', 'low'`, and no `'json'` right after `--output-format`; the deny and `--setting-sources user` assertions already there still pass.
  - `design-review-claude.test.ts`: `reviewArgs streams and names the model and effort` — same for `'sonnet'`, `'medium'`.
  - `scan.test.ts`: `a scan runs on the scan model from settings` — manager built with `settings: async () => ({ ...defaultSettings, models: { ...defaultSettings.models, scan: 'opus' } })`; the fake `runClaude`'s args contain `'--model', 'opus'`.
  - `capture.test.ts`: `a capture runs on the capture model and explains on the explain model` — with `capture: 'haiku'`, `explain: 'sonnet'`; the capture call has `'--model', 'haiku'`, the explain call `'--model', 'sonnet'`.
  - The design review manager test: `a comparison runs on the review model from settings`.

- [ ] **Step 2: Run and see them fail**

Run: `node --test src/main/claude.test.ts src/main/design-review-claude.test.ts src/main/scan.test.ts src/main/capture.test.ts src/main/design-review.test.ts`
Expected: FAIL on the new assertions.

- [ ] **Step 3: Implement** the argument changes and thread `model` from settings through each manager. Update existing argument assertions that expect `'json'`.

- [ ] **Step 4: Run and see them pass**, then the full gate.

- [ ] **Step 5: Commit**

```bash
git add src/main
git commit -m "feat: run each Claude job on its chosen model and effort"
```

---

### Task 4: Stream facts and the run tracker

**Files:**

- Create: `src/main/usage-stream.ts`, `src/main/usage.ts`
- Modify: `src/shared/types.ts`
- Test: `src/main/usage-stream.test.ts`, `src/main/usage.test.ts`

**Interfaces:**

- Produces (in `types.ts`):
  - `interface PlanWindow { utilization: number; resetsAt: string /* ISO */ }`
  - `interface PlanUsage { fiveHour: PlanWindow | null; sevenDay: PlanWindow | null; status: string | null; at: string }`
  - `interface ModelTokens { input: number; output: number; cacheCreate: number; cacheRead: number; costUsd: number }`
  - `runJobs = ['scan', 'capture', 'review'] as const`; `RunJob` (explain runs inside a capture run).
  - `runOutcomes = ['done', 'failed', 'cancelled', 'stopped', 'limit'] as const`; `RunOutcome`.
  - `interface UsageLive { runId: string; job: RunJob; projectId: string; tokens: number; share: number | null; plan: PlanUsage | null; done: boolean }` — `share` in percentage points of the 5-hour window.
  - `interface UsageWarning { id: string; kind: 'run' | 'plan' | 'claude' | 'stopped' | 'limit'; job: RunJob | null; projectId: string | null; text: string }`
  - `interface RunUsage { models: Record<string, ModelTokens>; turns: number; tokens: number; costUsd: number; share: number | null; stopped: 'share' | 'limit' | null }`
- Produces (`usage-stream.ts`): `streamFact(line: string, now: string): StreamFact | null` where `StreamFact = { kind: 'plan'; plan: PlanUsage } | { kind: 'tokens'; tokens: Omit<ModelTokens, 'costUsd'> } | { kind: 'result'; models: Record<string, ModelTokens>; turns: number }`. Reads `rate_limit_event.rate_limit_info.unifiedWindows.five_hour|seven_day` (`utilization` kept only when a finite number in 0..1, `resetsAt` Unix seconds → ISO), `status`; `assistant.message.usage` (`input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`); `result.modelUsage[*]` (`inputTokens`, `outputTokens`, `cacheCreationInputTokens`, `cacheReadInputTokens`, `costUSD`) and `num_turns`. Anything else or unreadable → `null`.
- Produces (`usage.ts`):
  - `createRunTracker({ runId, job, projectId, settings, onLive, onWarning, onStop, onPlan, now }): RunTracker` with `settings: AppSettings`, `onLive(live: UsageLive)`, `onWarning(warning: UsageWarning)`, `onStop(reason: 'share' | 'limit')`, `onPlan(plan: PlanUsage)`.
  - `RunTracker { line(text: string): void; wrap(run: RunClaude): RunClaude; usage(): RunUsage; stopped(): 'share' | 'limit' | null; plan(): { start: PlanUsage | null; end: PlanUsage | null } }`. `wrap` chains `onLine` so every process of the run feeds the same tracker.
  - `stopMessage = 'Your Claude use rose by {n}% of the 5-hour limit during this run, so it was stopped.'` filled via `stopText(percent: number)`; `limitText(resetsAt: string | null): string` → `'Your Claude limit is reached. It resets at {HH:MM}.'` (local time; `'Your Claude limit is reached.'` without a time).

Share rule (the algorithm the tests pin):

```text
start = first five_hour value seen; base = 0
on each later five_hour value v:
  if v.resetsAt != current.resetsAt: base += max(0, current.utilization - start.utilization); start = v
  current = v
share% = round1((base + max(0, current.utilization - start.utilization)) * 100); null while no five_hour value seen
```

Token totals: during the run, the sum of `assistant` usages (`tokens` = input + output + cacheCreate); when a `result` fact arrives, its `modelUsage` replaces that process's running sum in `usage().models` (results are exact; summed per model across processes).

- [ ] **Step 1: Write the failing tests.** Fixtures are hand-written lines in `src/main/testing/streams.ts` (new) built by helpers `planLine({ five: number, seven?: number, resetsAt?: number, status?: string })`, `assistantLine({ input, output, cacheCreate?, cacheRead? })`, `resultLine({ model: string, input, output, costUsd, turns, structured?: object })`, with the field names exactly as in the spec's "What Claude reports".
  - `usage-stream.test.ts`: `reads a plan event`, `reads an assistant usage`, `reads a result with modelUsage and turns`, `ignores system and hook lines`, `drops a utilization that is negative, above 1 or not a number` (window becomes `null`), `returns null for broken JSON`.
  - `usage.test.ts`:
    - `share is the rise of the 5-hour window since the first value` — 0.10 then 0.16 → `share === 6`.
    - `share is null and no warning fires without plan values`.
    - `a window reset keeps the share so far` — 0.30 (reset A), 0.35 (A), 0.02 (reset B), 0.04 (B) → `7`.
    - `a falling value counts as 0` — 0.30 then 0.25 → `0`.
    - `warns once when the run passes the run warning` — 0.00, 0.10, 0.12 → one `onWarning` of kind `'run'`.
    - `stops once at the stop percent` — 0.00, 0.40, 0.45 → `onStop('share')` once, `stopped() === 'share'`.
    - `does not stop when the stop is off` — `stopEnabled: false`.
    - `a rejected status stops with limit` — status `'rejected'` → `onStop('limit')`, warning kind `'limit'` with `limitText(resetsAt)`.
    - `a warning status from Claude is passed on to onPlan` (the hub decides once-per-reset; Task 5).
    - `tokens add up across two processes and results replace running sums` — two `wrap`ped fake runs, each feeding assistant lines then a result; `usage().models.sonnet.input` equals the two results' sum; a third process with only assistant lines keeps its running sum.
    - `onLive fires at most once a second` — fake `now`, ten lines in the same second → one call; a line one second later → a second call. (The final `done: true` event belongs to `finish`, Task 5.)

- [ ] **Step 2: Run and see them fail**

Run: `node --test src/main/usage-stream.test.ts src/main/usage.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement** `usage-stream.ts`, `testing/streams.ts`, `createRunTracker` per the interfaces and the share rule.

- [ ] **Step 4: Run and see them pass**, then the full gate.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/main/usage-stream.ts src/main/usage-stream.test.ts src/main/usage.ts src/main/usage.test.ts src/main/testing/streams.ts
git commit -m "feat: measure a run's tokens and plan share from Claude's stream"
```

---

### Task 5: Usage hub, log and report

**Files:**

- Create: `src/main/usage-store.ts`
- Modify: `src/main/usage.ts`, `src/shared/types.ts`, `src/shared/bridge.ts`, `src/preload/preload.ts`, `src/main/main.ts`, `src/main/ipc-input.ts`
- Test: `src/main/usage-store.test.ts`, `src/main/usage.test.ts`, `src/main/ipc-input.test.ts`

**Interfaces:**

- Consumes: `createRunTracker`, `RunUsage`, `PlanUsage` (Task 4); `createSettingsStore` (Task 2).
- Produces (types): `interface UsageLine { at: string; job: RunJob; projectId: string; models: Record<string, ModelTokens>; turns: number; durationMs: number; planStart: PlanUsage | null; planEnd: PlanUsage | null; outcome: RunOutcome }`; `interface UsageTotals { runs: number; tokens: number; costUsd: number }`; `interface UsageReport { days: 7 | 30; plan: PlanUsage | null; byJob: Record<RunJob, UsageTotals>; byProject: { projectId: string; totals: UsageTotals }[]; byModel: Record<string, UsageTotals>; runs: (UsageLine & { share: number | null })[] }` — runs newest first, at most 200.
- Produces (`usage-store.ts`): `createUsageStore({ dataDir, now }): { append(line: UsageLine): Promise<void>; report(days: 7 | 30): Promise<UsageReport>; latestPlan(): Promise<PlanUsage | null> }` — `<dataDir>/usage.jsonl`, mode `0o600`; `append` rewrites without lines older than 90 days; unreadable lines skipped.
- Produces (`usage.ts`): `createUsageHub({ settings: () => Promise<AppSettings>; store: UsageStore; emitLive: (live: UsageLive) => void; emitWarning: (warning: UsageWarning) => void; notify: (text: string) => void; now: () => string }): UsageHub` with
  - `UsageHub.start({ job, projectId, cancel }: { job: RunJob; projectId: string; cancel: () => void }): Promise<HubRun>`; `HubRun extends RunTracker` plus `finish(outcome: 'done' | 'failed' | 'cancelled'): Promise<RunUsage>` — maps to `stopped`/`limit` when the tracker stopped, appends the log line, emits a last `UsageLive` with `done: true`.
  - `UsageHub.latestPlan(): PlanUsage | null` (memory first, else the store's).
  - Plan warnings: kind `'plan'` when 5-hour or 7-day utilization ≥ `warnPlanPercent`, kind `'claude'` when a status other than `'allowed'`/`'rejected'` arrives; each at most once per window per `resetsAt`, across all runs, kept in memory.
  - Every warning also goes to `notify(text)`; `main.ts` shows an Electron `Notification` only when no window is focused.
  - `onStop` calls the run's `cancel` and emits a `'stopped'` or `'limit'` warning.
- Produces (bridge): `getUsage: (days: 7 | 30) => Promise<UsageReport>` (`'usage:get'`), `onUsageState` (`'usage:state'`, `UsageLive`), `onUsageWarning` (`'usage:warning'`, `UsageWarning`). `ipc-input.ts`: `usageDays(value: unknown): 7 | 30`.
- Warning texts (exact):
  - run: `'{Job} for {project} has used {n}% of your 5-hour limit.'` (`Job` is `Scan`, `Screenshots` or `Comparison`)
  - plan: `'Your Claude {window} limit is {n}% used.'` with `window` `5-hour` or `weekly`
  - claude: `'Claude says your plan is close to its limit.'`

- [ ] **Step 1: Write the failing tests:**
  - `usage-store.test.ts`: `append then report totals by job, project and model`; `report counts only the last 7 days`; `append drops lines older than 90 days`; `report skips a broken line`; `the log holds no prompt text` — after a run whose prompt is `'SECRET-PROMPT'`, the file has no `SECRET-PROMPT`; `report gives runs newest first, at most 200`.
  - `usage.test.ts` (hub): `finish writes one log line for a run with three processes`; `a plan warning shows once across two runs` (Review Focus 3); `a plan warning shows again after the window resets`; `a stop cancels the run and finishes as stopped`; `a rejected status finishes as limit`; `notify gets every warning text`.
  - `ipc-input.test.ts`: `usageDays accepts 7 and 30 only`.

- [ ] **Step 2: Run and see them fail**

Run: `node --test src/main/usage-store.test.ts src/main/usage.test.ts src/main/ipc-input.test.ts`

- [ ] **Step 3: Implement** the store, the hub, the bridge functions and events, and `main.ts` wiring (`emitLive`/`emitWarning` via `sendToWindows`, `notify` via `new Notification({ title: 'Flow Photographer', body: text }).show()` when `!BrowserWindow.getFocusedWindow()`).

- [ ] **Step 4: Run and see them pass**, then the full gate.

- [ ] **Step 5: Commit**

```bash
git add src/main/usage-store.ts src/main/usage-store.test.ts src/main/usage.ts src/main/usage.test.ts src/shared/types.ts src/shared/bridge.ts src/preload/preload.ts src/main/main.ts src/main/ipc-input.ts src/main/ipc-input.test.ts
git commit -m "feat: keep a usage log and warn when Claude use runs high"
```

---

### Task 6: One tracker per run in scan, capture and comparison

**Files:**

- Modify: `src/main/scan.ts`, `src/main/capture.ts`, `src/main/design-review.ts`, `src/main/main.ts`, `src/shared/types.ts`
- Test: `src/main/scan.test.ts`, `src/main/capture.test.ts`, `src/main/design-review.test.ts`, `src/main/share-bundle.test.ts`

**Interfaces:**

- Consumes: `UsageHub`, `HubRun`, `stopText`, `limitText` (Tasks 4–5).
- Produces:
  - Each manager gets an optional dep `usage?: UsageHub`, default a no-op hub exported from `usage.ts` as `noUsage`.
  - Each run: `const run = await usage.start({ job, projectId, cancel: () => controller.abort() })`; every `runClaude` call in that run goes through `run.wrap(runClaude)` (capture passes the wrapped runner into `take` and `explainChanges`); the run ends with `run.finish(...)` in a `finally`.
  - When `run.stopped()` is set, the manager's final event says `stopText(share)` or `limitText(resetsAt)` instead of the usual cancel/failure text (scan and comparison: state `'failed'` with that message; capture: the summary's `cancelled: true` plus `usage.stopped`).
  - `RunSummary.usage?: RunUsage` (optional, set by capture from `finish`).
- Tests use a fake `runClaude` that calls `options.onLine` with `testing/streams.ts` lines before answering.

- [ ] **Step 1: Write the failing tests:**
  - `scan.test.ts`: `a scan that passes the stop percent is stopped with the stop message` — plan lines 0.00 then 0.41 → event `{ state: 'failed', message: stopText(41) }`, one log line with outcome `'stopped'`.
  - `capture.test.ts`: `a capture run counts its flows and explain in one usage line` — two flows plus explain, one hub log line, `models` has both models; `the run summary carries the run's usage`; `a stopped capture skips the explain and records stopped`.
  - `design-review.test.ts`: `a comparison over the limit fails with the reset time`.
  - `share-bundle.test.ts`: `a share holds no model or usage field` — after a capture with usage, the bundle JSON contains none of `"usage"`, `"costUsd"`, `"model"`.

- [ ] **Step 2: Run and see them fail.**

- [ ] **Step 3: Implement** the wiring; `main.ts` builds one hub and passes it with `settings` to all three managers.

- [ ] **Step 4: Run and see them pass**, then the full gate.

- [ ] **Step 5: Commit**

```bash
git add src/main src/shared/types.ts
git commit -m "feat: track usage per scan, capture and comparison run"
```

---

### Task 7: Retry unreached screens on Opus

**Files:**

- Modify: `src/main/capture-flow.ts`, `src/main/capture.ts`, `src/shared/types.ts`
- Test: `src/main/capture-flow.test.ts`

**Interfaces:**

- Consumes: `captureArgs({ ..., model, effort })` (Task 3); `FlowDeps.model` (Task 3); `HubRun.stopped()` (Task 6).
- Produces:
  - `FlowDeps` gets `retryOnOpus: boolean` and `stopped: () => boolean` (capture passes `settings.opusRetry` and `() => run.stopped() !== null`).
  - `claudeRun(variant, left, options?: { model: ModelChoice; budgetMs: number })` — the retry gets its own clock of `budgetMs = deps.flowTimeoutMs`, not what is left.
  - `ScreenAttempt.model?: ModelChoice` — set on every attempt Claude made (taken or not).
- Rule: after step 2 (the default variant by Claude), screens not taken whose reason did not come from a save failure, and whose last `tried` step has `refused === null`, go to one more `claudeRun` on `'opus'` with effort `'medium'` — only when `retryOnOpus`, `deps.model !== 'opus'`, and not `outcome.expired`, `signal.aborted` or `deps.stopped()`. Their attempt is recorded once, from the retry's result. Once per flow, default variant only; screens it takes join `taken`, so step 3 replays their new recipe in the other variants.

- [ ] **Step 1: Write the failing tests** (with `fakeClaude` scripts that read `'--model'` from the args):
  - `a screen Sonnet couldn't reach is retried on Opus and taken` — first call answers `couldnt`, second call has `'--model', 'opus'` and captures; attempt `{ outcome: 'taken', model: 'opus' }`.
  - `a screen refused by a guard is not retried` — last tried step refused (open on another host) → one Claude call.
  - `no retry after the login expired, a cancel, or a stop` — three tests, one Claude call each.
  - `no retry when the capture model is Opus or the switch is off` — two tests.
  - `the retry has its own time budget` — `flowTimeoutMs: 200`, first script waits past it; the retry still runs.
  - `a screen the retry takes gets its other variants by replay`.

- [ ] **Step 2: Run and see them fail**

Run: `node --test src/main/capture-flow.test.ts`

- [ ] **Step 3: Implement** by splitting step 2's per-screen loop into `settle(run, items)` used for the first run and the retry.

- [ ] **Step 4: Run and see them pass**, then the full gate.

- [ ] **Step 5: Commit**

```bash
git add src/main/capture-flow.ts src/main/capture-flow.test.ts src/main/capture.ts src/shared/types.ts
git commit -m "feat: retry screens the capture model couldn't reach on Opus"
```

---

### Task 8: Settings page and the new sidebar items

**Files:**

- Create: `src/renderer/features/settings/SettingsPage.tsx`, `src/renderer/features/settings/SettingsPage.test.tsx`
- Modify: `src/renderer/app/navigation.ts`, `src/renderer/app/App.tsx`, `src/renderer/app/Sidebar.tsx`, `src/renderer/app/SidebarFooter.tsx`, `src/renderer/lib/queries.ts`, `src/shared/snapshot.ts`, `src/main/main.ts` (snapshot view check, if it lists views)
- Test: `src/renderer/app/Sidebar.test.tsx`

**Interfaces:**

- Consumes: `getSettings`, `saveSettings`, `AppSettings`, `modelChoices`, `claudeJobs` (Task 2).
- Produces: `View` gets `{ kind: 'settings' } | { kind: 'usage' }`; `snapshotViews` gets `'settings'`, `'usage'`; `keys.settings`, `useSettings()`.
- Copy (exact): section title `Claude`; job labels `Scan`, `Screenshots`, `Explain changes`, `Compare with design`; option text `Haiku`, `Sonnet`, `Opus`, with ` (default)` after the default; switch `Try screens it couldn't reach again with Opus`; fields `Warn when one run uses` / `% of the 5-hour limit`, `Warn when the plan passes` / `%`, `Stop a run that uses` / `% of the 5-hour limit`; button `Reset to defaults`; save button `Save`.

- [ ] **Step 1: Write the failing tests:**
  - `SettingsPage.test.tsx`: `shows the saved models with the default marked`; `saves a changed model`; `shows the error the save returns under its field`; `Reset to defaults fills the defaults without saving`.
  - `Sidebar.test.tsx`: `Usage and Settings open their pages` — both buttons present above Setup, `aria-current` on the open one.

- [ ] **Step 2: Run and see them fail**

Run: `pnpm vitest run src/renderer/features/settings src/renderer/app`

- [ ] **Step 3: Implement** with the existing `Segmented`/`Field`/`Checkbox`/`TextInput`/`Button` components; nav items reuse `NavButton` in `SidebarFooter`.

- [ ] **Step 4: Run and see them pass**, then the full gate, then `FLOW_USER_DATA=$(mktemp -d) FLOW_SNAPSHOT=/tmp/settings.png FLOW_VIEW=settings pnpm start` in dark and light, and look at the images.

- [ ] **Step 5: Commit**

```bash
git add src/renderer src/shared/snapshot.ts src/main/main.ts
git commit -m "feat: settings page for Claude models and limits"
```

---

### Task 9: Usage page

**Files:**

- Create: `src/renderer/features/usage/UsagePage.tsx`, `src/renderer/features/usage/UsagePage.test.tsx`, `src/renderer/features/usage/usageText.ts`, `src/renderer/features/usage/usageText.test.ts`
- Modify: `src/renderer/app/App.tsx`, `src/renderer/lib/queries.ts`

**Interfaces:**

- Consumes: `getUsage`, `UsageReport` (Task 5); `View` `usage` (Task 8).
- Produces: `usageText.ts`: `tokensText(n: number): string` (`'950'`, `'12.4k'`, `'1.2M'`), `priceText(usd: number): string` (`'≈ $0.84 at API prices'`, `'≈ $0.00 at API prices'` below a cent), `percentText(share: number | null): string` (`'6%'`, `'—'`).
- Copy (exact): title `Usage`; plan bars `5-hour limit`, `Weekly limit`, with `as of {time}` and `resets {time}`; without plan values: `No run has reported your plan usage yet.`; switch `Last 7 days` / `Last 30 days`; sections `By job`, `By project`, `By model`, `Runs`; a deleted project shows as `Deleted project`.

- [ ] **Step 1: Write the failing tests:** `usageText.test.ts` for the three helpers' examples above; `UsagePage.test.tsx`: `shows the plan bars with their times`, `shows the note when there is no plan`, `switches to 30 days`, `lists runs with job, model, tokens, share and outcome`.

- [ ] **Step 2: Run and see them fail.** `pnpm vitest run src/renderer/features/usage`

- [ ] **Step 3: Implement.** Bars are plain divs with width from the number (style, not `src`/`href`).

- [ ] **Step 4: Run and see them pass**, the full gate, and a `FLOW_VIEW=usage` snapshot in both themes.

- [ ] **Step 5: Commit**

```bash
git add src/renderer
git commit -m "feat: usage page with plan bars and run history"
```

---

### Task 10: Live meter, warnings, run summary line and README

**Files:**

- Create: `src/renderer/features/usage/UsageMeter.tsx`, `src/renderer/features/usage/UsageWarnings.tsx`, tests beside them
- Modify: `src/renderer/lib/events.ts`, `src/renderer/lib/queries.ts`, `src/renderer/features/capture/CaptureStatus.tsx`, `src/renderer/features/capture/summaryText.ts`, the scan status and the design review running view, `src/renderer/app/App.tsx`, `README.md`
- Test: `src/renderer/features/capture/summaryText.test.ts`, `src/renderer/lib/events.test.tsx`

**Interfaces:**

- Consumes: `onUsageState`, `onUsageWarning`, `UsageLive`, `UsageWarning`, `RunSummary.usage` (Tasks 5–6); helpers from `usageText.ts` (Task 9).
- Produces: `keys.usageLive(job, projectId)`; `<UsageMeter job projectId />` renders `'{tokens} tokens · {n}% of 5-hour limit'` (or `'{tokens} tokens'` without a share) while a live event with `done: false` exists; `<UsageWarnings />` at the top of `main` lists warnings, each with `Cancel` for kinds `'run'` (calls `cancelScan`, `cancelCapture` or `cancelDesignReview` by `job`) and `Dismiss` for all.
- Run summary line (exact): `'{Models} · {turns} turns · {tokens} tokens · {price}'`, models capitalised and joined with `' + '`, e.g. `'Sonnet + Opus · 38 turns · 1.2M tokens · ≈ $0.84 at API prices'`; when stopped by share: append `' · stopped at {n}% of the 5-hour limit'`.

- [ ] **Step 1: Write the failing tests:** `summaryText.test.ts`: `adds the usage line`, `adds the stopped note`, `no usage line for older runs without usage`; `UsageMeter.test.tsx`: `shows tokens and share while running`, `hides when done`; `UsageWarnings.test.tsx`: `Cancel on a run warning cancels the capture`, `Dismiss removes it`; `events.test.tsx`: `usage events land in the query cache`.

- [ ] **Step 2: Run and see them fail.**

- [ ] **Step 3: Implement**, and add a README section "Claude models and usage": defaults per job, Opus retry, the three limits, what the usage log keeps and that it stays on this Mac, that plan numbers come from an undocumented part of Claude's output and may disappear, and that dollar figures are API prices for comparison.

- [ ] **Step 4: Run and see them pass**, the full gate, and a snapshot of a project page.

- [ ] **Step 5: Commit**

```bash
git add src/renderer README.md
git commit -m "feat: live usage meter, warnings and run usage line"
```

---

## After the last task

- Record one real scan, capture and comparison on a test project and check: the meter moves, the usage line is written, the summary line reads right. Keep those streams out of the repo.
- Run `pr-review-code-simplicity` and `ui-validation` before any PR.
