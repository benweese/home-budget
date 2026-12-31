# packages/mocks

The Addams household: the one fictional family for mocks, local seeds, tests and the demo. Gomez is the admin,
Morticia the member, Wednesday and Pugsley the kids. Every name, date and amount is made up.

- Data is typed with `@home-budget/core` types, and `test/addams.test.ts` checks it against the core rules (no
  registry, envelope, schedule or move problems; whole cents; tags that agree with the parts). Keep it passing
  when the data grows.
- Add scenarios here rather than inventing new households in tests elsewhere.
- `test/golden.test.ts` runs each worked example in docs/money-rules.md (one test per MR id). A new rule needs a
  fixture there, or an entry in `NOT_COVERED` with the reason.
- No real values ever: invent new names, merchants and amounts in the same spirit.
- `forecastInput` (with `openingBalanceCents`) is the forecast's input; `test/forecast.golden.test.ts` holds the golden
  90-day series (`test/forecast-golden.ts`).
- `partnerSnapshot()` is what Partner's page reads (as Morticia, or Gomez); it carries four `added` facts on existing entries (the plain demo's "Recent adds" list: none moves a balance; the bank's own lines are never "added"), and `emptySnapshot` drops them; `staleSnapshot`, `emptySnapshot`, `overSnapshot`
  and `lockSnapshot` put it in each state. `test/partner.golden.test.ts` holds one worked example per answer.
- `dashboardSnapshot()` is Partner's snapshot plus the dashboard's facts (`withDashboardFacts`); `tightSnapshot`,
  `badSnapshot` and `unlockedSnapshot` add the verdict and mortgage-window states. `test/dashboard.golden.test.ts`
  holds one worked example per state. The demo clock is `demoNow` (Thu Dec 3); `unlockedNow` is Tue Dec 8.
- `settings.adminPhone` (a made-up 555 number, built from parts) and `settings.tagAliases` seed the `admin_phone` and `tag_aliases`
  rows; `tagVocabulary` is the envelopes' tags plus those spellings (`withTagAliases`). Gomez and Morticia each have an `avatar` key.
- `reconcileSnapshot(scenario)` (`items` | `clean` | `none` | `failed`) is what the Bank page reads at the demo Thursday: five runs with every outcome (live, dry run, failed, off-balance), three pulls each, and an item of
  each kind (two Didn't post, a Drop this?, a Not at bank, an Amount differs). `reconcileRecurring` holds the recurring item behind the manicure, for "Ended". `test/golden.test.ts` has MR-106's worked example.
- `ledgerSnapshot(viewerId)` is what the Lynx Ledger reads: 28 days of history, 90 ahead, a sawtooth balance (about $270 to $4,240)
  that never goes below zero, one small purchase a day, a private gift of Morticia's (redacted for Gomez). Scenarios:
  `redLedgerSnapshot` (a roof repair that goes below zero), `emptyLedgerSnapshot`, `overLedgerSnapshot` (Groceries
  over), `atCushionLedgerSnapshot(snapshot, day)`, `clearLedgerSnapshot` (nothing under the cushion; the web mock's `?mock=clear`, and `red` is its `?mock=red`). `test/ledger.golden.test.ts` holds them; MR-107 to MR-117 are in `golden.test.ts`. Bank seed rows may carry `postedOn` (the bank's posted day): the Friday Graveside Grocer is a line left on Fri Nov 27 that the bank posted Wed Dec 2 (MR-109); the Sunday pharmacy folded into Monday was posted that Monday, so it has no note.
- `showcase.ts` is the public demo's household only (`showcase` in the web mock): the Ledger's lines behind every money page,
  more in the bank, a few extra lines, and the Debts page's plan (`showcaseDebts`: its bank lines are dated from the demo's today). Add a line the demo needs there, not to the fixtures the tests read.
- `follow-today.ts` moves the household by whole weeks (`followDays(realNow)` → days; `shiftPartnerSnapshot`, `shiftDashboardFacts`, `shiftLedgerSnapshot` (the Lynx Ledger's: also the bank's `postedOn` day), `shiftReconcileSnapshot`, `shiftReconcileRecurring`): every date, moment and epoch moves, weekly rules keep their rhythm, monthly and yearly rules and dated settings (`escrow`, the dashboard snapshot's `familyLoanOwed`, a weekly envelope's amounts) stay on the calendar, and an entry for a weekly rule is put on the rule's own day again (a holiday payday sits on the business day before). `test/follow-today.test.ts` audits every date-like field of every fixture state (a new one that doesn't move fails, naming its path) and sweeps three years of weeks on a pinned clock. Keep every entry that stands for a rule's occurrence on a weekly rule (the Ledger's fixture too: its early monthly bills are plain entries).
