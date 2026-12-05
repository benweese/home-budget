# Lynx Ledger overnight progress log

Final state at handoff. Open `handoff-lynx-ledger.html` in a browser for the full picture (diagrams, screenshots, videos, try-it steps, questions, what was skipped). Assets are in `handoff-lynx-ledger/`.

Merge order (stack marked): e2e PR 21 first, then PR 94 and PR 92 (independent), then the stack PR 91, PR 96 (stacked on 91), PR 97 (stacked on 96, the last, depth 3), then the e2e ledger PR (stacked on e2e 21), then one follow-up each to remove the temporary e2e gates. All are draft PRs. Squash merge only; after each stack merge, merge main into the next branch first.

| # | Task | Status | Branch | PR | Next step |
|---|---|---|---|---|---|
| 1 | e2e: tests follow the new menu and login | PR open (draft), works with old and new UI | see PR | https://github.com/benweese/home-budget-e2e/pull/21 | Owner merges first |
| 2 | Shared envelope cards collapse on a phone (+ core `openCents`) | PR open (draft), CI green. Independent | ledger/envelope-collapse | https://github.com/benweese/home-budget/pull/94 | Owner merges |
| 3 | One hamburger menu and one login button | PR open (draft). Independent; e2e check red until e2e 21 merges | ledger/page-menu | https://github.com/benweese/home-budget/pull/92 | Owner merges after e2e 21 |
| 4 | Lynx Ledger view model (core) | PR open (draft), CI green. Independent from main | ledger/core-view | https://github.com/benweese/home-budget/pull/91 | Owner merges |
| 5 | Lynx Ledger page and Add a transaction | PR open (draft). Stacked on 91 | ledger/page | https://github.com/benweese/home-budget/pull/96 | Merge main into the branch after 91, then merge |
| 6 | Edit, make private, remove | PR open (draft). Stacked on 96 (depth 3) | ledger/edit | https://github.com/benweese/home-budget/pull/97 | Merge main into the branch after 96, then merge |
| 7 | e2e: Lynx Ledger flows (gated) | PR open (draft). Stacked on e2e 21 | see PR | https://github.com/benweese/home-budget-e2e/pull/22 | Owner merges after the ledger is in the app under test |
| 8 | Page follow-up after 94 merges: the ledger's envelope card passes `titleId` and the money-only `openText`, and drops its own heading | Not started (one line, in the handoff under "Things I noticed") | – | – | Ask before starting |
| 9 | Handoff page (this branch) | done: `handoff-lynx-ledger.html`, `handoff-lynx-ledger/`, this file | handoff/overnight | – (no PR, never merge) | Owner reads it |

Update: the owner asked about posted-by-hand balances; today never holds posted amounts, so PR 97 now adds a words-only "Posted Wed Dec 2" note when the bank posted an entry on another day than it sits on. Answered: the owner wants card lines on the bank's posted day; PR 98 (reconcile/posted-day-placement, independent from main) makes it so.

Not built: the Worker ledger endpoint (D1 and server-side Private redaction; the API source says the ledger isn't connected yet), the bank-balance match for the day lock, the 40px avatar token, week-range text in the collapsed Open line, hiding the menu entry in the API build, WebKit and iPhone e2e, and the by-hand device passes. Details and reasons are on the handoff page.

Screenshot and video scripts were run from the scratchpad, not committed. The screenshots come from a throwaway build merging 97, 92 and 94, never pushed.


## Final state (2026-12-05)

Merged: home-budget 91, 94, 92, 96, 97, 98, 101; home-budget-e2e 21, 22. Open and green: home-budget 112 (the Ledger demo follows today's date; two early monthly bills in the Ledger fixture became plain entries so the shift can move them) and home-budget-e2e 23 (removes the Ledger gates: all 90 Ledger tests pass on desktop and phone against main). Still not built: the Worker ledger endpoint (must map `postedOn` to the entry facts), the day-lock bank match, the 40px avatar token, WebKit e2e and the by-hand device passes. Known flaky tests in `menu-session.test.tsx` (timing; two different tests failed once each in CI, one on main and one on PR 96).
