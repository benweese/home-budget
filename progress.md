# Overnight progress (orchestrator log)
Run started 2026-12-06 03:17Z (Fri night, Central 21:17). Last update: see commit time. The full write-up is handoff.html.

| # | Task | Status | PR | Branch |
|---|------|--------|----|--------|
| 1 | Admin unlock/relock single line + admin envelope/note fix on locked lines (MR-140/141, migration 0011) | built, reviewed, fixes in; draft | #160 | unlock-admin |
| - | e2e tests for unlock (merge before #160) | draft | e2e #35 | e2e-unlock-admin |
| - | Missed-run Discord alert (MR-170) | MERGED | #158 | missed-run-alert |
| - | Ledger bar tests + Help-link fix | MERGED | #159 | ledger-bar-tests |
| 2 | Envelope drill-in /envelopes/:id (MR-150) | built; draft; conflicts with main | #165 | envelope-drill-in |
| 5 | Faster a11y CI: gallery split, nightly full; was stacked on #164 (merged), now targets main; conflicts with main | built; draft | #162 | ci-fast-a11y |
| 3 | Money display app-wide (MR-160), removed back/open links, Owed to <lender> setting | built; draft | #167 | money-display |
| - | e2e tests for money display (merge before #167) | draft | e2e #36 | e2e-money-display |
| 6 | Fresh review of editor PRs + fixes (privacy leak, #148 cap order, #133 overlap guard, casts, docs) | built; draft | #166 | editor-review-fixes |
| 11 | Design research doc | built; draft | #168 | design-research |
| 12 | Reorder lines within a Ledger day (MR-155, migration 0012) | built; draft | #174 | ledger-reorder |
| 13 | Search + bulk edit on the Ledger (stacked on #160) | in progress, no PR yet | | ledger-bulk-edit |
| 11b | Redesign Aliases, Money movements, Recurring, Settings | other thread | #175, #176, #177 | |
| 4 | Widgets: grid, resize, hide/add (migration 0013) | other thread | #173 | |
| - | Recurring: same name on different days, new kinds (migration 0014) | other thread | #172 | |
| 14 | General polish | waits for design research + Redesign thread | | |
| - | Bulk alias merge | waits for the Aliases redesign | | |

Merge order notes: e2e #35 before #160, e2e #36 before #167. Migration chain 0010 (merged) -> 0011 (#160) -> 0012 (#174) -> 0013 (#173) -> 0014 (#172): each later one re-points its snapshot prevId and folds in the earlier columns. #165 adopts <Money> after #167 merges. #162 and #165 need main merged in first.
