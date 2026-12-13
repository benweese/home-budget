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
- Undo of a delete makes the row again as a new row with the same details; the archived original stays archived (there is no
  restore route).
- Accessibility: no timer (a notice stays until it is dismissed, so a keyboard or screen-reader user is never
  rushed: WCAG 2.2.1 and 2.2.3), no animation, a polite `role=status` host, Undo and Dismiss native buttons of 44px or more
  with visible words, the host's height reserved in the page's bottom padding and scroll padding so it covers nothing, at most
  three held (the oldest goes first).

## Consequences

- Pages keep their own status line (focus still moves to it); the notice is in addition, so a screen reader may read both.
- A notice is reached by tabbing from the page (it sits just before the tab bar in the order); there is no shortcut to it yet.
