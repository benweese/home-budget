# Overnight progress (orchestrator log)
Run started 2026-12-06 03:17Z (Fri night, Central 21:17). Final update: Sunday 2026-12-06 evening (see commit time). The full write-up is handoff.html. State below was read live from GitHub.

| # | Task | Status | PR | Branch |
|---|------|--------|----|--------|
| 1 | Admin unlock/relock single line + admin envelope/note fix on locked lines (MR-140/141, migration 0016) | OPEN, draft; fresh independent review done, findings fixed | #160 | unlock-admin |
| - | e2e tests for unlock (merge before #160) | OPEN, draft | e2e #35 | e2e-unlock-admin |
| - | Missed-run Discord alert (MR-170) | MERGED | #158 | missed-run-alert |
| - | Ledger bar tests + Help-link fix | MERGED | #159 | ledger-bar-tests |
| 2 | Envelope drill-in /envelopes/:id (MR-150) | OPEN, draft; conflicts with main; no fresh independent review yet | #165 | envelope-drill-in |
| 5 | Faster a11y CI: gallery split, nightly full | OPEN, draft; conflicts with main; no fresh independent review yet | #162 | ci-fast-a11y |
| 3 | Money display app-wide (MR-160), removed back/open links, Owed to <lender> setting | OPEN, draft; conflicts with main; fresh independent review done, findings fixed | #167 | money-display |
| - | e2e tests for money display (merge before #167) | OPEN, draft | e2e #36 | e2e-money-display |
| 6 | Fresh review of editor PRs + fixes (privacy leak, #148 cap order, #133 overlap guard, casts, docs) | OPEN, draft; no fresh independent review yet | #166 | editor-review-fixes |
| 11 | Design research doc | OPEN, draft | #168 | design-research |
| 12 | Reorder lines within a Ledger day (MR-155, migration 0017, chained from 0015) | OPEN, draft; fresh independent review done, findings fixed | #174 | ledger-reorder |
| 13 | Find and fix: Ledger search + bulk envelope fix (MR-180, no migration), stacked on #160 | OPEN, draft; no fresh independent review yet | #181 | ledger-bulk-edit |
| 11b | Redesign Aliases (#175), Money movements (#176) | other thread, MERGED | #175, #176 | |
| 11b | Redesign Settings (#177), Recurring (#183) | other thread, OPEN | #177, #183 | |
| 4 | Widgets: grid, resize, hide/add (migration 0015) | other thread, MERGED | #173 | |
| - | Recurring: same name on different days, new kinds (migration 0014) | other thread, MERGED | #172 | |
| - | Bank redirect status/host + retry (worker fix) | other thread, OPEN | #182 | |
| 14 | General polish | waits for design research + Redesign thread | | |
| - | Bulk alias merge | waits for the Aliases redesign (#175 merged, so it can start) | | |

Merge order notes: e2e #35 before #160, e2e #36 before #167 (both pass against the old and the new app). Migration chain on main: 0010, 0014, 0015, plus a dangling `0016_drift` journal entry (no SQL, no snapshot; from #173). #160 replaces it with `0016_entries_unlocked`; #174 is `0017_entries_sort_order`, chained from 0015, leaving the drift entry out. Whichever of #160/#174 merges later re-points its snapshot prevId and folds in the other's column. Deploy order: apply migrations BEFORE the Worker. #181 is stacked on #160: merge #160 first, then merge main into it. #165 adopts <Money> after #167 merges. #162, #165 and #167 need main merged in first.
