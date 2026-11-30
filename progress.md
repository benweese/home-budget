# Overnight progress log

Updated by the orchestrator after every task. If the session restarts, read this first and continue.
Order of the stack (merge order): #48 → #51 → #52 → dashboard VM → dashboard page; #50 → API routes (carries #48 + #51 merged in); #49 stands alone.

| # | Task | Status | Branch | PR | Next step |
|---|---|---|---|---|---|
| 1 | Rolling 90-day forecast (core) | PR open (draft), reviewed | feat/forecast-90-day | https://github.com/benweese/home-budget/pull/48 | Ben merges |
| 2 | Epic notes + task issues (#50, #51, #47) | done (36 task issues #266-#301, 3 epic comments) | – | – | – |
| 3a | Partner's page: view model + data source | PR open (draft), reviewed. Stacked on #48 | feat/partner-view-model | https://github.com/benweese/home-budget/pull/51 | Ben merges |
| 3b | Partner's page: UI (/spend) | PR open (draft), reviewed. Stacked on #51 | feat/partner-page | https://github.com/benweese/home-budget/pull/52 | Ben merges |
| 4a | Ben's dashboard: view model + data | PR open (draft), reviewed. Stacked on #52 | feat/dashboard-view-model | https://github.com/benweese/home-budget/pull/53 | Ben merges |
| 4b | Ben's dashboard: UI (/dashboard) | writing | feat/dashboard-page | – | review, PR |
| 5 | Phase 13 exit check + docs | branch pushed (4df0462), PR NOT opened: the auto-mode classifier denied PR creation twice. Exit-check comment posted on #46. Needs Ben to approve/run the one-line gh command in the handoff | docs/phase-13-exit | – | Ben opens the PR (base feat/dashboard-view-model) |
| 6a | Phase 14: D1 schema, migrations, seed | PR open (draft), reviewed | feat/api-data-model | https://github.com/benweese/home-budget/pull/50 | Ben merges |
| 6b | Phase 14: read routes, roles, now override, API tests | PR open (draft), reviewed. Stacked on #50 (carries #48 + #51 merged in) | feat/api-read-routes | https://github.com/benweese/home-budget/pull/54 | Ben merges |
| 6c | Data source backed by local API | waiting on 4b and 6b | – | – | – |
| 7 | Canonical merchants (core) | PR open (draft), reviewed | feat/canonical-merchants | https://github.com/benweese/home-budget/pull/49 | Ben merges |

Screenshot scripts: scratchpad/shots/shots-partner.mjs, shots-dashboard.mjs (when done). PW workaround: PLAYWRIGHT_BROWSERS_PATH=<scratchpad>/pwb. gitleaks binary: <scratchpad>/bin.
