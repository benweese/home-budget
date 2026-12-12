<!-- Lead with what a reviewer needs in 30 seconds; the diff comes last. Keep any attribution lines a tool added. Replace each comment with your answer. -->

## Intent

<!-- One or two lines: what changes for a person using the app, and why now. -->

## Zone

<!-- The `zone:` label (docs/ZONES.md) is the highest zone of the changed files; say what you did about it. -->

**Zone:** <!-- pick one: green | yellow | red -->
**What it means here:** <!-- green: nothing to add. yellow: which tests were written or pinned first. red: this is a draft with a "Question for the owner" below. -->

## Invariants

<!-- What this keeps true (a money rule MR-nnn, who may see what, the shape of the data) and what it changes on purpose. "None changed" is an answer. -->

## Evidence

<!-- The failing-before / passing-after test, then the gates: npm test, npm run lint, npm run typecheck, npm run format:check. Then a numbered click-by-click manual test with a ✅ per step. Local review result and what it found. -->

## Rollback

<!-- How to undo it. Two-way: "revert this squash commit". One-way (a migration, a message sent, data rewritten): what is left behind and how to fix forward. -->

## Merge danger

**Door:** two-way | one-way (why)
**Blast radius:** <!-- one word -->

## Assumptions and questions

<!-- **Assumptions:** one line, only if there are any. **Question for the owner:** only for a money rule that is ambiguous, an account or a secret; red PRs say what was skipped. -->

## The diff

<!-- Last on purpose. One visual (diff sketch, file tree or Mermaid) and anything odd a reader would trip on. -->
