# 0028. Gridstack for the dashboard grid: drag to move and resize, loaded only while editing

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

The dashboard's cards could be reordered and given a width (ADR 0023, MR-120), but only as a flow: a card had no place of its
own, no height, and the page showed a plain list of bars. The owner asked for a better editor: add, remove, resize, move, a
cleaner look "like Gridstack". Insights, flags and the inbox are becoming dashboard widgets, so the grid also needs a clean
widget registry. WCAG 2.2 SC 2.5.7 (Dragging Movements) still has to pass with no exemption: every drag needs a single-pointer
or keyboard alternative on the same screen.

## Decision

- **Use the `gridstack` library** (MIT, no dependencies, 14.1.1, pinned exactly in `apps/web` only). It does the pointer work
  (drag, corner resize, collision, gravity); it never decides what a layout is.
- **Gridstack's output is untrusted input.** Whatever it reports after a drag goes through core's `adoptGrid`, which clamps every
  card to its widget's least and most, resolves overlaps (the card that moved wins) and compacts, and only that is shown and
  saved. The layout model is pure and tested in `packages/core` (`dashboard-grid.ts`, `dashboard-widgets.ts`); the buttons,
  Shift with an arrow, Add, Hide and Undo are the same functions, so the picture and the model cannot drift.
- **Buttons next to the drag (SC 2.5.7, no exemption).** In edit mode on a wide screen the toolbar for the picked card has
  Move left, right, up and down, a Width select, Shorter and Taller, and Hide; "Hidden cards" (first called "Add a widget") lists what is hidden. Shift with
  an arrow on a card moves it too. Each says what it did in a `role="status"` line.
- **Static outside edit mode.** The page draws a CSS grid from the stored places (`--dash-col`, `--dash-row`, `--dash-span`,
  `--dash-rows`) with no script positioning anything. The library is a dynamic import (`import("gridstack")`, its own chunk)
  that starts only when "Edit dashboard" is pressed on a wide screen; the public demo and every phone load nothing extra.
- **A phone keeps its own layout and its own buttons** (one column, Move up, Move down, Hide). No touch drag: it would fight
  the page's scroll, and the buttons already do everything.
- **Preact and the library share the DOM by a rule:** Preact renders each grid item once, in a fixed order, with static
  attributes; after that the library owns each item's position and size and Preact never re-orders them. Add and remove are
  synced through `sync()` and `draw()` in `grid-binding.ts`, driven by the controller. A card that needs more rows than it has
  (large text) is drawn taller than it is stored, so a card never clips.
- **No `gridstack.css`.** The page's own stylesheet places the items (`.dash-edit-grid`), draws the handles from our tokens
  (a name tab, a 44px corner, the brand outline, system colours in forced colours) and nothing animates (`animate: false`).
- **Stored format, additive, no migration.** A wide layout entry gains optional `x`, `y` (column, row) and `h` (rows) beside
  `span`; an entry without them is read as the old flow, so no saved layout is lost (MR-120). The column is JSON text already.

## Findings

- **CSP** (`style-src 'self'`, no `unsafe-inline`): gridstack writes positions and sizes only through the CSSOM
  (custom properties such as `--gs-x`, `--gs-w`, `--gs-cell-height`, and `width` and `height` as `calc()` of them) and adds
  classes and `gs-*` attributes. With its
  `styleInHead` left off it inserts **no `<style>` element**; with the page's own stylesheet it needs none. Checked in Chromium
  against the production policy: zero `<style>` elements in the document once the editor is open, and no `securitypolicyviolation` events after a
  drag and a resize (`scripts/app-a11y.mjs`, "a card dragged and its corner dragged on the wide grid").
- **Bundle:** the library is its own lazy chunk, 97.5 kB raw, **27.6 kB gzip**, loaded only when editing starts on a wide
  screen. The main bundle grew 19.6 kB raw, 6.5 kB gzip, for the grid model, the registry, the edit controls and the
  gallery states (main was 857.7 kB, 262.2 kB gzip); the CSS grew 5.0 kB raw, 0.8 kB gzip.
- **Audit:** `npm audit --omit=dev`: 0 vulnerabilities. Licence MIT, no dependencies.
- **Preact 11:** no flicker, lost focus or stale props in the component and real-Chromium tests (a trusted mouse drag and a
  corner drag, saved layout checked). Focus is set explicitly after a drag (the library cancels the mouse-down that would have
  focused the card's button).
- **Zoom and 320px:** the grid is wide screens only (from 56rem), so a window made narrow by zoom (200% halves its CSS width,
  300% takes a third) and 320px are the phone layout when under 56rem, which has no library and no sideways scroll. Zoom never
  makes five cramped columns: five need 90rem of page, and zoom only shrinks the rem count.

## Consequences

- One more dependency to keep up to date. If the library ever breaks on a browser, `EditGrid` falls back to the page's own CSS
  grid with the same buttons ("Couldn't load the drag editor", Try again), so editing never depends on it.
- Gridstack has no keyboard story of its own; ours (buttons, Shift and arrows) is the only one, by design.
- Unverified: WebKit (CI runs Chromium only); a touch drag on iPad is not designed for, and the buttons are the way there.
- A later widget (flags, inbox, insights) is one row in core's widget table and one view in the web registry.

## Update: five columns on a wide desktop

- **Columns:** the grid is three columns from 56rem and five from 90rem of page (the page's own rem, so larger text counts as a
  narrower window). The page says which in `data-columns`, the CSS follows it, and the library is started with `column` set to it
  (`EditGrid` is keyed by the number, so crossing 90rem while editing starts it again). A phone, and a window zoom has made narrower
  than 56rem, stay one column with the phone's own layout; zoom never makes five cramped columns.
- **Stored format, still additive, still no migration:** a wide entry gains an optional `cols` (5; none means 3, which is what every
  layout saved before is). All the cards of a list agree. A layout is drawn as saved on the columns it was made on and on the other
  number by core's `mapColumns` (each card keeps its share of the row, rounded; rows and heights are kept; a collision is pushed
  down and settled), so looking never writes and nothing already saved changes meaning. Only an edit saves, and it saves what the
  person was looking at. The card widths (`cols5` beside `cols` in the widget table) are chosen so the three-column usual row
  (1, 1, 1) and the five-column one (2, 1, 2) are each other's mapping.
- **Not chosen:** a separate stored layout per column count (react-grid-layout's breakpoints): two more things to keep in step for
  every person, for a screen size most people cross rarely; and a 60-column fine grid, which would have turned every stored width
  into a different number.
