# Claude models and usage

## Why

Every action in the app leans on Claude: the scan, reaching screens, explaining changes, comparing with design. No run sets a model today, so each one uses the designer's own default, usually Opus. A designer can spend a large part of their plan on a handful of screenshots.

The developer asked for three things:

- **Cheaper models where they do the job.** Sonnet for most work, Haiku for small jobs, Opus only when a cheaper model fails. These are the defaults; the designer can pick the model per job in the app's global settings, and the choice applies to every project.
- **Visibility.** Measure token use, show it live while something runs, and keep a usage page with statistics.
- **Protection.** Warn when something starts eating tokens, let the designer cancel it, and stop a run on its own when it has used 40% of the 5-hour plan window.

"High" is measured against the designer's own plan, not a fixed token count, so it adapts to Pro, Max and Team plans alike.

This is the first of four features agreed on 2026-12-03, in this order: Claude usage (this), notes for Claude, Figma upload, then design comparison and flowcharts in Figma.

## Goals

- **A model per job**, with these defaults:

  | Job                                             | Default model | Effort |
  | ----------------------------------------------- | ------------- | ------ |
  | Scan (`scan.ts`, `flows.ts`)                    | Sonnet        | medium |
  | Capture: reaching screens (`capture-claude.ts`) | Sonnet        | medium |
  | Explain changes (`explain.ts`)                  | Haiku         | low    |
  | Design comparison (`design-review-claude.ts`)   | Sonnet        | medium |

- **Retry hard screens on Opus:** a screen the capture model couldn't reach is tried once more, on Opus. On by default.
- **Global settings page** (new): the model per job (Haiku, Sonnet, Opus), the Opus retry switch, and the three usage limits below. Per Mac, applied to every project.
- **Live meter:** every running Claude job shows its tokens so far and how much of the 5-hour window it has used since it started, with Cancel.
- **Warnings:** an in-app message with a Cancel button, plus a macOS notification when the window is not focused, when:
  - one run has used **10%** or more of the 5-hour window;
  - the 5-hour or the 7-day window passes **80%**;
  - Claude itself reports the plan is close to its limit.
- **Automatic stop:** a run that has used **40%** of the 5-hour window is stopped, as if the designer pressed Cancel, with a message saying why. On by default.
- **Plan limit reached:** the run stops and says when the limit resets. No retry.
- **Usage page** (new): last 7 or 30 days, by job, by project and by model; the latest 5-hour and 7-day plan bars with "as of" time and reset time; the API-price equivalent; a log of runs.
- **Run summary:** each capture run's summary gets one line, e.g. "Sonnet · 38 turns · 1.2M tokens · ≈ $0.84 at API prices".

## Non-goals

- Picking the model per screen from how hard the scan says it is to reach. Later, once usage data exists.
- A per-project model choice. Settings are global.
- A dollar budget per run (`--max-budget-usd`): the plan share is the measure that matters on a subscription. Captures keep their per-screen step budget.
- Polling plan usage while nothing runs: that would spend tokens to measure tokens.
- Changing the effort level from the UI. Effort is fixed per job.

## Anti-goals

- **Storing what Claude was told or said.** The usage log holds numbers, model names, job kind, project id and times only. No prompts, answers, paths from the designer's repo, or anything from session files.
- **Sharing usage or model settings.** They never go into a project export.
- **Retrying past a guard.** The Opus retry never retries a screen that a guard refused (login page, other host, pop-up), a run stopped by an expired login, a cancel, the automatic stop or a plan limit.
- **Breaking when the CLI changes.** If the plan numbers disappear from Claude's output, the app shows tokens only and the percentage limits stay silent; nothing fails.

## Approaches

|                                                             | How                                                                                                                                        | Trade-off                                                                                                                     |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| A. One model for the whole app                              | A single setting, Sonnet by default.                                                                                                       | Simplest. Small jobs pay Sonnet prices where Haiku would do; hard captures can't get Opus.                                    |
| **B. A model per job, usage measured, Opus retry (chosen)** | Defaults per job, editable in global settings; token and plan usage read from Claude's streamed output; unreached screens retried on Opus. | Cheap jobs stay cheap, and the numbers show whether Sonnet holds up. More moving parts: a streaming runner and a usage store. |
| C. Model per screen from its predicted difficulty           | The scan rates each screen; easy ones go to Haiku or Sonnet, hard ones to Opus.                                                            | Needs a difficulty rating the scan doesn't make yet. Better built on B's data later.                                          |

The developer picked B, with the designer able to override every default.

## Design

### What Claude reports

Checked with `claude` 2.1.333. With `--output-format stream-json --verbose`, `claude -p` writes one JSON object per line:

- `{"type":"rate_limit_event","rate_limit_info":{...}}` with `status` (`allowed`, or a warning or rejected status), `resetsAt`, `rateLimitType`, and `unifiedWindows.five_hour` / `unifiedWindows.seven_day`, each with `utilization` (0 to 1), `resetsAt` (Unix seconds) and `status`. This field is not documented, so the app treats every part of it as optional.
- `{"type":"assistant","message":{"usage":{...}}}` after each Claude reply, with `input_tokens`, `output_tokens`, `cache_creation_input_tokens` and `cache_read_input_tokens`.
- A final `{"type":"result",...}` with the same fields the app reads today from `--output-format json` (`structured_output`, `is_error`), plus `total_cost_usd`, `num_turns`, `usage` and `modelUsage` (per model: tokens and `costUSD`).

`total_cost_usd` is the price at API list rates. On a subscription it is shown only as a comparison, always labelled "at API prices".

In the recorded probe, the `rate_limit_event` line came before the first `assistant` line, which suggests one per API request. The design assumes that and still copes when events are sparse (below). Record a few real streams from a scan, a capture and a comparison as test fixtures before building the tracker.

### What a "run" is

A **run** is one action the designer started, not one `claude -p` process: a scan, a capture (every flow, every variant, the Opus retries and the explain step together), or one design comparison. A capture starts many processes; they all feed one tracker, which owns the run's start point, its limits, its live meter and its cancel. The 10% warning fires once per run, and the 40% stop cancels the whole run.

The usage log gets one line per run. Its `models` field sums all the run's processes by model, so a capture with an Opus retry and a Haiku explain shows three models in one line.

### Plan share when events are sparse (builder's call, from the review)

- The start point is the first plan value seen in the run. If the first event arrives after some tokens were spent, the share is a little low; accepted.
- A negative share is clamped to 0.
- If `resetsAt` of the 5-hour window changes mid-run, the window has reset: the share so far is kept and counting continues from the new window's first value.
- The share is the rise of the account's whole 5-hour usage during the run, so other Claude use on the same account at the same time counts too. The stop message says so: "Your Claude use rose by 40% of the 5-hour limit during this run, so it was stopped." This matches the developer's intent of protecting the plan, whatever spends it.

### Running Claude

- **Streaming runner.** `run()` buffers the whole output (`execFile`). A new `runStreaming()` in `src/main/run.ts` spawns without a shell, with arguments as an array, and calls back once per stdout line; it keeps the same `RunResult` contract (`ok`, `stdout`, `stderr`, `code`), the same timeout and signal handling, and the same closed stdin. `runClaude` in `claude.ts` moves to it.
- **Arguments.** `readOnlyArgs` and the design review's argument builder switch from `--output-format json` to `stream-json` with `--verbose`, and add `--model <alias>` and `--effort <level>`. Aliases are `haiku`, `sonnet` and `opus`, which always point at the newest model of each.
- **Reading the answer.** Every parser that reads `structured_output` today (`scan`/`flows.ts`, `capture-claude.ts`, `explain.ts`, `design-review-claude.ts`) reads it from the last `result` line instead. One shared helper finds that line, so the parsers keep their own checks.
- **Usage tracker.** One small module in main (`src/main/usage.ts`) takes each parsed line of a run:
  - sums tokens from `assistant` lines (input + output + cache creation; cache reads counted separately, since they cost far less);
  - records the plan windows from `rate_limit_event` lines: the first value seen in the run is its start point, the latest is its current point;
  - computes the run's share of the 5-hour window as `current − start`;
  - emits a live event to the window at most once a second;
  - checks the limits (below) and calls the run's cancel when the automatic stop is reached.
- **Plan usage across runs.** The latest plan values seen by any run are kept, with the time they were seen, for the usage page and the 80% warning.

### Limits

| Limit                            | Default | Setting               | What happens                                                                                    |
| -------------------------------- | ------- | --------------------- | ----------------------------------------------------------------------------------------------- |
| One run's share of 5-hour window | 10%     | Warn at               | Warning with Cancel. Once per run.                                                              |
| 5-hour or 7-day window           | 80%     | Warn when plan passes | Warning. Once per window per reset period.                                                      |
| Claude's own warning status      | —       | —                     | Warning. Once per reset period.                                                                 |
| One run's share of 5-hour window | 40%     | Stop at (on/off)      | The run is cancelled; its summary and the message say "Stopped: used 40% of your 5-hour limit." |
| Rejected / limit reached         | —       | —                     | The run fails with "Your Claude limit is reached. It resets at <time>." No Opus retry.          |

Settings accept whole percentages 1 to 100; the stop must be above the run warning. Main checks every value the window sends.

The share is only known when Claude reports plan numbers. A run whose start point is missing has no share, so its percentage limits stay silent, and its meter shows tokens only.

### Opus retry (capture)

- After a flow's capture run on the chosen model (when that model is not Opus), screens with outcome `couldnt` or `recipe-broke` get one more `claude -p` on Opus, for those screens only, with the same tools, guards, step budget and recipe saving.
- Not retried:
  - a screen whose last tried step was refused by a guard (its `TriedStep.refused` is set);
  - every screen in a run that stopped for an expired login, a cancel, the automatic stop or a plan limit.
- The retry counts in the same run's usage, so it shares the run's limits.
- The screen's attempt and the run summary record which model reached it.
- **Once per flow, default variant only** (builder's call): the other variants replay the recipe the retry saved, as they do today, and go to Claude on the variant's own model only when that replay fails.
- **Its own time budget** (builder's call): the retry gets a fresh flow timeout sized for its screens, not what is left of the first run's.
- The new attempt and summary fields are optional, so older stored data reads without a version bump. They are capture data, which the project export does not carry; a test checks the bundle still holds no model or usage field.

### Settings and usage storage

- `<userData>/settings.json` (new, per Mac): `{ version: 1, models: { scan, capture, explain, review }, opusRetry, warnRunPercent, warnPlanPercent, stopRunPercent, stopEnabled }`. Missing or invalid values fall back to the defaults, field by field. Written with `writeAtomic`.
- `<userData>/usage.jsonl` (new): one line per finished Claude run: `{ at, job, projectId, models: { <model>: { input, output, cacheCreate, cacheRead, costUsd } }, turns, durationMs, planStart, planEnd, outcome }`, where `outcome` is `done`, `failed`, `cancelled`, `stopped` or `limit`. Lines older than 90 days are dropped when the file is next written. Never shared, never exported.
- The latest plan values live in memory and in the last usage line; the usage page reads both.
- Which plan warnings were shown is kept in memory only (builder's call). After a restart, an 80% warning may show once more for the same window; accepted, rather than another file.

### Window

- **Sidebar:** two new items at the bottom, **Usage** and **Settings**, as new `View` kinds in `navigation.ts`.
- **Settings page:** a "Claude" section: one model select per job (Haiku / Sonnet / Opus, each showing "default" next to its default), the Opus retry switch, the three percentages and the stop switch, and "Reset to defaults".
- **Usage page:**
  - Two plan bars, 5-hour and 7-day, with "as of <time>" and "resets <time>"; empty with a short note when no run has reported them yet.
  - A 7 / 30 day switch; totals by job, by project and by model (tokens and API-price equivalent).
  - A list of runs: time, job, project, model(s), tokens, share of 5-hour window, outcome.
- **Live meter:** wherever a scan, capture or comparison shows that it is running, a small line: "1.2M tokens · 6% of 5-hour limit", with the existing Cancel. Scan already has Cancel; capture and comparison too. Explain runs inside a capture and uses its Cancel.
- **Warnings:** a message in the window naming the job and project, with Cancel (for the run warnings) or Dismiss. When the window isn't focused, also an Electron `Notification`. Text only; no data from the run besides numbers.

### Bridge and checks

- New preload functions: `getSettings`, `saveSettings`, `getUsage(days)`, and events for the live meter and warnings. Main validates `saveSettings` input (known jobs, known model aliases, whole percentages in range).
- Snapshot views: `FLOW_VIEW=settings|usage` for checking the new pages without a screen recorder.

## Tests (what proves it)

- `runStreaming`: lines arrive in order, including a last line without a newline; timeout, signal and a missing command behave like `run()`.
- Parsers: each reads `structured_output` from the last `result` line of a recorded stream; a stream with no `result` line fails as an unreadable answer does today.
- Arguments: every job passes `--model`, `--effort` and `stream-json --verbose`; the model comes from settings; the read-only and deny rules are unchanged.
- Usage tracker, with recorded streams: token sums; run share from first and latest plan values; warning at 10% once; stop at 40% calls cancel once; no share and no warnings when plan numbers are missing; a rejected status ends the run with the reset time.
- Opus retry: only `couldnt` or `recipe-broke` screens without a guard refusal are retried; none after expired login, cancel, stop or limit; none when the capture model is already Opus or the switch is off.
- Settings: defaults when the file is missing; invalid fields fall back one by one; `saveSettings` refuses bad values.
- Usage log: one line per run with no prompt text; lines older than 90 days are dropped; totals by job, project and model.
- Window (Vitest): settings form, usage page with and without plan numbers, the live meter line, the warning with Cancel.

## Left to the builder

- Exact styling of the new pages, following the existing Studio look and components.
- How the live event and the warning event are named on the bridge.
- Whether the usage page's totals are computed in main or in the window.
- How to fold the existing `--output-format json` fixtures in tests into stream fixtures, including `fake-claude.ts`.
- `capture-flow.ts` and `explain.ts` build their own argument lists; they get `--model`, `--effort` and `stream-json` the same way.
