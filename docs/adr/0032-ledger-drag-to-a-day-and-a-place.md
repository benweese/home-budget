# 0032. Ledger: drag a line to a day and a place, with Move to a day

- **Status:** Accepted
- **Date:** 2026-12-12

## Context

The dashboard grid got a drag editor (ADR 0028, the `gridstack` library) and the owner asked for the same feel on the Lynx
Ledger. The Ledger already had three moves (ADR 0023 and 0025): drag a whole line onto another day (it lands at the end),
Shift with an arrow, and, in "Reorder lines", a handle that reorders inside one day with Move up and Move down. What was
missing: one gesture that takes a line to **a day and a place in it**, a marker that shows where it will land, and a button
way to say "this day, this place" without stepping a line through five days. WCAG 2.2 SC 2.5.7 still has to pass with no
exemption.

## Decision

- **Gridstack-style, not the `gridstack` library.** The library places rectangles on a 2D grid with sizes, gravity and
  collisions. A Ledger day is an ordered list inside a column, a line has no size, and what a drop means (a day move, then a
  place) is decided by core and written through the Ledger's own saves. The library would only add a second hit-testing layer
  and ~28 kB for what the existing pointer handle (`pointerHandleProps`, capture and a hit test on each move) already does.
  The feel comes from the same ingredients: a handle, a held outline, an outline on the line it will take the place of, drop
  on a day for its end, nothing animated.
- **One module, extended.** The reorder handle drags across days when more than one day is on screen (a wide screen at
  normal text size); the hit test reads the page (`data-reorder-*`, `data-ledger-*`), so a hidden day is never a target and a
  phone or 300% zoom has no cross-day drag at all.
- **Core decides.** `ledgerOrderTo`, `ledgerPlaceForm` and `ledgerPlaceCheck` (`packages/core/src/ledger-place.ts`) are pure and
  tested; they add no rule. A move to another day is the existing `ledgerMoveCheck` (the edit's checks and write), the place
  is the existing reorder (display only, MR-155). The page does the two writes in order and says one sentence.
- **The button way is a form, not a longer list of buttons.** **Move to a day** opens a small group under the line: Day and
  Place in the day (native selects), Move, Cancel. It is on every bar, on every screen, so a phone, a screen reader and a
  keyboard have the whole move without a drag.
- **Reorder mode stays the home.** Everything lives behind "Reorder lines" (ADR 0025), so the plain Ledger is unchanged and
  the line row (`EntryButton`) only gains a wrapper's attributes; the bar is where the new button sits.

## Consequences

- No new dependency, no migration, no Worker change.
- Two writes for a place on another day. If the second fails the line is on its new day at the end and the status line says
  the order wasn't saved; the first write's Undo is replaced by that message (a known limit: the form can move it back).
- A day's planned occurrences with no row trail once the day is ordered, so a place counted with them first reads
  one off until the day has an order; the words say the place the line really holds.
- Unverified: a touch drag on a tablet in landscape (the handle uses pointer events and `touch-action: none`, but CI runs
  Chromium; WebKit runs for the e2e project). The form is the way there.
