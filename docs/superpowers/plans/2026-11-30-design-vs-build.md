# Design vs build: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A designer links a screen to its Figma frame from a ⋯ menu, and on a click Claude looks at the frame through the designer's own Figma connector and at the latest screenshot, and lists the differences as numbered areas on the screenshot; the result is kept until the screenshot or the link changes.

**Architecture:** Main parses and stores links per project (`design/<project id>.json`, links and reviews in separate maps), finds the Figma connector's tool names without spending tokens (`claude mcp list`, a learned list, and the denials of a run), and runs one cancellable `claude -p` in a temporary folder that holds only a copy of the screenshot. The window adds a ⋯ menu and a compare icon to the flow editor's screen rows and a review modal in the style of the Duplicates modal, drawing on the screenshots plan's `ImageCanvas`.

**Tech Stack:** Electron 45 main process in TypeScript run as is (`node:test`), Claude Code headless (`claude -p`, `claude mcp list`), React 19 + Tailwind 4 + TanStack Query window (Vitest, Testing Library).

**Spec:** `docs/superpowers/specs/2026-11-30-design-vs-build-design.md`.

**Depends on (build these first):** `docs/superpowers/plans/2026-11-30-screenshots.md` (all 14 tasks) and the keep-up-to-date plan (spec `2026-11-30-keep-up-to-date-design.md`). From the screenshots plan this plan uses, by those exact names: `Area`, `Variant`, `ScreenRef`, `CaptureEntry` (`sha256`, `width`, `height`), `CaptureRecord` (`src/shared/types.ts`); `variantList` (`src/shared/variants.ts`); `screenStoreKey`, `parseScreenStoreKey` (`src/shared/screen-key.ts`); `CaptureStore.get` and `CaptureStore.image(projectId, ref, variant, 'current')`, `pngSize` (`src/main/captures.ts`); `RunClaude`, `runClaude`, `denyRules`, `claudeFailure` (`src/main/claude.ts`); `itemId` (`src/main/ipc-input.ts`); `ImageCanvas` (`src/renderer/ui/ImageCanvas.tsx`); `keys.captures(id)` and `useCapture(project)` (`src/renderer/lib/queries.ts`, `src/renderer/features/capture/useCapture.ts`). From keep-up-to-date it uses nothing beyond what its spec states; where both plans touch `ScreenRows.tsx` or `ImageCanvas.tsx`, merge, don't replace.

## Global Constraints

- `pnpm typecheck`, `pnpm test`, `pnpm lint` and `pnpm format:check` pass after every task. Run `pnpm format` before each commit. Prettier: tabs, single quotes, 120 columns.
- Main-process code and `node:test` tests run as `.ts` straight from Electron and node: erasable syntax only (no `enum`, `namespace`, constructor parameter properties), imports name `.ts` files, tests sit next to the code.
- Commands go through `run()` (`src/main/run.ts`) or the injected `RunClaude`: no shell, arguments as an array.
- The window has no Node access. Everything goes through named functions in `src/preload/preload.ts`, handled in `src/main/main.ts`; main checks every value in `src/main/ipc-input.ts` before a handler uses it.
- The window shows values as text in JSX. No `dangerouslySetInnerHTML`, no `href` or `src` built from data. Pictures go to a `<canvas>` (`ImageCanvas`). **Open in Figma** is a button that calls `window.open(link.url, '_blank')` with the link main checked and stored; main's existing `setWindowOpenHandler` opens only `https://` addresses and denies the window. The built `index.html` keeps exactly the strict CSP; nothing here changes it. Font: Inter only.
- The review's `claude -p` gets: `--tools Read`; `--allowedTools` listing exactly `Read(/<temp folder>/**)` and the Figma connector's read tools (`<prefix>get_screenshot`, `<prefix>get_metadata`); `--permission-mode dontAsk`; `--settings` with `denyRules([dataDir])`; `--setting-sources user`; `--no-session-persistence`; cwd = the temporary folder. Never `--strict-mcp-config` or `--mcp-config` (the connector comes from the designer's Claude login). The prompt holds the file key, node id, the screenshot's file name and size, and nothing else from the Mac: no path, session, cookie or project data.
- The connector's tool names are found, not assumed: `claude mcp list` (no tokens), names learned from a run's `permission_denials`, and one conventional fallback prefix. Only `get_screenshot` and `get_metadata` of a server whose name contains `figma` are ever allowed.
- No Claude tokens without a click on **Compare with design** or **Compare again**. Opening the modal, linking, the setup check and the app start never run `claude -p`.
- No new dependency.
- The repo is public: no real Figma links, file keys or project data in tests or fixtures. Made-up keys only (`AbCdEfGhIjKlMnOpQrStUv`, `Br4nchK3yExampleAbCdEf`), `example.com` addresses.
- Commit messages are plain English with a conventional prefix, no attribution lines, no `Co-Authored-By`. Never push.

## Decisions the spec left open

Each is applied in the task named.

1. **Storage:** `<userData>/design/<project id>.json` is `{ version: 1, links, reviews }`, both keyed by `screenStoreKey`. Links and reviews are separate maps so the sharing bundle can carry `links` alone. The image a review was made against is copied to `<userData>/design/<project id>/<sha256>.png`, so a stale review still shows its areas on the picture they belong to (Task 2).
2. **Stored URL:** main keeps the canonical `https://www.figma.com<pathname>?node-id=<a>-<b>`, dropping other query parameters (`t=`, `p=`); `nodeId` is kept as `a:b` (Task 1).
3. **Page links:** a URL can't tell a page from a frame, except `node-id=0-1` (the first page). That one is refused at once; for others Claude reports `not-a-frame`, shown as the spec's "Link to a frame…" sentence (Tasks 1, 4).
4. **Frame width:** the structured output gains `frame: { width, height }` (read with the metadata tool), kept with the review. The next run picks the captured default-theme, default-language variant whose width is closest to it; the first run uses the default variant, or the first captured candidate (Tasks 2, 5).
5. **Tool discovery:** `claude mcp list` runs in an empty temporary folder with a 20 s timeout. On one Mac it listed only `plugin:figma:figma` while the session's tools were `mcp__claude_ai_Figma__*`, so the list is not enough on its own. The allowed tools are the read tools of: every listed server whose name contains `figma`, every learned prefix, and the fallback `mcp__claude_ai_Figma__`. When the list shows no Figma server and nothing is learned, the run doesn't start: "Connect Figma to Claude: claude.ai, Settings, Connectors". When a run's `permission_denials` name a Figma read tool under a new prefix, it is learned (`<userData>/figma-tools.json`) and the run is retried once within the same click (Tasks 3, 5).
6. **Read scope:** `Read(//<realpath of the temp folder>/**)` in `--allowedTools`; reads elsewhere are refused by `dontAsk`, and the app's data folder and secrets are also denied (Task 4).
7. **One comparison at a time,** app-wide; `cancelDesignReview()` takes no arguments, as the spec lists it (Task 5).
8. **One extra bridge function,** `getDesignLinks(projectId)`, so the editor knows which rows are linked without one call per row (Task 6).
9. **Where the icon shows:** the project page has no screen rows (screenshots plan, decision 14), so the compare icon and the ⋯ menu are on the flow editor's saved, live screen rows only. Flow rows get nothing (Task 7).
10. **Setup item:** `SetupItem` gains `optional?: boolean`; an optional item never counts as missing in the setup page, the sidebar footer or navigation (Task 3).
11. **Kind labels** in the window: Layout, Spacing, Text, Colour, Missing, Extra, Other (Task 8).

## Review Focus

Each line has its test in the task named.

1. Links pasted in odd forms: surrounding spaces, `figma.com` without `www`, `node-id=1%3A2`, extra `t=`/`p=` parameters, `http://`, a user in the URL, `https://www.figma.com.example.com/design/…`, a `/proto/` or `/board/` link. Accepted and normalised, or refused with a plain sentence; nothing throws (Task 1).
2. Claude's areas outside the screenshot, negative, zero-sized or fractional; more than 20 differences; an unknown kind; a note of 2,000 characters. Clamped, dropped or cut; the parse never throws and nothing is drawn outside the picture (Task 4).
3. The screenshot replaced by a capture run while a comparison runs: the review keeps the hash of the bytes Claude actually saw, so it shows as stale afterwards (Task 5).
4. `claude mcp list` slow, failing, or not listing the claude.ai connector: the setup page waits at most 20 s and shows a hint, and the run still offers the fallback prefix and learns from denials (Tasks 3, 5).
5. The screen unlinked, or the project deleted, while its comparison runs: the result is not stored for a screen with no link, the temporary folder is removed, and deleting the project cancels the run (Tasks 5, 6).

## File Structure

| File                                                                                                                                                     | Responsibility                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `src/shared/types.ts`                                                                                                                                    | link, review, view, event types; `SetupItem.optional`                             |
| `src/shared/design.ts` (new)                                                                                                                             | `compareVariant`, `reviewIsStale`: the same rules in main and the window          |
| `src/main/design-link.ts` (new)                                                                                                                          | `figmaUrl`, `parseDesignLink`; `projects.ts`'s `isFigmaPage` builds on `figmaUrl` |
| `src/main/design-store.ts` (new)                                                                                                                         | the per-project links, reviews and compared images                                |
| `src/main/figma-tools.ts` (new)                                                                                                                          | finding and keeping the connector's tool names                                    |
| `src/main/design-review-claude.ts` (new)                                                                                                                 | the review's prompt, schema, arguments and answer parsing                         |
| `src/main/design-review.ts` (new)                                                                                                                        | `createDesignReviewManager`: checks, temp folder, run, retry, cancel, store, view |
| `src/main/setup-check.ts`                                                                                                                                | the optional "Figma connected to Claude" item                                     |
| `src/main/ipc-input.ts`, `src/shared/bridge.ts`, `src/preload/preload.ts`, `src/main/main.ts`                                                            | the bridge functions and their checks                                             |
| `src/renderer/ui/Menu.tsx` (new), `src/renderer/ui/Icon.tsx`                                                                                             | a small ⋯ menu; `more` and `compare` icons                                        |
| `src/renderer/ui/ImageCanvas.tsx`                                                                                                                        | an optional `focus` area to scroll to                                             |
| `src/renderer/features/design/` (new): `ScreenDesignActions.tsx`, `LinkDesignDialog.tsx`, `DesignReviewModal.tsx`, `useDesignReview.ts`, `kindLabels.ts` | the row actions, the link field, the review modal                                 |
| `src/renderer/features/setup/ready.ts` (new)                                                                                                             | `isReady(item)`, used by the setup page, the sidebar footer and navigation        |

---

### Task 1: Parse a Figma frame link

**Files:**

- Create: `src/main/design-link.ts`
- Modify: `src/shared/types.ts`, `src/main/projects.ts` (`isFigmaPage` uses `figmaUrl`)
- Test: `src/main/design-link.test.ts`, `src/main/projects.test.ts` (unchanged, must still pass)

**Interfaces:**

- Produces in `types.ts`:

```ts
export interface DesignLink {
	fileKey: string;
	nodeId: string; // '1:2'
	url: string; // canonical https://www.figma.com/… ?node-id=1-2
}
export type LinkDesignResult = { ok: true; link: DesignLink } | { ok: false; error: string };
```

- Produces in `design-link.ts`: `maxLinkLength = 2000`; `figmaUrl(text: string): URL | null` (https, host `figma.com` or `www.figma.com`, no user or password, at most `maxLinkLength`); `parseDesignLink(text: string): LinkDesignResult`; the messages `linkMessages = { notFigma: 'Paste a Figma link, starting with https://www.figma.com/design/.', notFrame: 'Link to a frame: right-click it in Figma, Copy link to selection.' }`.

- [ ] **Step 1: Write the failing tests** (`design-link.test.ts`; `K = 'AbCdEfGhIjKlMnOpQrStUv'`, `B = 'Br4nchK3yExampleAbCdEf'`)

| Input                                                                | Result                                                                                         |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `https://www.figma.com/design/${K}/Shop?node-id=12-34`               | `{ fileKey: K, nodeId: '12:34', url: 'https://www.figma.com/design/${K}/Shop?node-id=12-34' }` |
| same with `node-id=12:34`, and with `node-id=12%3A34`                | same `nodeId`, same `url`                                                                      |
| `  https://figma.com/design/${K}/Shop?node-id=12-34&t=abc&p=f  `     | same `fileKey`, `nodeId`; `url` has `www.figma.com` and no `t=` or `p=`                        |
| `https://www.figma.com/design/${K}/branch/${B}/Shop?node-id=5-6`     | `fileKey: B`, `nodeId: '5:6'`                                                                  |
| `https://www.figma.com/file/${K}/Shop?node-id=5-6`                   | `fileKey: K`, `nodeId: '5:6'`                                                                  |
| `https://www.figma.com/design/${K}/Shop` (no node), `?node-id=0-1`   | `{ ok: false, error: linkMessages.notFrame }`                                                  |
| `?node-id=abc`, `?node-id=1-2-3`                                     | `notFrame`                                                                                     |
| `http://www.figma.com/design/…`, `https://me@www.figma.com/design/…` | `notFigma`                                                                                     |
| `https://www.figma.com.example.com/design/${K}/x?node-id=1-2`        | `notFigma`                                                                                     |
| `https://www.figma.com/proto/${K}/x?node-id=1-2`, `/board/…`, `nope` | `notFigma`                                                                                     |
| a 2,001-character link, a file key with `/` or `..` in it            | `notFigma`                                                                                     |

- `figmaUrl` returns a `URL` for `https://figma.com/design/x` and null for each refused host, scheme and credential case above.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/design-link.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

- Path forms: `/design/<key>/…`, `/design/<key>/branch/<branchKey>/…`, `/file/<key>/…`. A key is `/^[A-Za-z0-9]{1,128}$/`. The node id is `searchParams.get('node-id')` matching `/^(\d+)[-:](\d+)$/`; `0-1` is refused (decision 3).
- `url` is rebuilt as `https://www.figma.com${pathname}?node-id=${a}-${b}`.
- `projects.ts`: `isFigmaPage(url)` becomes `figmaUrl(url)?.pathname.startsWith('/design/') ?? false`; its message and tests stay as they are.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/design-link.test.ts src/main/projects.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/main/design-link.ts src/main/design-link.test.ts src/main/projects.ts
git commit -m "feat: read a Figma frame link into its file key and node id"
```

### Task 2: The design store, and which capture a review uses

**Files:**

- Create: `src/main/design-store.ts`, `src/shared/design.ts`
- Modify: `src/shared/types.ts`
- Test: `src/main/design-store.test.ts`, `src/main/design.test.ts`

**Interfaces:**

- Consumes: `parseDesignLink` (Task 1); `screenStoreKey`, `parseScreenStoreKey`; `writeAtomic`, `createQueue`, `damagedPath`; `uuidPattern`; `Area`, `Variant`, `CaptureEntry`.
- Produces in `types.ts`:

```ts
export const differenceKinds = ['layout', 'spacing', 'text', 'color', 'missing', 'extra', 'other'] as const;
export type DifferenceKind = (typeof differenceKinds)[number];
export interface DesignDifference {
	area: Area;
	kind: DifferenceKind;
	note: string;
}
export interface DesignReview {
	summary: string;
	differences: DesignDifference[];
	frame: { width: number; height: number } | null;
}
export interface StoredDesignReview {
	result: DesignReview;
	sha256: string; // of the PNG Claude saw
	variant: string;
	fileKey: string;
	nodeId: string;
	at: string;
}
export interface DesignFile {
	version: 1;
	links: Record<string, DesignLink>; // what sharing carries
	reviews: Record<string, StoredDesignReview>; // stays on this Mac
}
```

- Produces in `src/shared/design.ts`:
  - `compareVariant(variants: Variant[], captures: Record<string, CaptureEntry> | undefined, frameWidth: number | null): Variant | null`: among `variants` (from `variantList`, default first) with the first one's `theme` and `language` and a capture in `captures`, the one whose width is closest to `frameWidth` (ties: the earlier); without `frameWidth`, the first of those.
  - `reviewIsStale(review: StoredDesignReview, link: DesignLink | null, entry: CaptureEntry | undefined): boolean`: true when there is no link, its `fileKey` or `nodeId` differs, there is no entry, or `entry.sha256 !== review.sha256`.
- Produces in `design-store.ts`: `createDesignStore({ dataDir })` → `DesignStore` (`ReturnType<typeof createDesignStore>`) with `get(projectId): Promise<DesignFile>`, `link(projectId, ref: ScreenRef, link: DesignLink): Promise<DesignFile>` (keeps the review), `unlink(projectId, ref): Promise<DesignFile>` (removes link, review and its image), `saveReview(projectId, ref, review: StoredDesignReview, png: Buffer): Promise<boolean>` (false, nothing written, when the screen has no link now), `reviewImage(projectId, sha256: string): Promise<Buffer | null>`, `remove(projectId): Promise<void>`.

- [ ] **Step 1: Write the failing tests**

`design.test.ts` (variants from `variantList({ widths: [1440, 768, 390], themes: ['light', 'dark'], languages: [] })`; `entry(sha)` is a `CaptureEntry` with that hash):

| Function         | Input                                                                 | Expected                     |
| ---------------- | --------------------------------------------------------------------- | ---------------------------- |
| `compareVariant` | captures for `1440-light`, `390-light`, `1440-dark`; frame width null | `1440-light`                 |
|                  | same, frame width 375                                                 | `390-light`                  |
|                  | same, frame width 900 (768 not captured)                              | `1440-light`                 |
|                  | only `1440-dark` captured                                             | null (not the default theme) |
|                  | only `768-light` captured, frame width null                           | `768-light`                  |
|                  | captures undefined                                                    | null                         |
| `reviewIsStale`  | same link, same hash                                                  | false                        |
|                  | another hash; another `nodeId`; link null; entry undefined            | true each                    |

`design-store.test.ts` (temp `dataDir`, a UUID project id, refs `a/x` and `a/y`, made-up links from Task 1's keys, a 2×3 PNG as a base64 constant):

- `links and reviews are kept in separate maps`: `link(a/x)`, `saveReview(a/x, review, png)` → the file on disk has `links[screenStoreKey('a','x')]` and `reviews[…]`; a fresh store reads the same; `reviewImage(p, review.sha256)` returns the PNG's bytes.
- `linking again keeps the review` (so it can show as stale) and `unlink removes link, review and image`: the image file is gone; `a/y` untouched.
- `a review for a screen with no link is not stored` (Review Focus 5): `saveReview(a/y, …)` without a link → false, no review, no image written.
- `a newer review replaces the image of the one before`: second `saveReview` with another sha → the old image file is gone.
- `reviewImage refuses anything but a sha256`: `'../x'`, `'ABC'` → null without touching the disk.
- `a damaged file is kept aside and reads as empty`; `entries that don't check out are dropped on read`: a link whose `url` fails `parseDesignLink`, a review whose `differences` is not an array, a key `parseScreenStoreKey` refuses.
- `remove deletes the file and the image folder`; `a project id that is not a UUID is refused` (`/Not a project id/`).

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/design.test.ts src/main/design-store.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement**

Follow `flows.ts` and the screenshots plan's `captures.ts`: one `createQueue()`, `writeAtomic` with tab-indented JSON, a damaged file moved to `damagedPath`, `fileOf` refusing a non-UUID project id. Images: `<dataDir>/design/<project id>/<sha256>.png`, sha matching `/^[0-9a-f]{64}$/`; an image is deleted only when no other review of the project names it.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/design.test.ts src/main/design-store.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/shared/design.ts src/main/design-store.ts src/main/design-store.test.ts src/main/design.test.ts
git commit -m "feat: keep design links and the last comparison per screen"
```

### Task 3: Find the Figma connector's tools, and the setup hint

**Files:**

- Create: `src/main/figma-tools.ts`, `src/renderer/features/setup/ready.ts`
- Modify: `src/shared/types.ts`, `src/main/setup-check.ts`, `src/renderer/features/setup/SetupCheck.tsx`, `src/renderer/features/setup/SetupItemRow.tsx`, `src/renderer/app/SidebarFooter.tsx`, `src/renderer/app/navigation.ts`
- Test: `src/main/figma-tools.test.ts`, `src/main/setup-check.test.ts`, `src/renderer/features/setup/SetupCheck.test.tsx`

**Interfaces:**

- Produces in `types.ts`: `SetupItem.optional?: boolean` (a hint, never missing).
- Produces in `figma-tools.ts`:

```ts
export const figmaReadTools = ['get_screenshot', 'get_metadata'] as const;
export const fallbackPrefix = 'mcp__claude_ai_Figma__';
export interface McpServerLine {
	name: string;
	status: 'connected' | 'needs-auth' | 'failed';
}
export function parseMcpList(stdout: string): McpServerLine[];
export function toolPrefix(serverName: string): string; // 'claude.ai Figma' → 'mcp__claude_ai_Figma__'
export function prefixesFromDenials(stdout: string): string[]; // figma read tools named in permission_denials
export type FigmaCheck =
	| { state: 'connected'; server: string }
	| { state: 'not-connected'; server: string }
	| { state: 'missing' }
	| { state: 'unknown' };
export interface FigmaTools {
	check(): Promise<FigmaCheck>; // runs `claude mcp list`
	allowed(): Promise<string[] | null>; // tool names to allow, null when no Figma connector can be there
	learn(prefixes: string[]): Promise<boolean>; // true when a prefix was new
	markWorked(at: string): Promise<void>;
	workedAt(): Promise<string | null>;
}
export function createFigmaTools(options: {
	dataDir: string;
	runList?: () => Promise<RunResult>; // default: run('claude', ['mcp', 'list'], { cwd: <empty temp folder>, timeoutMs: 20_000 })
}): FigmaTools;
export const connectMessage = 'Connect Figma to Claude: claude.ai, Settings, Connectors';
```

- [ ] **Step 1: Write the failing tests**

`figma-tools.test.ts` (list fixtures made up, addresses `https://mcp.example.com/…`):

- `parseMcpList reads names with colons and each status`: lines `Checking MCP server health…`, empty, `claude.ai Figma: https://mcp.example.com/mcp - ✔ Connected`, `plugin:figma:figma: https://mcp.example.com/mcp (HTTP) - ! Needs authentication`, `local-tool: node server.js - ✗ Failed to connect` → three entries with names `claude.ai Figma`, `plugin:figma:figma`, `local-tool` and statuses `connected`, `needs-auth`, `failed`.
- `toolPrefix`: `claude.ai Figma` → `mcp__claude_ai_Figma__`; `plugin:figma:figma` → `mcp__plugin_figma_figma__`.
- `prefixesFromDenials`: stdout `{"permission_denials":[{"tool_name":"mcp__team_Figma__get_screenshot"},{"tool_name":"mcp__team_Figma__use_figma"},{"tool_name":"Bash"},{"tool_name":"mcp__notes__get_screenshot"}]}` → `['mcp__team_Figma__']`; not JSON → `[]`.
- `allowed lists only the read tools of Figma servers` (decision 5): list with `plugin:figma:figma` (needs auth) and `notes` → exactly `mcp__claude_ai_Figma__get_metadata`, `mcp__claude_ai_Figma__get_screenshot`, `mcp__plugin_figma_figma__get_metadata`, `mcp__plugin_figma_figma__get_screenshot`, sorted; nothing from `notes`.
- `no Figma server and nothing learned means null`: list with `notes` only → `allowed()` null.
- `a failed or slow list still allows the fallback` (Review Focus 4): `runList` resolving `{ ok: false, code: null, … }` → the fallback's two tools; `check()` → `{ state: 'unknown' }`.
- `learned prefixes are kept and used`: `learn(['mcp__team_Figma__'])` → true; a fresh `createFigmaTools` on the same `dataDir` includes its tools; learning it again → false; `learn(['mcp__notes__', 'Bash', 'mcp__a b__'])` → false, nothing kept.
- `check names the connected server`: `claude.ai Figma` connected → `{ state: 'connected', server: 'claude.ai Figma' }`; only `plugin:figma:figma` needing auth → `not-connected`; none → `missing`.
- `the list never spends tokens`: the default `runList`'s arguments, captured through an injected runner, are exactly `['mcp', 'list']`.

`setup-check.test.ts`:

- `figmaItem` (exported for the test, takes a `FigmaTools`): connected → `{ id: 'figma', name: 'Figma connected to Claude', ok: true, optional: true, detail: 'claude.ai Figma' }`; `missing` with no `workedAt` → `ok: false`, `optional: true`, `detail: 'Not connected'`, `fix: connectMessage`; `not-connected` but `workedAt` set → `ok: true`, `detail: 'Worked in the last comparison'`; `unknown` → `ok: false`, `detail: "Couldn't check"`.

`SetupCheck.test.tsx`:

- `an optional item is a hint, not a missing thing`: items git (ok) and figma (optional, not ok) → the lead reads `This Mac has everything the app needs.`; the figma row shows its `fix` text and the word `Optional`; the ring counts `1 of 1`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/figma-tools.test.ts src/main/setup-check.test.ts && npx vitest run src/renderer/features/setup`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `parseMcpList`: a server line splits at the first `: ` (names like `plugin:figma:figma` have no space after their colons); the status is the text after the last `-`.
- A prefix is valid when it matches `/^mcp__[A-Za-z0-9_-]+__$/` and contains `figma` (any case). Learned prefixes and `workedAt` live in `<dataDir>/figma-tools.json`, written with `writeAtomic`; a damaged file reads as empty.
- `allowed()`: candidates = listed servers whose name contains `figma` (any status) ∪ learned ∪ `fallbackPrefix`, except that a successful list with no Figma server and nothing learned gives null. Each candidate × `figmaReadTools`.
- `checkSetup(dataDir: string)` adds `figmaItem(createFigmaTools({ dataDir }))` to the parallel checks; `main.ts` passes `userData`.
- `ready.ts`: `isReady(item: SetupItem): boolean` (`item.ok || item.optional === true`) and `requiredItems(items)`; the setup page, `SidebarFooter` and `navigation.ts` use them instead of `item.ok`. `SetupItemRow` shows an optional, not-ok item with the neutral tone, an `Optional` caption and its `fix`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/figma-tools.test.ts src/main/setup-check.test.ts && npx vitest run && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/main/figma-tools.ts src/main/figma-tools.test.ts src/main/setup-check.ts src/main/setup-check.test.ts src/main/main.ts src/renderer/features/setup src/renderer/app
git commit -m "feat: find the Figma connector's read tools without using tokens, and hint at it in Setup"
```

### Task 4: The review's arguments, prompt and answer

**Files:**

- Create: `src/main/design-review-claude.ts`
- Test: `src/main/design-review-claude.test.ts`

**Interfaces:**

- Consumes: `denyRules` (`claude.ts`); `differenceKinds`, `DesignReview` (Task 2); `connectMessage` (Task 3); `linkMessages` (Task 1).
- Produces:

```ts
export const screenshotName = 'screenshot.png';
export const reviewSchema: object;
export const frameMessage = "Claude couldn't open this frame in Figma";
export function reviewPrompt(input: { fileKey: string; nodeId: string; width: number; height: number }): string;
export function reviewArgs(options: {
	prompt: string;
	folder: string;
	figmaTools: string[];
	dataDir: string;
}): string[];
export type ReviewAnswer = { ok: true; review: DesignReview } | { ok: false; message: string; unreadable: boolean }; // unreadable: no usable answer, so the manager uses claudeFailure
export function parseReviewResult(stdout: string, size: { width: number; height: number }): ReviewAnswer;
```

Schema: `{ problem: enum ['none', 'figma-unavailable', 'frame-not-found', 'not-a-frame'], frame: { width: number, height: number }, summary: string, differences: { area: { x, y, width, height: number }, kind: enum differenceKinds, note: string }[] (maxItems 20) }`, with `problem`, `summary` and `differences` required.

- [ ] **Step 1: Write the failing tests**

- `reviewArgs keeps Claude to one folder and Figma's read tools` (`folder = '/private/var/tmp/flow-design-abc'`, tools `['mcp__claude_ai_Figma__get_metadata', 'mcp__claude_ai_Figma__get_screenshot']`, `dataDir = '/tmp/data'`): `after('--tools') === 'Read'`; `after('--allowedTools') === 'Read(//private/var/tmp/flow-design-abc/**),mcp__claude_ai_Figma__get_metadata,mcp__claude_ai_Figma__get_screenshot'`; `--permission-mode` `dontAsk`; `--setting-sources` `user`; `--no-session-persistence` present; `--output-format` `json`; `--json-schema` parses to `reviewSchema`; deny has `Read(//tmp/data/**)` and `Read(**/.env)`; no `--strict-mcp-config`, no `--mcp-config`, and no arg contains `Grep`, `Glob`, `Bash`, `Edit` or `Write`.
- `the prompt names the frame and the file, and nothing else from the Mac`: `reviewPrompt({ fileKey: 'AbCdEfGhIjKlMnOpQrStUv', nodeId: '12:34', width: 1440, height: 2100 })` contains the key, `12:34`, `screenshot.png`, `1440 × 2100`, `layout`, `spacing`, `text`, `colors`, `missing`, `extra`, `test data`, `figma-unavailable`, `not-a-frame`; contains none of `/Users`, `/private`, `/var`, `/tmp`, `sessions`, `cookie`.
- `parseReviewResult` (size 1440 × 2100):

| Answer                                                                     | Result                                                                       |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `problem: 'none'`, two differences, `frame: { width: 1440, height: 2000 }` | `ok: true`, both differences, frame kept                                     |
| `problem: 'figma-unavailable'`                                             | `{ ok: false, message: connectMessage, unreadable: false }`                  |
| `problem: 'frame-not-found'`; `problem: 'not-a-frame'`                     | `frameMessage`; `linkMessages.notFrame`                                      |
| `is_error: true`, `result: 'Overloaded'`                                   | `{ ok: false, message: "Claude stopped: Overloaded", unreadable: false }`    |
| not JSON; no `structured_output`                                           | `unreadable: true`                                                           |
| area `{ x: -10, y: 2050, width: 100.6, height: 100 }` (Review Focus 2)     | `{ x: 0, y: 2050, width: 91, height: 50 }` (clamped to the picture, rounded) |
| area entirely outside, or of zero width; area with a string `x`            | that difference dropped                                                      |
| 25 differences; kind `typo`; note of 2,000 characters; summary of 2,000    | 20 kept; kind `other`; note cut to 300; summary cut to 600                   |
| no differences, `problem: 'none'`                                          | `ok: true`, `differences: []`                                                |
| `frame` missing or with a zero width                                       | `frame: null`                                                                |

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/design-review-claude.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- The read rule is `Read(/${folder}/**)` (the folder is absolute, so it starts `//`).
- The prompt, in plain words: the built screen is `screenshot.png` in the working folder, `<w> × <h>` pixels, read it with Read; look at the Figma frame with file key `<key>` and node id `<id>` using only the Figma screenshot and metadata tools; give the frame's size; compare layout, spacing, text, colors, and missing or extra elements; ignore the content of data that is clearly test data (names, numbers, dates); mark each difference as a rectangle in the screenshot's pixels; at most 20, most important first, one sentence each; when Figma's tools aren't there or need a sign-in answer `figma-unavailable`; when the frame can't be opened `frame-not-found`; when the node is a page or a whole file `not-a-frame`; change nothing anywhere.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/design-review-claude.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/design-review-claude.ts src/main/design-review-claude.test.ts
git commit -m "feat: the read-only claude -p call that compares a screenshot with its Figma frame"
```

### Task 5: The review manager

**Files:**

- Create: `src/main/design-review.ts`
- Modify: `src/shared/types.ts`
- Test: `src/main/design-review.test.ts`

**Interfaces:**

- Consumes: Tasks 1–4; `CaptureStore` (`get`, `image`), `pngSize`, `variantList`, `ProjectStore`, `FlowStore`, `RunClaude`, `runClaude`, `claudeFailure`.
- Produces in `types.ts`:

```ts
export interface DesignReviewView {
	link: DesignLink | null;
	review: StoredDesignReview | null;
	stale: boolean;
	variant: string | null; // the capture a new comparison would use
	image: Uint8Array | null; // the reviewed image when there is a review, else that capture
}
export interface DesignReviewEvent {
	projectId: string;
	flowId: string;
	screenId: string;
	state: 'running' | 'done' | 'failed' | 'cancelled';
	message?: string;
}
```

- Produces in `design-review.ts`:

```ts
export const runningMessage = 'Claude is comparing with the design…';
export function createDesignReviewManager(options: {
	projects: ProjectStore;
	flows: FlowStore;
	captures: CaptureStore;
	design: DesignStore;
	figma: FigmaTools;
	emit: (event: DesignReviewEvent) => void;
	dataDir: string;
	runClaude?: RunClaude; // default runClaude, timeoutMs 5 * 60_000
	now?: () => string;
}): {
	start(projectId: string, ref: ScreenRef): Promise<void>;
	cancel(): void;
	cancelProject(projectId: string): void;
	view(projectId: string, ref: ScreenRef): Promise<DesignReviewView>;
};
```

Refusals, each a `failed` event with `runClaude` never called:

| Case                                          | Message                                                      |
| --------------------------------------------- | ------------------------------------------------------------ |
| another comparison running                    | `A comparison is already running. Wait for it or cancel it.` |
| project gone                                  | `This project no longer exists.`                             |
| flow or screen unknown, hidden or deleted     | `This screen is no longer in the flow.`                      |
| no link                                       | `Link a design frame first.`                                 |
| no comparable capture (`compareVariant` null) | `Take a screenshot of this screen first.`                    |
| `figma.allowed()` null                        | `connectMessage`                                             |

- [ ] **Step 1: Write the failing tests** (real project, flow, capture and design stores in a temp `dataDir`; a project with variants `{ widths: [1440, 390], themes: ['light'], languages: [] }`; flow `offers` with screen `summary`; captures saved with the screenshots plan's `saveImage` from two made-up PNGs of 1440 × 2100 and 390 × 1800; a made-up link; `figma` a stub with `allowed` → the two fallback tools. The fake runner is inline, as in `scan.test.ts`: it records `args` and `cwd`, checks at call time that `cwd` holds exactly `screenshot.png`, and returns a given `RunResult`.)

- each refusal row, with the runner never called.
- `a second start while one runs is refused` (claimed before the first `await`).
- `the run gets the screenshot alone, and the answer is kept with its hash`: answer with two differences and `frame: { width: 1440, … }` → events `running` (`runningMessage`) then `done`; `view()` has the review with `sha256` of the 1440 PNG, `variant: '1440'`, `fileKey`, `nodeId`, `at` from `now`; `stale: false`; `image` equals the 1440 PNG bytes; `figma.markWorked` called; the temp folder is gone.
- `the arguments and the prompt stay inside the temp folder`: `--allowedTools` starts with `Read(/` + the `cwd` + `/**)`; the prompt (`args[1]`) contains neither `dataDir`, nor the capture file's folder, nor `sessions`.
- `the frame's width picks the capture next time`: a stored review with `frame.width: 375` → the next run copies the 390 PNG (its bytes are what `cwd/screenshot.png` holds) and `view().variant` is `'390'`.
- `a stored review is shown without a run, and goes stale`: after a review, `view()` calls the runner zero times; a new capture of `1440` (another PNG) → `stale: true` and `image` is still the reviewed PNG; linking another node → `stale: true`.
- `the hash is of the bytes Claude saw` (Review Focus 3): the runner saves a new `1440` capture before answering → the stored `sha256` is the old PNG's, and `view().stale` is true.
- `errors in plain words`: `problem: 'figma-unavailable'` → `failed` with `connectMessage`; `frame-not-found` → `frameMessage`; `{ ok: false, stderr: 'boom\nlast words', code: 1 }` → `Claude couldn't compare with the design: last words`.
- `new tool names from the denials are learned and tried once more` (Review Focus 4): first answer fails with `permission_denials` naming `mcp__team_Figma__get_screenshot`; `figma.learn` returns true → the runner is called a second time and its answer is stored. When `learn` returns false, or the second run fails the same way → one `failed` event, never a third run.
- `cancel stops the run and keeps nothing`: the runner waits on its `signal`; `cancel()` → event `cancelled`, no review stored, the temp folder removed; `cancelProject('other')` doesn't stop it, `cancelProject(projectId)` does.
- `a screen unlinked during the run gets no review` (Review Focus 5): the runner calls `design.unlink` before answering → event `failed` with `This screen's design link was removed.`; `get().reviews` empty; no image file.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/design-review.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Follow `createScanManager`: `running` claimed before the first `await`, one `AbortController`, `finally` removes the folder and clears `running`.

1. Checks in the table's order. The variant: `compareVariant(variantList(project.variants), record.screens[key]?.captures, review?.result.frame?.width ?? null)`.
2. `mkdtemp(path.join(os.tmpdir(), 'flow-design-'))`, then `realpath` (macOS's `/var` is `/private/var`, and the read rule needs the real path). Write `captures.image(…, variant.name, 'current')` to `screenshot.png`; its hash is `createHash('sha256')` of those bytes; its size from `pngSize`.
3. `runClaude(reviewArgs(…), { cwd: folder, signal, timeoutMs: 5 * 60_000 })`. Aborted → `cancelled`. `parseReviewResult` ok → `design.saveReview` (false → the unlink message), `figma.markWorked(now())`, `done`. A failed run whose stdout gives `prefixesFromDenials` that `figma.learn` accepts → run once more with the new `allowed()`. Otherwise the answer's message, or `claudeFailure(result, 'compare with the design')` when `unreadable`.
4. `view()`: link and review from the store; `stale` from `reviewIsStale` against the capture entry of `review.variant`; `image` from `design.reviewImage(review.sha256)` when a review exists, else the current capture of the variant a new run would use.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test src/main/design-review.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/main/design-review.ts src/main/design-review.test.ts
git commit -m "feat: compare a screen with its design on request, one comparison at a time"
```

### Task 6: Bridge, checks and wiring

**Files:**

- Modify: `src/shared/bridge.ts`, `src/preload/preload.ts`, `src/main/ipc-input.ts`, `src/main/main.ts`, `src/renderer/test/fakeBridge.ts`
- Test: `src/main/ipc-input.test.ts`

**Interfaces:**

- Consumes: Tasks 1–5; `projectId`, `itemId` (`ipc-input.ts`).
- Produces in `FlowBridge` (channel in brackets):

```ts
getDesignLinks: (projectId: string) => Promise<Record<string, DesignLink>>; // 'design:links'
linkDesign: (projectId: string, flowId: string, screenId: string, url: string) => Promise<LinkDesignResult>; // 'design:link'
unlinkDesign: (projectId: string, flowId: string, screenId: string) => Promise<void>; // 'design:unlink'
getDesignReview: (projectId: string, flowId: string, screenId: string) => Promise<DesignReviewView>; // 'design:review'
startDesignReview: (projectId: string, flowId: string, screenId: string) => Promise<void>; // 'design:start'
cancelDesignReview: () => Promise<void>; // 'design:cancel'
onDesignReviewState: (callback: (event: DesignReviewEvent) => void) => () => void; // 'design:state'
```

- Produces in `ipc-input.ts`: `linkText(value: unknown): string` (a string of 1 to `maxLinkLength` characters; `Not a link.`). Its meaning is checked by `parseDesignLink` in the handler, which answers `{ ok: false, error }` rather than throwing.

- [ ] **Step 1: Write the failing tests** (`ipc-input.test.ts`)

- `linkText` accepts a 2,000-character string; refuses `''`, 2,001 characters, `5`, `null`, `['https://…']` with `Not a link.`

- [ ] **Step 2: Run to verify they fail**

Run: `node --test src/main/ipc-input.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `main.ts`: `createDesignStore({ dataDir })`, `createFigmaTools({ dataDir })`, `createDesignReviewManager({ …, emit: (event) => window.webContents.send(channels.onDesignReviewState, event) })`. Every handler checks `projectId`, `itemId(flowId)`, `itemId(screenId)` (and `linkText`) first.
- `linkDesign`: the screen must be live in a live flow (`This screen is no longer in the flow.` as `{ ok: false }`), then `parseDesignLink`, then `design.link`. `startDesignReview` is not awaited (events report progress), like `startScan`. `getDesignLinks` returns `design.get(id).links`. `getDesignReview` returns `view()` with the image as `Uint8Array`.
- `deleteProject` also calls `reviews.cancelProject(id)` and `design.remove(id)`.
- `fakeBridge`: defaults `getDesignLinks` → `{}`, `linkDesign` → `{ ok: true, link }` built from a made-up link, `getDesignReview` → `{ link: null, review: null, stale: false, variant: null, image: null }`, the others resolve; `emitDesignReview(event)` like `emitScan`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm test`
Expected: PASS.

- [ ] **Step 5: Confirm the tool names against a real login** (manual, nothing committed)

With your own Claude login and a Figma frame you can open: `claude mcp list` in an empty folder, then `pnpm build && pnpm start` with a throwaway `FLOW_USER_DATA`, link the frame, take one screenshot, press **Compare with design**.
Expected: the comparison finishes; `<FLOW_USER_DATA>/figma-tools.json` has `workedAt`. If it failed with denials, the retry learned the prefix. If the connector's read tools have other names than `get_screenshot` and `get_metadata`, change `figmaReadTools` and its tests, and say so in the commit message. Delete the throwaway folder.

- [ ] **Step 6: Commit**

```bash
git add src/shared/bridge.ts src/preload/preload.ts src/main/ipc-input.ts src/main/ipc-input.test.ts src/main/main.ts src/renderer/test/fakeBridge.ts
git commit -m "feat: bridge functions for design links and comparisons, with every value checked in main"
```

### Task 7: The ⋯ menu, the link field and the compare icon

**Files:**

- Create: `src/renderer/ui/Menu.tsx`, `src/renderer/features/design/ScreenDesignActions.tsx`, `src/renderer/features/design/LinkDesignDialog.tsx`
- Modify: `src/renderer/ui/Icon.tsx` (`more`, `compare`), `src/renderer/features/flows/ScreenRows.tsx`, `src/renderer/features/flows/FlowEditor.tsx`, `src/renderer/lib/queries.ts`
- Test: `src/renderer/ui/Menu.test.tsx`, `src/renderer/features/design/ScreenDesignActions.test.tsx`, `src/renderer/features/flows/FlowEditor.test.tsx`, `src/renderer/features/projects/ProjectPage.test.tsx`

**Interfaces:**

- Consumes: `getDesignLinks`, `linkDesign`, `unlinkDesign` (Task 6); `compareVariant` (Task 2); `variantList`; `useCapture(project).record`; `screenStoreKey`.
- Produces: `keys.designLinks(id)` and `useDesignLinks(projectId)`; `Menu({ label, items }: { label: string; items: { label: string; onSelect: () => void }[] })`; `ScreenRows` gains `trailing?: (screenId: string) => ReactNode`, rendered at the end of saved, live rows only; `ScreenDesignActions({ project, flowId, screenId, onCompare })`; `LinkDesignDialog({ project, flowId, screenId, current, onClose })`.

- [ ] **Step 1: Write the failing tests**

- `Menu`: a button with `aria-label` = `label`, `aria-haspopup="menu"`, `aria-expanded` false; clicking opens a `role="menu"` with `role="menuitem"` buttons; choosing one calls `onSelect` and closes; Escape and a click outside close it and return focus to the button.
- `ScreenDesignActions` (project with `variants: { widths: [1440], themes: ['light'], languages: [] }`):
  - no link → only the `More actions` menu button; no compare button; no text matching `/design|figma/i` until the menu opens.
  - the menu has `Link design frame…`; choosing it opens a dialog `Link design frame` with a `Figma link` field and the hint `Right-click the frame in Figma, Copy link to selection.`; `Save` calls `linkDesign('alpha', 'offers', 'summary', <typed text>)`; an `{ ok: false, error }` answer shows `error` under the field and keeps the dialog open; `{ ok: true }` closes it and refetches `getDesignLinks`. `Cancel` and Escape close without a call.
  - linked, with a capture of `1440` → a `Compare with design` icon button (calls `onCompare`); the menu has `Link design frame…` (the field holds the current link) and `Unlink design frame` (calls `unlinkDesign`, then refetches).
  - linked, no capture → no compare button.
- `FlowEditor`: with `getDesignLinks` giving a link for `summary` and a capture for it → that row has `Compare with design`, the others don't; a new unsaved row and a deleted row have no `More actions`.
- `ProjectPage`: with links and captures stored, no element's text or `aria-label` matches `/design frame|compare with design/i` (no nudges outside the menu).

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/renderer/ui src/renderer/features/design src/renderer/features/flows src/renderer/features/projects`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `Menu`: a positioned list under an `IconButton` (`icon="more"`, small); keyboard: ArrowDown/ArrowUp move between items, Enter chooses. No new dependency.
- `LinkDesignDialog`: a small `<dialog>` opened with `showModal()` and closed by going away, in the `DuplicatesModal` panel classes at `w-[min(480px,calc(100vw-48px))]`, with `TextInput` and the `Field` error.
- Icons: `more` (three dots), `compare` (two overlapping rectangles), drawn in `Icon.tsx`'s existing stroke style.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run && pnpm typecheck && pnpm lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer
git commit -m "feat: link a screen to its Figma frame from a menu on its row"
```

### Task 8: The review modal

**Files:**

- Create: `src/renderer/features/design/DesignReviewModal.tsx`, `src/renderer/features/design/useDesignReview.ts`, `src/renderer/features/design/kindLabels.ts`
- Modify: `src/renderer/ui/ImageCanvas.tsx`, `src/renderer/features/flows/FlowEditor.tsx` (`onCompare` opens the modal for that row), `src/renderer/lib/events.ts`, `src/renderer/lib/queries.ts`, `README.md`
- Test: `src/renderer/features/design/DesignReviewModal.test.tsx`, `src/renderer/ui/ImageCanvas.test.tsx`, `src/renderer/lib/events.test.tsx`

**Interfaces:**

- Consumes: `getDesignReview`, `startDesignReview`, `cancelDesignReview`, `onDesignReviewState` (Task 6); `ImageCanvas`; `timeAgo`.
- Produces: `keys.designReview(projectId, flowId, screenId)` (`getDesignReview`) and `keys.designReviewRun` (the latest `DesignReviewEvent`, written only by events, like `keys.scan`); `useDesignReview(project, ref)`; `DesignReviewModal({ project, flowId, screen, onClose })`; `ImageCanvas` gains `focus?: number | null` (index into `areas`: scrolls its box so that area is in view and draws it with a thicker outline); `kindLabels: Record<DifferenceKind, string>` (decision 11).

- [ ] **Step 1: Write the failing tests** (`createImageBitmap` and `getContext` stubbed as in the screenshots plan's `ImageCanvas` test)

- `nothing stored: the screenshot and one button, no run`: view `{ link, review: null, image: <bytes> }` → heading is the screen's name; a canvas; `Compare with design` and the text `Uses Claude tokens.`; `startDesignReview` not called until the click, then called once with `('alpha', 'offers', 'summary')`.
- `while it runs`: a pushed `running` event for this screen → `Claude is comparing with the design…` and `Cancel` (calls `cancelDesignReview`); the compare button is disabled. An event for another screen changes nothing.
- `a stored comparison shows at once`: two differences → `ImageCanvas` gets `areas` labelled `1` and `2`; an ordered list with `1`, `Spacing`, the note, `2`, `Missing`, the note; the summary; `Compared 3 min ago`; `Compare again`.
- `a note scrolls to its area`: clicking note 2 sets `focus` 1 (the canvas box's `scrollTo` is called with a `top` near the area's scaled `y`).
- `stale` → `The screenshot changed since this comparison` next to `Compare again`.
- `no differences` → `No differences found.`
- `a failed event` → its message as text in the error colour; the button is back.
- `Open in Figma opens the checked link through main`: clicking calls `window.open(link.url, '_blank')` (spied); the modal has no `a[href]` and no `img`.
- `done refreshes the view`: a pushed `done` event makes `getDesignReview` run again (`events.test.tsx`).
- `ImageCanvas` `focus`: with `clientWidth` stubbed to 720 and a 1440-wide bitmap, `focus: 0` on an area at `y: 1000` → `scrollTo` called with `top` 500 minus the margin; the focused area is stroked with the thicker line width.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/renderer/features/design src/renderer/ui src/renderer/lib`
Expected: FAIL.

- [ ] **Step 3: Implement**

- A `<dialog>` in the `DuplicatesModal` style at `w-[min(1040px,calc(100vw-48px))]`, canvas left, notes right, one column under 760 px. Escape and the backdrop close it; closing doesn't cancel a running comparison (the row keeps working and the next open shows the result).
- `events.ts`: `design:state` events go to `keys.designReviewRun`; `done`, `failed` and `cancelled` invalidate `keys.designReview(projectId, flowId, screenId)`.
- README: a "Design vs build" section: link a frame from a screen row's ⋯ menu (Copy link to selection in Figma); the compare icon; each comparison uses the designer's Claude tokens and only runs on a click; Claude sees the frame through the designer's own Figma connector (claude.ai, Settings, Connectors) and can only read the screenshot copy and the frame; links and the last comparison are kept in `design/` next to `projects.json`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test`
Expected: PASS.

- [ ] **Step 5: Look at it in the real window**

`pnpm build`, then with a throwaway `FLOW_USER_DATA` holding a made-up project, a flows file, a capture record with one taken screen and a design file linking it: `FLOW_SNAPSHOT=<file>.png FLOW_VIEW=flow FLOW_THEME=dark pnpm start`, again with `light`.
Expected: the linked row shows the compare icon and every row the ⋯ button, in both themes, with nothing clipped; an unlinked row shows nothing else new.

- [ ] **Step 6: Commit**

```bash
git add src/renderer README.md
git commit -m "feat: show Claude's differences from the design as numbered areas on the screenshot"
```

---

## Conflicts with the screenshots plan

- **The shared `claude -p` builder doesn't fit as is.** The screenshots plan says design vs build reuses it, but `readOnlyArgs` always adds `--tools Read,Grep,Glob` and `--strict-mcp-config`, and the review needs `Read` alone and the designer's own connector. This plan reuses `RunClaude`, `runClaude`, `denyRules` and `claudeFailure` and builds its own arguments (Task 4); `claude.ts` is not changed.
- **`fakeClaude` drives the capture tool server** and can't answer a review; the tests use an inline fake `RunClaude`, as `scan.test.ts` does.
- **No ⋯ menu exists there.** This plan adds `Menu` and a `trailing` slot on `ScreenRows`, next to the screenshots plan's camera action and status pill.
- **"In the project list and in the editor":** the project page has no screen rows (its decision 14), so the icon is in the editor only (decision 9).
- **`ImageCanvas` can't scroll to an area;** this plan adds an optional `focus` prop without changing its other props.
