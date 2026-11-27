# Redesign the window ("Studio")

## Why

The window looks like a generic template. Before more features go in, it should look polished and professional for the designers who use it. The developer reviewed two directions on the design canvas and chose **B, "Studio"**, with both a dark and a light theme.

Design canvas (source of truth for the look): https://claude.ai/artifact/RPzrnzs3mHLfhYFcnrEZdJ. Direction A on it is for reference only.

## Goals

- Restyle every screen that exists today to direction B: the layout and sidebar, the update status, Setup, the project page (settings, login, flows), the project form and the flow editor.
- Dark, light and System themes. System follows macOS, and it is the default.
- Inter as the only font.
- The screens column scales to 100+ screens: a count, a pages/states split and a size bar, never one mark per screen.

## Non-goals

These features are designed on the canvas, but their logic isn't built yet. Their screens come when the features do:

- environments (several environment cards, branches);
- stack tags;
- Refresh;
- possible duplicates;
- hidden flows;
- per-environment availability.

Until then, the project page shows **one** environment card for the project's single test address.

## Anti-goals

- No licensed font anywhere. Neue Haas Grotesk from the Infinum design system is out. The Infinum colours stay.
- No behavior or copy change beyond the few new controls below. Every existing test keeps passing. Tests that look elements up by role and text may change only where the canvas changes a label.
- No loosening of the security rules, beyond one CSP line for the font (below).

## Constraints

- The font ships inside the app: `@fontsource-variable/inter@5.3.0` (OFL-1.1, published 2026-07-19, no install scripts), bundled by Vite.
- The built window's CSP gains **`font-src 'self'`**. Without it, `default-src 'none'` blocks the bundled font. The window can still load only its own files. `vite/csp.ts` and its tests change to match: the policy stays exact, with one more directive.
- The repo is public, so no project data goes in, and the canvas's example data (js-nlbl and so on) stays on the canvas.

## Design

### Theme

- Colour tokens are CSS variables in `src/renderer/styles.css`, one set per theme, copied from the canvas palettes (`StudioDark.dc.html`, the `t` objects for dark and light). Tailwind 4's `@theme` maps them to utilities such as `bg-page`, `bg-panel`, `text-muted`, `border-line` and the status pill colours.
- The theme is a `data-theme="dark|light"` attribute on `<html>`. "System" sets it from `prefers-color-scheme` and follows changes live.
- The choice is kept in `localStorage` (`flow-theme`) as a convenience. If storage is unavailable, the app falls back to System.
- The switch is the Dark / Light / System control at the bottom of the sidebar, as on the canvas.
- The accent is Infinum red `#d82828`, used for the primary button, the logo tile and the current project.
- Environment colours: the light theme uses the deeper set from the canvas, so text stays readable on white.

### Shared parts (`src/renderer/ui/`)

Restyled to the canvas:

- `Button`: a red pill for primary, an outlined pill for secondary, and a quiet text button for ghost and link.
- `Card` becomes a rounded panel.
- `Field`, `TextInput` and `Select`: rounded, 42px fields.
- `Notice`.

New parts:

- `Pill`: status and login pills, with tones ok, info, warn, bad and neutral.
- `Segmented`: a pill switch, used for the theme, the login setting, Page/State and the screen filter.
- `Icon`: the inline line icons the canvas uses, at a 1.3–1.4 stroke (search, edit, trash, plus, chevrons, folder, close, check, camera). Icons for features that aren't built yet come with those features.

### Screens

- **Layout (`app/`):**
  - The sidebar carries the logo tile, "Flow Photographer" and the version, with "up to date" or the update state.
  - Below that: project search (filters the list as you type), the project list, Add project, Setup with its ready count, and the theme switch.
  - The project list shows an initial tile, the name, a meta line and a login dot.
  - The top bar goes away. The update status and "Update and restart" move into the sidebar header.
- **Setup:**
  - a progress ring with "N/M" and the same lead text as today;
  - "Check again";
  - one row per check, with a ✓ or ✕ badge, the detail line and the fix line;
  - Install as a small red pill.
- **Project page:**
  - **Header:** the project name, the repo path, then Edit project and the primary action.
  - **Primary action:** Refresh is not built yet, so this is "Scan project" or "Scan again", with the same behavior as today.
  - **Environment card:** one card for the test address. It shows the login pill, the address, and the login actions from today's login card: Log in, I'm logged in, Cancel, Check again, Log out.
  - **Flows panel:**
    - the table: flow (initial tile, name, path), Starts pill, Screens (count, split, bar), Status pill, and Edit and Delete;
    - a legend for pages and states;
    - scan progress with Cancel in the panel header;
    - "Add flow".
    - Today's expandable details (the login select and the screens list) move into the flow editor, so a row opens the editor.
  - **Login select:** today it sits on each expanded flow row. It now lives only in the flow editor.
- **Flow editor:**
  - **Top bar:** the breadcrumb, an unsaved-changes dot, then Cancel and Save flow.
  - **Details panel:** name, start path, and the login setting as a three-way switch.
  - **Screens panel:** the count line, a filter box and All/Pages/States, then one row per screen with the number, a kind dot, the name, a Page/State switch, ↑ ↓ and delete.
  - **Add screen** button.
  - **Side panel:** "Found by" (scan or added by you), and Delete.
  - **Filtering is view-only:** saving always sends every screen.
  - **Drag-and-drop:** not built. Reordering is with ↑ ↓, and the drag handle comes with drag-and-drop. (The first build drew the handle; a review removed it, because it promised something the app doesn't do.)
- **Project form:**
  - the canvas's three panels: Basics, Code and design, Screenshots;
  - folder fields with Choose… and a clear button;
  - errors under each field;
  - Cancel, Save project, and Delete project when editing.

### Tests

- The existing Vitest and node tests keep passing. Where a label changes, the test changes with it. Every changed label is listed in the plan.
- **New tests:**
  - the theme switch sets `data-theme` and remembers the choice, and System follows the media query;
  - the project search filters the list;
  - the flow editor filter hides rows but saves every screen;
  - the screens summary text for a flow (for example "41 screens", "22 pages · 19 states");
  - the CSP check accepts exactly the new policy.

## Left to the builder

- Exact Tailwind class names and how tokens are named, as long as they follow the canvas values.
- How the icons are drawn and named.
- Small spacing differences from the canvas where the real content needs them.
