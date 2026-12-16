# packages/core

Pure money rules, shared by the Worker, the scripts, the mocks and the tests. Each rule says when it applies and why; the module-by-module notes are in `docs/dev/core-modules.md`.

- **Writing a rule:** it gets an id (MR-###) in `docs/money-rules.md` and a worked example that `packages/mocks/test/golden.test.ts` runs; a new rule needs both, so the docs and the code can't disagree.
- **Platform APIs:** none (no D1, no `fetch`, no `Date.now()`, no `Intl`). The moment, the household time zone and every setting come in as arguments, so the Worker, a script and a test get the same answer. Tests use made-up dates and zones.
- **Dates:** an `IsoDate` has no time and no time zone, and all day maths works on it, so daylight saving can't shift a day. A moment becomes a date only in `dateInZone(instant, timeZone)`.
- **Showing money:** `signedMoney(cents)` is the one place that decides the sign, wording and direction (MR-160); `formatMoney` and `parseAmountText` do the rest without floats. Bound every cents number in a request (`MAX_REQUEST_CENTS`).
- **Computed, never stored:** locks (`isLocked`), the forecast, and an envelope's archived state. A stored copy goes stale when its inputs change. The Worker's day lock (`lockedDays`) repeats core's `isLockedDay`: change both together.
- **Changing a schedule:** `changeSchedule` ends the old one the day before and starts the new one. Never edit a schedule in place, or history loses the old rule.
- **Moving an entry's status:** `changeStatus`. Only reconcile confirms an entry; a confirmed Posted entry is locked and takes no move (MR-030). Unlocking clears the confirmation and sets `Entry.unlocked` (MR-140), and only the admin may.
- **Owners** resolve in one order, `resolveOwner`: set by hand, alias owner, card rules, recurring, household (MR-040, MR-186). Read the bank line (virtual card, card payment, which card) before that. The reason is returned, never stored.
- **Reconcile names:** fix a merchant-name gap by unifying names (`canonicalizeAll`, aliases, movements); never make the word matching smarter. The bank's "transacted" date is ignored: a line sits on its posted day (`placementDates`).
- **Core decides, the caller writes:** reconcile, undo, saves and Bob return plans or answers; nothing in core writes. The Worker and the app persist what core returns, so a rule has one home.
- **A view model that shows an envelope or a note** takes the viewer: another person's private envelope reads "Private" (the amount stays), and `redactLedgerFor` withholds their private notes. The server masks too; the view hides them defensively as well.
- **Wire schemas** (`wire.ts`, `@home-budget/core/wire`) are the only place core depends on Zod. Give every new snapshot, request and answer a `z.ZodType<CoreType>`, use `exactOptional`, check days with `isIsoDate`, and keep Zod `jitless` (the app's CSP forbids `eval`). Add the shape to the round trip in `packages/mocks/test/wire.test.ts`.
- **Snapshots stay small:** `entriesForSnapshot` drops Posted lines no page can read. A page that looks back further than `SNAPSHOT_BACK_DAYS` needs that constant raised (an equivalence test fails otherwise).
- **Bob** returns facts and drafts, never a write. A tool never reads the question, adds no money maths, and the answer keeps only text whose every figure is in the facts (`validateAnswer`). A new tool needs a golden in `packages/mocks/test/bob.golden.test.ts`; a new request kind needs near-miss and hostile parser tests, a golden and an inverse. A tool whose facts hold a store or note name is `explain: false` (the model never sees it).
- **Flags and plans:** limits are constants (`FLAG_LIMITS`), not Settings, since a Setting would change every "of N" count. A new flag rule needs a planted case, a near miss, a boundary test and a golden; a new plan rule needs a golden and a mutation sweep.
- **Tests** run in Node (`vitest.config.ts`).

## Notes (read before touching that area)

- Every module (weeks and the bank calendar, schedules, entries, tags, cards, mortgage and Escrow, money movements, reconcile, envelopes, the forecast and spend check, the pages' view models, the Ledger, settings, jobs, import): `docs/dev/core-modules.md`
