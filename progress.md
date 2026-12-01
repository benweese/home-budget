# Overnight progress log

Final state at handoff. Open `handoff.html` in a browser for the full picture (diagrams, screenshots, videos, questions).

Merge order (stacks marked): PR 48 (forecast) → PR 49 (canonical merchants) → PR 50 (D1 schema) → PR 51 (Partner view model, stacked on 48)
→ PR 52 (Partner's page, stacked on 51) → PR 53 (dashboard view model, stacked on 52) → PR 54 (read API, stacked on 50, carries 48 and 51 merged in)
→ PR 55 (dashboard page, stacked on 53) → docs PR (branch only; stacked on 53, carries 49 merged in) → API data source (branch only; stacked on 55, carries 54 merged in).
Both late PRs are open as drafts: 56 (Phase 13 docs) and 57 (pages on the local API).

Parked, not in the merge order: home-budget PR 58 (Sheet compare script, stacked on 53) and nobsbudget PR 307 (Sheet export menu item). Deferred until Cloudflare go-live: only needed if there is no live sync then. Both stay drafts.
The release PR (0.3.0) was left alone.

| # | Task | Status | Branch | PR | Next step |
|---|---|---|---|---|---|
| 1 | Rolling 90-day forecast (core) | PR open (draft), reviewed | feat/forecast-90-day | https://github.com/benweese/home-budget/pull/48 | Owner merges |
| 2 | Epic notes and task issues in the private tracker | done | – | – | – |
| 3a | Partner's page: view model + data source | PR open (draft), reviewed. Stacked on 48 | feat/partner-view-model | https://github.com/benweese/home-budget/pull/51 | Owner merges |
| 3b | Partner's page: UI (/spend) | PR open (draft), reviewed. Stacked on 51 | feat/partner-page | https://github.com/benweese/home-budget/pull/52 | Owner merges |
| 4a | Admin dashboard: view model + data | PR open (draft), reviewed. Stacked on 52 | feat/dashboard-view-model | https://github.com/benweese/home-budget/pull/53 | Owner merges |
| 4b | Admin dashboard: UI (/dashboard) | PR open (draft), reviewed. Stacked on 53 | feat/dashboard-page | https://github.com/benweese/home-budget/pull/55 | Owner merges |
| 5 | Phase 13 exit check + docs | PR 56 (draft). Exit-check comment posted on the Phase 13 epic | docs/phase-13-exit | – | Opened by the owner (base feat/dashboard-view-model) |
| 6a | Phase 14: D1 schema, migrations, seed | PR open (draft), reviewed | feat/api-data-model | https://github.com/benweese/home-budget/pull/50 | Owner merges |
| 6b | Phase 14: read routes, roles, now override, API tests | PR open (draft), reviewed. Stacked on 50 (carries 48 and 51 merged in) | feat/api-read-routes | https://github.com/benweese/home-budget/pull/54 | Owner merges |
| 6c | Data source backed by the local API (+ the three page write routes) | PR 57 (draft), reviewed, browser smoke 15 of 15. Stacked on 55, carries 54 merged in | feat/api-data-source | – | Opened by the owner (base feat/dashboard-page) |
| 7 | Canonical merchants (core) | PR open (draft), reviewed | feat/canonical-merchants | https://github.com/benweese/home-budget/pull/49 | Owner merges |
| 8 | Handoff page (this branch) | done: `handoff.html`, `handoff-standalone.html`, `handoff-assets/` | handoff/overnight | – (no PR, never merge) | Owner reads it |

Known issues, all listed on the handoff page: three apps/web browser test files needed a Chromium workaround in the sandbox (CI covers them); real-device checks (VoiceOver, Smart Invert, Dynamic Type, iOS date wheel) wait until the app is on Cloudflare. ADR numbers are settled: 0014 data model, 0015 pages, 0016 view models. Venmo is the only payment app (Zelle removed).

Screenshot and video scripts were run from the scratchpad, not committed. The handoff screenshots come from the build of `feat/dashboard-page`.
