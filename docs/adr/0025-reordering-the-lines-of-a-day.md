# 0025. Reordering the lines of a day: one saved order for the household, display only

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

A Ledger day lists its lines in one fixed order (money in first, then as stored). The household wants a day's lines in the
order they think of them: the rent above the coffee, the two grocery runs side by side. The dashboard already lets each
person rearrange the cards, saved per person (ADR 0023). A Ledger line is shared by everyone, so a per-person order would
mean two people looking at "the same day" and seeing different lists when they talk about it.

## Decision

- **One order for the household.** It is a nullable `sort_order` on the entry (0 to 999, migration 0017), read by core's
  `orderWithin`: lines that have a place come first by place, the rest follow in the usual order. No place at all is the
  usual order, so nothing has to be backfilled and a new line lands after the placed ones.
- **Display only** (MR-155). No balance, total, lock, forecast or envelope reads the place, and writing it does not touch the
  line's `updated_at`, so a reorder is never a change to the money and cannot make a line look edited.
- **Which lines move.** Every line with a row whose description the viewer can read, a Posted and locked one too (only the
  order it is drawn in changes). Another person's Private line and a planned occurrence without a row stay where they are:
  the lines that can move fill the places the movable lines held. A planned occurrence has no row to keep a place on, so a
  day in its own order draws it after the placed lines.
- **The write is guarded.** The request carries what the page drew (`expected`); the check runs in core on the viewer's own
  snapshot, in the app and on the server, and a day that changed since is `stale` (the page reads it again and says so).
  The save is one D1 batch: the request row first, under a guard that every line still holds its read place and none was
  archived, then the per-line updates, each conditioned on that request row. A repeated request id answers the same and
  writes once; a request id used for another kind of write is a 409. The audit line says only that a day was reordered.
- **Never the only way** (WCAG 2.2 SC 2.5.7 and 2.1.1, ADR 0023). "Reorder lines" is a switch on the page; while it is on
  each line has a bar with a 44px handle (pointer events, so a finger drags it; `touch-action: none`), its place ("2 of 5"),
  and native **Move up** and **Move down** buttons. Shift with the up or down arrow does the same from the line or from
  either button. A move says "Moved X up. It is now 2 of 5." in the page's polite live region, focus stays on the button or
  line that was used, and nothing is animated. Each day offers **Back to the usual order** (unavailable, with its reason,
  when it already is).
- **Pointer events, not HTML5 drag, for this handle.** HTML5 drag and drop does not start on a phone. `pointerHandleProps`
  in the shared mover follows the pointer itself (capture, a hit test on each move, drop on release, nothing on cancel). While
  reordering is on, a whole line is not draggable to another day (moving to another day still works by Shift with the left or
  right arrow and by the edit form), so the two drags never fight over one gesture.
- **A read can't undo a save.** The controller shows a move at once and saves behind it, one write at a time, with the same
  counters as the dashboard's cards: a read that is answered while a save is out is laid over with the places the saves have
  reached, and reads wait for a save in flight. A failed or stale save puts the page back to what the server last said, says
  so on the status line and in the live region, drops the saves queued behind it and reads the day again.
- Moving a line to another day (an edit or a pull that changes its date) clears its place: it starts at the end of the new
  day, in the usual order.

## Consequences

- One shared order means one person's tidying shows for the other. That is the point (the day reads the same to both), and
  Back to the usual order undoes it for both.
- The place is a plain integer per line, so a day with more than 200 lines refuses to be reordered (in words) rather than
  growing the request without bound. No real day comes close.
- The migration is hand-written (a nullable column with a CHECK, `ALTER TABLE`), and its journal time sits after the other open
  migrations'. It is number 17, the highest, because drizzle takes the highest name as the latest and several migration PRs are open
  at once (0015 is the dashboard widgets, already on `main`; 0016 is `entries.unlocked`, renumbered from 0011; this one adds
  `entries.sort_order`), each with a snapshot that chains to the last one on `main`. They can't all be right at the moment they are
  written: **whichever of them merges later must (a) re-point its snapshot's `prevId` at the id of the snapshot before it in the
  journal, and (b) fold the earlier one's new column into its own snapshot** (otherwise the next `db:generate` would try to add
  that column again). `apps/worker/scripts/migrations-chain.test.ts` fails until both are done.
- **Deploy order:** the Worker selects `entries.sort_order` (`api/load.ts` reads every `entries` column), so apply migration 0017 to
  the real D1 BEFORE the Worker that has it goes live. Old code ignores the column, so the other order breaks every read.
- Unverified: Shift with the up or down arrow under every screen reader's browse mode. The Move up and Move down buttons are
  the alternative that always works.
