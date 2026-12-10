# Overnight 5 progress

Two tracks at a time. Writer subagent, then a fresh reviewer-finisher who opens the PR.

| Task | Status | PR | Branch | Next |
|------|--------|----|--------|------|
| Ledger sideways scroll 320px (fix) | PR open | https://github.com/benweese/home-budget/pull/227 | claude/ledger-320-bn5 | Ben merges |
| Flaky menu test (test) | PR open | https://github.com/benweese/home-budget/pull/228 | claude/menu-flake-bn5 | Ben merges |
| Members edit envelopes (feat) | PR open | https://github.com/benweese/home-budget/pull/233 | claude/member-envelopes-bn5 | Ben answers 3 questions |
| instantInZone fix (fix) | PR open | https://github.com/benweese/home-budget/pull/235 | claude/instant-zone-bn5 | Ben merges |
| VS Code extensions + debugging note (docs) | PR open | https://github.com/benweese/home-budget/pull/236 | claude/vscode-debug-bn5 | Ben merges |
| Can I spend sales tax + 4 places (Lincoln default) + Bob without AI (feat) | PR open | https://github.com/benweese/home-budget/pull/239 | claude/spend-tax-bn5 | Ben re-runs discord:register after merge |
| Dashboard grid on real gridstack 14.1.1 + widget registry (feat) | PR open | https://github.com/benweese/home-budget/pull/241 | claude/dashboard-grid-bn5 | Ben merges |
| Savings plans part 1: core planner, goals on envelopes, /plans page, private plans (feat, migration 0026) | PR open | https://github.com/benweese/home-budget/pull/245 | claude/savings-plans-bn5 | Ben answers 4 questions; then Bob proposals (part 2) and Discord (part 3) |
| Bob for everyone + Ask Bob box on four pages (feat) | branch pushed, PR not open yet | | claude/bob-dock-bn5 | reviewer opens the PR |
| Halfway handoff page (this branch, never merged, no PR) | built and pushed | | handoff/overnight-5 | rebuilt at the end of the run |
| Sidebar menu, Ledger drag, flags, inbox, Bob tools, avatar, finishing jobs | queued | | | |

## Update (second half)
| Task | Status | PR | Branch |
|------|--------|----|--------|
| Savings plans (stack base) | PR open, clean | #245 | claude/savings-plans-bn5 |
| Bob proposes and writes plans, app + Discord (stacked on #245) | PR open | #252 | claude/bob-plans-bn5 |
| Insights as five dashboard widgets | PR open | #251 | claude/insights-widgets-bn5 |
| Bob for everyone + Ask Bob box on four pages | PR open, clean | #248 | claude/bob-dock-bn5 |
| Sales tax by place + Bob no-AI spend | PR open, waits on e2e #56 | #239 | claude/spend-tax-bn5 |
| e2e: tax specs (merge before #239) | PR open | home-budget-e2e #56 | claude/tax-e2e-bn5 |
| Members edit envelopes | PR open, clean | #233 | claude/member-envelopes-bn5 |
