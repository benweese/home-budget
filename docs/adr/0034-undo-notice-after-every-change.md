# 0034. An Undo notice after every edit and delete

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Some pages already had an Undo (Recently added, the Lynx Ledger, Find and fix, flags, fund corrections). Most of the
editing pages (tags, cards, aliases, recurring items, money movements, envelopes, savings plans, Account) said "Saved." or
"Removed." and left no way back.

## Decision

- One notice host (`apps/web/src/toast/`), always on the page above the phone tab bar, and a pure core module
  (`change-toast.ts`) that holds the words and the state: offered, can't be undone, undoing, undone, failed.
- A change is announced with `announceChange(kind, subject, undo)`; `undo` is a function that makes the inverse call with the
  existing API (no new route, no migration, no soft delete), or `{ cant }` with the reason. A notice that can't be undone says
  "It can't be undone." and why; it never offers a button that does nothing.
- Undo of a save puts the old fields back, and only while those fields still read as the save left them (a row with a
  version is guarded by it; a row without one is read again and compared). A changed row says so and writes nothing.
- A guarded Undo is atomic only where the server checks a version or answers `stale` for the write (envelopes, tags, cards,
  recurring items). Everywhere else the Undo is read, compare, write, and a change made in the gap between the read and the
  write is not seen and would be written over: aliases, money movements, the Ledger's alias offer, a flag's mark, savings plans,
  Account name and picture. A move between envelopes compares the week and both envelopes' amounts first; after that only the
  server's own "enough left" check guards it. The compare removes the usual case (a change made minutes ago); it does not
  remove the race. The notice says "was changed again since" only for what the compare saw.
- Undo of a delete makes the row again as a new row with the same details; the archived original stays archived (there is no
  restore route). Limits that follow: the new row has a new id and no edit history of its own (the audit trail shows the removal
  and the new row, not one row coming back); if someone has taken the same Match meanwhile, the server refuses the new row and
  the notice says so; the new row is saved plainly, so an alias does not apply itself to earlier entries again. Nothing else in
  the schema points at an alias or money movement by id (entries are matched by their words), so nothing is left pointing at the
  archived row. A recurring item with entries tied to it has no Undo for that reason.
- Accessibility: no timer (a notice stays until it is dismissed, so a keyboard or screen-reader user is never
  rushed: WCAG 2.2.1 and 2.2.3), no animation, a polite `role=status` host, Undo and Dismiss native buttons of 44px or more
  with visible words, the host's height reserved in the page's bottom padding and scroll padding so it covers nothing, at most
  three held (the oldest goes first).

## Consequences

- Pages keep their own status line (focus still moves to it); the notice is in addition, so a screen reader may read both.
- A notice is reached by tabbing from the page (it sits just before the tab bar in the order); there is no shortcut to it yet.
