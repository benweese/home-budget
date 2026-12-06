# Overnight progress (orchestrator log)
Run started 2026-12-06 03:17Z (Fri night, Central 21:17). Last update: see commit time.

| # | Task | Status | PR | Branch |
|---|------|--------|----|--------|
| 1 | Admin unlock/relock single line + admin envelope/note fix on locked lines (MR-140/141, migration 0011) | built, reviewed, fixes in; draft | #160 | unlock-admin |
| - | Missed-run Discord alert (MR-170) | MERGED by Ben | #158 | missed-run-alert |
| - | #153 tests + Help-link fix | MERGED by Ben | #159 | ledger-bar-tests |
| 2 | Envelope drill-in /envelopes/:id (MR-150) | built; draft | #165 | envelope-drill-in |
| 5 | Faster a11y CI: gallery split, concurrency, nightly full; stacked on other thread's #164 | built; draft, stacked on #164 | #162 | ci-fast-a11y |
| 3 | Money display app-wide (MR-160), removed back/open links, Owed to <lender> setting | built; draft | #167 | money-display |
| 6 | Fresh review of editor PRs + fixes (privacy leak in aliases/money-movements recent lines, #148 cap order, #133 overlap guard, casts, docs) | built; draft | #166 | editor-review-fixes |
| 11 | Design research doc | next | | |
| 11b | Redesign Aliases, Money movements, Recurring, Settings | after research | | |
| 14 | General polish | after research | | |
| 12 | Reorder lines within a Ledger day (migration 0012) | next | | |
| 4 | Widgets: 3-col grid, resize, hide/add, phone vs desktop | later | | |
| - | Search + bulk edit; recurring not-a-duplicate + types; bulk alias merge | later | | |

Merge order notes: #160 vs #161 both add a migration (0011 vs 0010): second merger re-points snapshot prevId (see #160 body). #167 and #165 both touch money display: adopt <Money> in #165 after #167 merges. #162 is stacked on #164.
