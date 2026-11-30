<!-- claude-projects-attribution: {"github_login":"benweese"} -->
_Requested by **Ben** · [project thread](https://claude.ai/code/project/chan_01FsNnQ6TDLwhNNtyN1mrbhm?thread=cmsg_01FsNnQ6TDLwhNNtyN1mrbhmK9UKumgisxnoqG6syW4ftf)_

Stacked on https://github.com/benweese/home-budget/pull/53

Also carries https://github.com/benweese/home-budget/pull/49 merged in; that diff drops out when it merges.

## Summary

```
docs/money-rules.md            + "What is built" (built / not built / kept from the Sheet)
                               + MR-100 forecast, MR-101 verdict, MR-102 freshness; MR-063 follows MR-102
packages/mocks/test/golden.test.ts  + 3 fixtures (MR-100..102), MR-063 title
packages/core/CLAUDE.md        Partner + dashboard bullets trimmed, rule ids linked
packages/mocks/CLAUDE.md       forecast + dashboard fixtures
apps/web/CLAUDE.md             one data-source section (switches no longer listed twice)
README.md, docs/index.md       status, what runs, mock switches
docs/adr/0016-view-models-in-core.md  new ADR (+ index row)
```

Phase 13 exit check and docs update. Docs plus three golden fixtures; the only source change is a comment and test-data rename in core. The exit check itself is posted as a comment on the Phase 13 epic.

**Assumptions:** MR-100 to MR-102 are added because the forecast, verdict and freshness rules lived only in code; ADR number 0016 leaves 0015 free because the data-model PR and Partner's page PR both take 0014, so one of them has to be renumbered to 0015 (not done here); the README names the dashboard page, the D1 schema and the read API as "coming in separate pull requests" instead of giving their commands; the real chain name used as a spelling example in core tests and comments is swapped for an invented one (same behaviour, a second small commit).

## Evidence

Exit check (details on the epic):

| Criterion | Verdict |
|---|---|
| Core rules match the Sheet on golden fixtures | Met for what is built; 43 of 46 rules have a fixture, 3 have a listed reason; Ben to sign off (no live-Sheet comparison yet) |
| History imported and reviewed | Not met (needs real data at run time) |
| Mocks contain no real values | Met (the one real chain name in comments and tests is replaced in this PR) |
| Words come from settings, not code | Mostly met; Venmo / Zelle are in code (decision for Ben) |
| Aliases, Money movements, People, Accounts | Met in core types; DB tables in the open data-model PR |
| packages/holidays | Lives in core (`bank-calendar.ts`) |

Commands run in this branch:

- `npm test`: 46 files, 1059 passed, 3 todo (the 3 rules without a fixture), 0 failed. The guard fails when a documented rule has no fixture: it caught MR-100..102 until their fixtures and docs both existed.
- `npm run lint`, `npm run typecheck`, `npm run format:check`: clean.
- `npm run docs:build`: builds. `npm run docs:a11y`: no automated violations found in 109 checks.
- Privacy grep over the diff (owner's name, private repo names, issue ids, long digit runs, emails): nothing. gitleaks in the pre-commit hook: no leaks.
- Mutation sweep: not run (docs plus fixtures only; the fixtures assert numbers the existing forecast, dashboard and freshness goldens already pin).
- Local review: not run for a docs-only change; the exit check is the review.

Manual test:

1. Open `docs/money-rules.md`. ✅ The first section says what is built, what is not and what is kept from the Sheet.
2. Scroll to the end. ✅ MR-100, MR-101, MR-102 each have an Addams example.
3. `npm run dev -w @home-budget/docs`, open Money rules and ADRs. ✅ ADR 0016 is in the index and links.
4. `npm run dev:web` and `npm run dev:worker`, open http://localhost:8787/spend?mock=stale&as=admin. ✅ The stale banner shows, as the README says.

## Known limits

- The README's local D1 and API commands are not here: those PRs are separate.
- ADR numbering clash: the data-model PR (#50) and Partner's page PR (#52) both take 0014. One must be renumbered to 0015; not done here (this PR's ADR is 0016).
- Venmo and Zelle are hard-coded product words in core (`payment-notes.ts`, the dashboard's needs-a-note line) and Partner's page copy. Accept them as product words, or move them to a settings key later? Left as is.

## Merge danger

**Door:** two-way. **Blast radius:** docs

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01TtemMsKowRDGmVMAUAevx7
