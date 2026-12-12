# Overnight 6 progress

Started 2026-12-12 06:25Z. Tracks: A (worker/bots), B (web). Last updated 2026-12-12 23:50Z.
The readable summary is `handoff.html` in this folder (open it in a browser; images in `img/`, recordings in `video/`).

PR base is `main` unless noted. "e2e" is benweese/home-budget-e2e.

| # | Task | Status | PR | Branch | Next |
|---|------|--------|----|--------|------|
| 1 | Bug reporter (menu + Discord /bug) | open, not a draft, clean; e2e already merged | https://github.com/benweese/home-budget/pull/275 (e2e https://github.com/benweese/home-budget-e2e/pull/63 merged) | feat/bug-reporter | owner sets BUG_REPORT_TOKEN and BUG_REPORT_REPO, then merge |
| 2 | Merchant cleanup wizard | open, draft | https://github.com/benweese/home-budget/pull/271 (e2e https://github.com/benweese/home-budget-e2e/pull/62, draft) | feat/merchant-cleanup-wizard | owner question: rename-only apply?; decide the 271/e2e 62 order |
| 3 | Bob tools: Insights, flags, explain flag | open, draft | https://github.com/benweese/home-budget/pull/285 (e2e https://github.com/benweese/home-budget-e2e/pull/72, draft) | feat/bob-insight-flag-tools | merge app first, then e2e; MR-260/261 clash check |
| 4 | Ledger drag + Move to a day | open, draft, clean | https://github.com/benweese/home-budget/pull/288 (e2e https://github.com/benweese/home-budget-e2e/pull/71, draft) | feat/ledger-drag-grid | merge after #281; owner question on MR-155 wording |
| 5 | Avatar colour/icon/upload | in progress: core palette + Worker route (migration 0038) pushed; web page not built | no PR yet | feat/avatar-colour-icon-upload | web page, tests, PR |
| 6 | Undo last reconcile + activity | open, draft | https://github.com/benweese/home-budget/pull/280 (e2e https://github.com/benweese/home-budget-e2e/pull/66, draft) | feat/undo-reconcile | merge before #281 (migration 0035, MR-250/251) |
| 7 | Flag snooze UI | done by another thread | https://github.com/benweese/home-budget/pull/279 (not a draft), stacked https://github.com/benweese/home-budget/pull/281 (draft) | claude/project-thread-3v77ec-flags-actions, claude/project-thread-3v77ec-manual-flag | e2e https://github.com/benweese/home-budget-e2e/pull/65 merged; e2e https://github.com/benweese/home-budget-e2e/pull/67 before #281 |
| 8 | Preferences/labels | not started: large design, needs the owner's answers | none | none | owner question |
| 9 | Security hardening + lint | merged | https://github.com/benweese/home-budget/pull/276, https://github.com/benweese/home-budget/pull/277 | chore/security-hardening, feat/api-rate-limits | done |
| 10 | Ask Bob e2e + 320px Ledger overflow | not started: branch exists with no commits | none | fix/phone-overflow-ask-bob-e2e | to do |
| 11 | Household setup wizard | open, draft, unstable (its e2e check fails until e2e #70 merges) | https://github.com/benweese/home-budget/pull/286 (e2e https://github.com/benweese/home-budget-e2e/pull/70, draft) | feat/household-setup-wizard | merge e2e #70 first, then #286 |
| 12 | Dashboard: Hide on every card, five columns, months | open, draft, clean | https://github.com/benweese/home-budget/pull/287 (e2e https://github.com/benweese/home-budget-e2e/pull/73, draft, clean) | feat/dashboard-hide-5col-months | e2e #73 may go first; owner question on MR-120/MR-230 wording |
| 13 | Spend envelopes folded on a phone | merged | https://github.com/benweese/home-budget/pull/284 (e2e https://github.com/benweese/home-budget-e2e/pull/69 merged) | feat/spend-envelopes-collapsed | done |
| R | Research | done | | | /mnt/project-files/overnight-6/research/; options page copied to `research-options.html` |
| H | Handoff page | done | none (this branch is never merged) | handoff/overnight-6 | owner reads `handoff.html` |
