# Overnight 5 progress

Final table at the end of the run (2026-12-11). Open the handoff page for the full story: `handoff.html`.

## Merged by the owner

| PR | Type | What |
|----|------|------|
| https://github.com/benweese/home-budget/pull/227 | fix | Ledger no longer scrolls sideways at 300% text on a 320px phone |
| https://github.com/benweese/home-budget/pull/228 | test | Flaky menu test |
| https://github.com/benweese/home-budget/pull/235 | fix | instantInZone date helper |
| https://github.com/benweese/home-budget/pull/236 | docs | VS Code extensions and debugging note |
| https://github.com/benweese/home-budget/pull/241 | feat | Dashboard drag grid and widget registry |

## Open (all drafts), in the recommended merge order

| Order | PR | Type | What | Branch | Notes |
|-------|----|------|------|--------|-------|
| 1 | https://github.com/benweese/home-budget-e2e/pull/56 | test | Tax specs (e2e repo) | claude/tax-e2e-bn5 | Merge before #239 |
| 2 | https://github.com/benweese/home-budget/pull/239 | feat | Sales tax by place + Bob answers plain spend questions with no AI | claude/spend-tax-bn5 | After merge: `npm run discord:register -w @home-budget/worker` |
| 3 | https://github.com/benweese/home-budget/pull/233 | feat | Members edit custom and fund envelopes | claude/member-envelopes-bn5 | |
| 4 | https://github.com/benweese/home-budget/pull/248 | feat | Bob for everyone + Ask Bob box on four pages | claude/bob-dock-bn5 | |
| 5 | https://github.com/benweese/home-budget/pull/251 | feat | Insights as five dashboard widgets | claude/insights-widgets-bn5 | Docs check fails (money-rules.md) |
| 6 | https://github.com/benweese/home-budget/pull/255 | feat | Warning flags: dashboard card and Ledger line | claude/flags-bn5 | Migration 0032 |
| 7 | https://github.com/benweese/home-budget/pull/245 | feat | Savings plans, shared and private | claude/savings-plans-bn5 | Migration 0033 |
| 8 | https://github.com/benweese/home-budget/pull/252 | feat | Bob suggests plans and charges, you confirm (app and Discord) | claude/bob-plans-bn5 | Migration 0034. Stacked on #245 |
| 9 | https://github.com/benweese/home-budget-e2e/pull/57 | test | Sidebar e2e helpers (e2e repo) | claude/sidebar-menu-e2e-bn5 | Merge before #256 |
| 10 | https://github.com/benweese/home-budget/pull/256 | feat | Grouped collapsible sidebar replaces the top menu | claude/sidebar-menu-bn5 | |

## Other

| Item | Status |
|------|--------|
| Final handoff page (this branch, never merged, no PR) | `handoff.html` with images and 4 silent videos, pushed on handoff/overnight-5 |
| Skipped | Inbox, Bob tools for insights and flags, Ledger gridstack, avatar, undo reconcile, security docs, permissions, merchant wizard, Ask Bob e2e, flag snooze UI |
