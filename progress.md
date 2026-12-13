# What if mode: progress

- Built: the What if page, core `whatIf` and runway (MR-251, MR-252), and no-model answers in Ask Bob and Discord.
- Pull request: https://github.com/benweese/home-budget/pull/304 (draft, red file).
- Review findings fixed: moved bill skipped by a later skip-all, direct-ask place only for a readable what-if, unused words removed.
- Gates: npm test, lint, typecheck, format:check, and all 8 accessibility shards green.
- Open: runway rule check, sidebar placement, e2e specs need "What if" added when it lands.
- Details, screenshots and video: handoff.html.

## Round 2

- Runway follows the active scenario; all-income-stops added; Ask Bob links to the page; "what can we cut" answered with no AI; MR-253 to MR-255, ADR 0035.
- Pushed to the same pull request as three commits. Gates and 8 accessibility shards green; e2e waits on home-budget-e2e PR 85.
