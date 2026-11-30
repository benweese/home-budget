# packages/mocks

The Addams household: the one fictional family for mocks, local seeds, tests and the demo. Gomez is the admin,
Morticia the member, Wednesday and Pugsley the kids. Every name, date and amount is made up.

- Data is typed with `@home-budget/core` types, and `test/addams.test.ts` checks it against the core rules (no
  registry, envelope, schedule or move problems; whole cents; tags that agree with the parts). Keep it passing
  when the data grows.
- Add scenarios here rather than inventing new households in tests elsewhere.
- `test/golden.test.ts` runs each worked example in docs/money-rules.md (one test per MR id). A new rule needs a
  fixture there, or an entry in `NOT_COVERED` with the reason.
- No real values ever: invent new names, merchants and amounts in the same spirit.
- `partnerSnapshot()` is what Partner's page reads (as Morticia, or Gomez); `staleSnapshot`, `emptySnapshot`, `overSnapshot`
  and `lockSnapshot` put it in each state. `test/partner.golden.test.ts` holds one worked example per answer.
