# 0023. Moving by drag and by key: a shortcut, never the only way

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

On the Lynx Ledger a transaction is on the wrong day often enough (a charge that cleared a day later, a plan that
slipped) that opening the form and typing a date is slow when five days sit side by side. Dragging a transaction onto
another day is the natural gesture. The accessibility rules said "no drag", and WCAG 2.2 SC 2.5.7 only allows dragging
where the same thing can be done with a single pointer press. A customizable dashboard (rearranging cards) will want the
same gesture.

## Decision

- A drag is allowed as a **shortcut only**. Every move has two other ways: select the item and press Shift with the left
  or right arrow, and (on the Ledger) the edit form's day field, which already existed.
- The mechanism is one small module, `apps/web/src/move/drag-move.ts`: the held and hovered ids as signals, the
  attributes for a handle and a place (HTML5 drag and drop, no library), and the key and neighbour helpers. It knows
  nothing about transactions, so the dashboard can reuse it.
- What a move means stays out of it. On the Ledger a move is an edit that changes only the day: core's `ledgerMoveCheck`
  runs the edit form's own check (`ledgerEditCheck`), so a move and a form can't drift, and the write, the Undo and the
  server's checks are the edit's. No Worker change.
- The drop sign is a static outline. A move is said in words on the status line, with Undo, and a refusal says why.
- While an edit form is open, nothing is draggable and the keys say to close it: the form holds typed values that a move
  would leave stale.

## Consequences

- HTML5 drag and drop works with a mouse and, on iPadOS, with a long press; a phone shows one day at a time, so there the
  keys and the form are the way. A touch drag built on pointer events is a later choice, not needed for the rule.
- Unverified: whether Firefox starts a drag from a draggable list item whose child is a button (CI runs Chromium only). If it doesn't, drag is dead there and the keys and the form remain; the alternatives are why that is acceptable.
- Shift with an arrow is not guaranteed under every screen reader's browse mode (NVDA, JAWS may take it first). The edit form's day field is the alternative that always works; it is named in the line under the day buttons.
- A page that adopts the mover owes the same two alternatives.
- The dashboard adopted it (MR-120) for its cards: a "Customize the dashboard" switch (first "Rearrange the cards") shows a bar over each card, which is the drag handle and holds Move up and Move down buttons, so the always-available alternative is a native button (Shift with the up or down arrow on a button is the shortcut, `stepOfKey(event, "vertical")`). Nothing is draggable until the switch is on, so a page that doesn't rearrange is unchanged. The layout (order, width, hidden cards, what a card shows; one for a wide screen and one for a phone) is a per-person column on `people`, saved one screen at a time by its own small route that touches only the caller's row.
- The dashboard grid later moved to a drag editor with the same rule (buttons next to every drag): [ADR 0028](./0028-gridstack-for-the-dashboard-grid).
