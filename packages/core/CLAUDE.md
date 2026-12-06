# packages/core

Pure money rules: no platform APIs (no D1, no fetch, no `Date.now()`), so the Worker, scripts and tests share
them. Integer cents, `'YYYY-MM-DD'` calendar dates. Every rule has an id in `docs/money-rules.md` (MR-###), and
`packages/mocks/test/golden.test.ts` runs its worked example; a new rule needs both.

- **Dates:** an `IsoDate` is a calendar date with no time and no time zone; all day math works on it, so a
  daylight-saving change can never shift a day. The only place a moment in time becomes a date is
  `dateInZone(instant, timeZone)`, and the household time zone always comes in as an argument (a setting),
  never from code.
- **Envelope weeks:** `envelopeWeek(date)`. Tue–Mon from Tue 2026-11-24, Mon–Sun before; the week of Mon
  2026-11-16 runs eight days, through Mon 2026-11-23 (the one-day bridge).
- **Bank calendar:** Federal Reserve holidays (a Sunday holiday is also observed Monday; a Saturday one isn't
  moved). Closed = Sat, Sun, holidays; business day = the rest; clearing weekend = Sat, Sun, Mon + holidays.
- **Schedules:** `scheduledDates(schedule, from, to)` gives each time a schedule falls (scheduled + actual
  date after the shift). A rule change never edits a schedule in place: `changeSchedule` ends it the day before
  and starts the new one, so history keeps the old rule.
- **Entries:** status Planned, Charged, Pending, Posted. `changeStatus(entry, to, by)`: a person (`by` "hand") moves an
  unconfirmed entry to any other status, both ways, and the result is unconfirmed (a hand-set Posted is "Awaiting the
  bank"); the bank (`BANK_MOVES`: planned or charged to pending or posted, pending to posted or charged) keeps its own
  moves and refuses the rest ("posted → pending happens only by hand"); a confirmed Posted is locked and takes no move
  (MR-030). Source typed / bank, Amount changed keeps the amount before. Locks are computed, never stored:
  locked = Posted + confirmed by reconcile; unlocking clears the confirmation. Who may unlock is the Worker's
  check, not core's.
- **Owners:** `resolveOwner` — set by hand > alias owner > recurring → household > card rules (virtual card →
  the settings' owner, card payment → household, debit card → Cards registry on that date) > household. The
  reason comes back with the owner and is never stored. People are ids from settings; reading the bank line
  (virtual card? card payment? which card?) happens before these rules.
- **Cards page** (`cards-page.ts`, `cards-wire.ts`; `docs/cards-page.md`, MR-126): the admin's Cards registry editor. `cardsPage(snapshot, { filter, showEnded })` words the list (problems come from `cardRowProblems`, plus an owner who isn't a person),
  `cardFormCheck` / `cardSaveCheck` / `cardEndCheck` (a day, or `null` for no last day) / `cardRemoveCheck` check a form or a write (the Worker runs them again on its own rows; a stale write is refused by `cardBasis`), and `cardLookup(snapshot, { text, day, moneyIn })` reads a pasted bank line with `matchLine` then `resolveOwner`, the same calls reconcile makes, so the answer is what reconcile will do. The pasted line is never in a snapshot, request or answer.
- **Mortgage pot:** `mortgagePot` = set-asides − borrows + paybacks (= −the sum of their signed entry amounts) from the 1st through
  the day; each month starts at 0. A set-aside on a payday shifted into another month counts on its scheduled
  date (`mortgagePaydayShifts`). `isInLockWindow`: from the month's last mortgage payday to the day before next
  month's first. Which entries are pot entries comes from the money-movement rules.
- **Accounts and transfers:** the Accounts list (`accountRowProblems`) names checking, savings and the trust
  by last 4. `readTransferLine` reads a checking transfer line (trust first; the last 4 decide, the account's words
  count on any transfer line; the memo's mortgage words decide set-aside / borrow vs hobby / return); run it before `matchLine`.
  `transferPotKind` and `mortgageNoteKind` give pot kinds; `savingsTransferCheck` pairs savings transfers with
  the savings account's lines (opposite amount, within 3 days, nearest date, one each).
- **Money movements** (MR-134): the words are the Money movements table's rows, never code (code holds the fixed `MOVEMENT_KINDS`); `movementFor` / `matchLine` pick the longest row with a kind for the amount's sign (a movement beats an alias; no rows, no movement). A Match is whole words and a note's `#tag` counts as the word it spells. `entryMovement(entry, rows)` is the saved kind, else what the whole note (tags kept) says; `movementName(kind)` words it ("Family loan payback"). `resolveMerchant`'s `ctx.note` (the note with its tags) is for the import only: reconcile pairs notes without tags, so don't pass it where notes are paired. The Money movements page (`movementCatches` / `movementTryLine`) reads the same way: a line's `note` (tags kept) goes to `movementFor`, its `text` (tags stripped) to the alias read, so the page never copies the matching.
- **Reconcile matching:** `reconcileMatch(bankItems, entries, window, ctx)` runs four passes (amount + merchant,
  amount, a 2–3 part split from one source, then amount differs), one-to-one, closest dates first (the split
  pass goes in record order), within `RECONCILE_TOLERANCE_DAYS`. Entries are any `RecordEntry` (id, date, cents,
  note). `postedThrough`, `balanceCheck` and `reconcileWindowStart` set up a run. Nothing here writes.
- **Canonical merchants** (MR-098): `resolveMerchant(text, aliases, movements, ctx)` gives one canonical name (an alias's merchant,
  or a movement kind / `set-aside`) or why not; `canonicalizeAll(bankLines, entries, aliases, movements, ctx)` does
  every line and note and returns `cleanupList` (unresolved or suspect names grouped by name: `no-match`,
  `suspect-name`, `boilerplate`, `ambiguous-alias`) for the future cleanup wizard; `withCanonical` sets
  `canonical` on bank items / entries. `reconcileMatch` compares canonical names first (both present: equal =
  same, different = not); the word fallback runs only when one side has none, and never for a useless note name
  (`nameProblem`, `fallbackNoteWords`). The word matching itself is not to be made smarter: fix names instead.
- **Reconcile placement:** `placementDates(bankItems, match, paycheckWords)` gives each posted bank item its
  day: its bank posted day, except a weekend / holiday posting is spread by count in bank order; paychecks and splits
  kept (`spreadPostings`, `postingCoveredDays`). A card line's own purchase day never moves it (`purchaseDate`, in
  `matching.ts`, is for matching only: MR-085).
- **Reconcile write plan:** `reconcilePlan(bankItems, match, window, ctx, paycheckWords)` lists adds, updates and
  skipped changes (with the entry rules' reason) for a run; a posted add or update also carries `postedOn` (the bank's posted day, kept as a fact on `Entry`; pending ones have none, locked ones are left alone); `reconcileNote` writes notes the next run reads back.
- **Reconcile roll forward:** `rollPlan(bankItems, match, today, state, opts)` gives moves (entry id → day), vanished
  entries, "Didn't post" and "Drop this?"; the caller keeps `RollState` (origin, vanished day) per entry id. An entry matched to a pending item keeps its origin (a move starts it): the spend day (`spentOn`) survives the pending roll, and `reconcileLists` never lists a Pending entry as Didn't post; a posted match or a Posted entry drops the state.
- **The bank pull** (`pull.ts`): `pullReconcile(input)` is the whole reconcile for one pull, composed from the parts above: names (`canonicalizeAll`), `reconcileMatch`, `reconcilePlan`, `rollPlan`; it
  adds each new line's owner (`resolveOwner`), merchant, movement kind and the alias's envelope part, and turns "vanished" into a status change back to Charged. It returns adds, updates (with `why`), skipped
  changes, moves and the next roll state; the Worker (`apps/worker/src/pull/`) loads rows, calls it and saves the answer. Pure, no clock.
- **Reconcile items and undo** (`reconcile-items.ts`, `undo.ts`; MR-103, MR-104): `reconcileLists` works out Didn't post, Drop this?
  and Not at bank from entries + roll state + the newest live run; `actionsFor(kind)` says which buttons an item offers
  (`didnt-post`: still-coming / skip / ended; `drop-ask`: drop; `not-at-bank` and `amount-differs`: none); `planReconcileAction`
  checks a press and returns what to write (archive / restart the roll cap / end the recurring item). `canUndo(entry, viewer)`
  says whether an Add it entry can be taken back and gives the plain-words refusal. The wire shapes are in `wire.ts`.
- **The Reconcile page** (`reconcile-page.ts`, MR-106): `reconcilePage(snapshot, now, filter?, limit?)` (the newest `HISTORY_PAGE` = 25 runs by default, with `history.total/shown/hasMore/statusText`, and only their pulls) turns a `ReconcileSnapshot` (mode, runs, pulls, people, `needsAdmin` lists with their entries) into the page's words: `lastRun`
  (when on the household's clock, live / dry run, outcome, counts, balance check; a dry run is a warning; a failed run says only `FAILED_PULL_WORDS`, never the bank's error), `needs` (the entries with a button, in the order Didn't post, Drop this?, each item with a reason, age, who added it and `ActionView`s from `actionsFor`; Drop this? has `confirm: true`, words in `DROP_CONFIRM`; only these are counted, `needsItemIds(snapshot)` lists their ids without wording), `info` ("For your information": Not at bank and Amount differs, never counted; `datedWords` is the one age wording) and `history` (rows, the filter with counts, pulls). The run filter is `filterRuns` /
  `runMatches` (`RUN_FILTERS`: all / live / dry-run / failed; a failed dry run is under both Dry runs and Failed). Money is only formatted. The wire schema is `reconcileSnapshotSchema` (not strict: the Worker may say more).
- **Snapshot window** (`snapshot-window.ts`): `entriesForSnapshot(entries, today, envelopes)` drops the Posted entries no page number can read (older than `SNAPSHOT_BACK_DAYS` and before every fund's start, not standing for a recurring occurrence inside the window); the Worker uses it so a page's data doesn't grow with the history. A page's lookback longer than `SNAPSHOT_BACK_DAYS` needs that constant raised; the equivalence tests (full vs trimmed give identical page view models) fail otherwise.
- **Recently added** (`recently-added.ts`, MR-105): `recentlyAdded(snapshot, now)` lists what people added through the app (last `RECENT_ADDS_DAYS` = 14, newest
  first, at most `RECENT_ADDS_LIMIT` = 10) with who, when (`formatMoment`), the envelope (another person's private one reads "Private") and `canUndo` + plain words for the
  viewer. The ledger's entries carry no author, so the snapshot's optional `added` holds `AddedFact`s (`entryId`, `addedBy`, `addedAt`, `updatedAt`, `confirmed`, `changedSince`);
  `undoFactsOf` / `checkUndo` turn one into `canUndo`'s input. An undone entry is archived, so it is no longer in the ledger and drops off. `UNDONE_MESSAGES` are the words for a
  successful undo (the Worker says the same).
- **Move money form** (`move-form.ts`, MR-051): `partnerHome(...).moveForm` gives the options (open weekly envelopes the viewer may use, with what each has left) and this week; `moveFormCheck(home, { fromId, toId, amountText })` returns the request to send, or a plain-words problem per field (`from`, `to`, `amount`), the first field to fix, and a `notice` for stale numbers. `partnerMove` runs the same rules again on the server's numbers; a test holds the two together.
- **Envelopes:** records (budget / fund, weekly / custom, open / closed, private, built-in). `envelopeSummary`
  for a period (spent = charges up to today; refunds ignored; this week's valid moves), `envelopeReserve` for
  the forecast (computed, never stored), `resolveSplit` and `moveProblems` for the editor. Each entry counts on its `spendDay`: its own date, except a Charged or Pending line that rolled forward counts on `spentOn`, the day it started rolling from (the Worker fills it from the roll state's origin; absent = its own date), so a Friday charge rolled to Monday stays in its week; Planned and Posted lines never move (MR-050). `reserveHoldDay` is where the forecast puts a period's reserve: a weekly one on the week's Friday (none once it has passed), a custom one on its start day or today (MR-054); `envelopeReserve` itself, and so the Open total, doesn't depend on it. Many summaries over the same entries (the forecast's reserves): index them once with `entriesByDate` (ordered by spend day) and read through `envelopeSummaryIn` (same numbers, only the entries that can count). Compare dates with `compareDates`, not `daysBetween`, when only the order matters. Which envelope an
  entry draws from comes in as parts.
- **Envelopes page** (`envelopes-page.ts`, `envelopes-wire.ts`; `docs/envelopes-page.md`, MR-130 to MR-136; `fund.ts` is a fund's tally, settlement line and two forms, MR-135; `isArchived` in `envelopes.ts` is MR-136): the pure part of the page that makes, changes, closes and reopens custom and fund envelopes. `envelopesSnapshotOf(input, privacy)` masks another person's private envelope through the caller's `EnvelopePrivacy` port (the Worker passes `privacyFor`); `envelopesPage(snapshot)` words the list (open, closed, weekly; `canEdit` / `canClose` / `canReopen` and the reason when not); `envelopeFormCheck(facts, input)` checks the form (fields in order name, tag, kind, start, end, amount, private; the tag can't change on an edit; only the maker changes `private`; a total under what is spent is a warning) and returns the request or the errors and the first field; `reopenCheck` needs something left; `isUsedUp` is `shouldAutoClose` as a snapshot read. The wire schemas (`envelopeSaveBodySchema` strict, with `id` and `version` both or neither) answer `saved` / `refused` / `gone` / `stale` / `blocked`. Tests: `test/envelopes-page.test.ts`, the golden fixtures MR-130 to MR-133 and the wire tests in `packages/mocks/test`.
- **Note tags:** `readNoteTags(note, amount, vocabulary)` reads envelope tags (lone, split, `#none`), owner tags
  and look-alikes. The vocabulary comes from the envelopes and settings; other spellings are data (`TagAliases`):
  `parseTagAliases` reads the stored JSON, `withTagAliases` adds each spelling beside its tag and reports clashes in words. Split problems block a save; look-alikes
  only warn.
- **Spend check:** `checkCashFlow` (forecast balances minus the purchase through `spendHorizon`; under the
  cushion → no in the lock window or when the pot can't cover it, else ask), `checkEnvelope` (ok / over with
  pulls this week / log for a past week), `envelopeCovers` (what goes around cash flow), `spendAnswer` (stale →
  ask; cash flow first). Nothing here moves money.
- **Forecast** (MR-100): `buildForecast(input)` gives 90 days from today (`FORECAST_DAYS`), computed, never stored: the bank's posted
  balance plus entries (Posted by today are already in it; unposted ones dated before today count today, `pastDue`),
  recurring occurrences no entry stands for (entries name `{ itemId, scheduled }`), the set-aside item at the `set_aside`
  setting in force, and `envelopeReserve` on each weekly period's Friday (`reserveHoldDay`: nothing once it has passed; a custom envelope's on its start day, today when it has passed). Days carry flags, their
  lines and `balances` / `mortgage` in the shapes `checkCashFlow` reads. `scariestDay`, `nextPayday`, `daysUnder`;
  `latestSpendDate(today)` is the last purchase date whose horizon the forecast reaches.
- **Partner's page** (`partner.ts`, with `freshness.ts`, `payment-notes.ts`, `format.ts`): `partnerHome(snapshot, now)`
  (next payday, envelope cards left / over / of, the "Which envelope?" options, needs-a-note rows, Updated line, stale
  banner, Text <admin>), `partnerCheck` (yes / ask / no / unknown, or a pull offer, with the reason in words and exactly
  what Add it writes), `partnerAdd` (re-checks an accepted pull before writing it), `partnerSaveNote`, `partnerMove`.
  A `PartnerSnapshot` is plain JSON (the API returns it); `now` is passed in. Composes the other modules and only adds
  or subtracts cents. Stale = `judgeFreshness` (MR-102), from `FreshnessFacts` (Admin) or the Member's small
  `MemberFreshnessFacts` (`memberFreshness` folds everything but age into one `trouble` flag; age is still judged on the page).
  People carry `avatar` (`AVATAR_KEYS` in `avatars.ts`; `avatarOf` turns a stored value into a key or null = initials).
  The admin's number is never in a snapshot: `adminSmsLink` is `smsLinkFor(phone)`, `sms:<number>?&body=`, and `smsHref`
  puts the encoded message on the end. `format.ts` has `formatMoney` / `formatDay` / `parseAmountText`
  (no `Intl`, no floats).
- **The admin's dashboard** (`dashboard.ts`): `dashboardHome(snapshot, now)` (verdict (good / tight / bad, or neutral "Nothing to judge yet" with `noVerdict` = `never-read` / `no-live-pull` / `no-paycheck` when the bank was never read, only dry-run pulls have worked, or no payday is in the forecast and the account is not below zero today: `NO_VERDICT`, `noVerdictReason`; MR-101), tiles, the balance chart as data,
  job-health line (a Member's is only "up to date / a little late / may be out of date"; the Admin's also lists
  `settingsProblems`: the set-aside must be filled in), needs-a-note line, Savings and Owed to family, envelope cards, the Add a charge form),
  `dashboardAddCharge` (Partner's Add it with no spend check and no pull) and `dashboardLayout(role, mode)` (widget order with
  a width, hidden flag and settings per card, for `wide` (a 3-column grid) or `phone` (one column); flags and Ask Bob are reserved spots, `shown: false`); `dashboard-arrange.ts` (MR-120) applies a person's saved layout for each screen to it (`dashboardLayoutFor`, `cleanDashboardLayout`; the older single order `cleanDashboardOrder` still seeds an uncustomized screen) and does every edit (`moveWidgetStep`, `moveWidgetOnto`, `setWidgetSpan`, `hideWidget`, `addWidget`, `setWidgetShow`; each returns the entries to store and the words) so the page never sorts. `DashboardHome` has `layouts` (both screens), `customized` per screen and `charts` (the chart for 30, 60 and 90 days). A `DashboardSnapshot` is a `PartnerSnapshot`
  plus escrow, savings and family-loan facts (the Settings amount and `familyLoanMoves`, core's `family-loan.ts`, MR-137); the trust's balance is never in it. Rules: MR-101 (verdict), MR-102 (job
  health), MR-070 / MR-072 (mortgage tile). "Checking today" is the forecast's end-of-day balance (the Sheet's cell);
  the bank's posted balance is `numbers.inBankCents`, shown on the tile's small line ("In the bank: ..."). Pending
  charges count in the first, never in the second. Venmo notes are the member's: `partnerHome(...).needsNote` is empty
  and `partnerSaveNote` refuses when the viewer is the admin; the dashboard's line counts them from the entries.
  The chart is data (per-day cents, bands, paydays, cushion, a
  y-domain in whole cents, a text summary); pixels are the page's job. The header of `dashboard.ts` has the rest.
- **Reordering a day's lines** (`ledger-order.ts` (imports nothing), `ledger-reorder.ts`, MR-155): `LedgerEntryFacts.sortOrder` is a line's place (0, 1, 2 ...); `orderWithin(usual, placeOf)` draws the placed lines first by place and the rest in the usual order (so a new line, and a planned occurrence no row stands for, follow the placed ones), and `ledgerColumn` applies it after the usual sort, so every total, balance, lock and danger day is unchanged (display only; the golden fixture and `ledger-reorder.test.ts` check). `LedgerDay.order` = `{ ids (real lines, as drawn), movable (not another person's Private), available (two or more movable), custom (any place saved) }`. `ledgerOrderStep` / `ledgerOrderOnto` move one place or onto another line among the movable ones, the movable lines filling the places the movable lines held (a held Private line keeps its index), and say "Moved Bravo up. It is now 2 of 6." (counting every line the day draws) or "Bravo can't go any higher."; `ledgerReorderCheck(snapshot, { day, expected, order? }, now)` is what the app and the Worker run: a real column of the ledger, `expected` equal to the day as drawn (else `stale`), `order` a permutation with every held line at its index, at most `LEDGER_ORDER_MAX_LINES`, and its plan is one place per line (`sortOrder: null` for the usual order). `ledgerWithPlaces(snapshot, places)` (and `withSortOrder(fact, place)`) lay places onto a snapshot's facts without changing anything else: what a page shows at once, before the server has answered, and how a read answered before a save landed is put right; `LEDGER_REORDERED` is the audit line's words. The wire shapes are `ledgerReorderBodySchema` / `ledgerReorderAnswerSchema`.
- **The Lynx Ledger** (`ledger.ts`, `ledger-days.ts`, `ledger-columns.ts`, `ledger-view.ts`, `ledger-add.ts`, `ledger-edit.ts`, `ledger-move.ts`; MR-107 to MR-117 and MR-119; ADR 0016's pattern):
  `ledgerView(snapshot, now, focusDate?)` is the page as words: header (checking today, lowest day ahead), Open total, the
  danger list and its button tone, five day columns (weekends and a bank holiday fold into the next bank day; each column
  has tags, In/Out, an end-of-day balance with tone and words, entries with marks, a lock, and an Add button with its
  reason) and the navigation with its limits. A `LedgerSnapshot` is a `DashboardSnapshot` plus `entryFacts` (per-entry
  owner, private, locked-by-bank, was-amount, bank id), kept beside the forecast entries. `redactLedgerFor(snapshot, viewerId)`
  withholds another person's private notes (the server does it; the view also hides them defensively). The day lock is
  `isLockedDay` plus no unplaced recurring lines; the bank's balance for the day is `bankBalanceForDayLock` in
  `ledger-columns.ts` (today's posted balance less the bank's own Posted lines after the day; none after today, so a
  future day never locks). The Worker's day lock (`lockedDays`) is the same rule: change both together. `ledgerAddForm` / `ledgerAddCheck` reuse `addDraft` (partner.ts) so the rules are not forked. `checkLedgerFields`
  (ledger-add.ts) is the one field check the add and edit forms share. `ledger-edit.ts` is edit, Private and remove:
  `ledgerEditForm(snapshot, entryId, now)` is the form as words (mode open / locked / withheld, title, facts, the reason
  banner, each field's hint and whether it is open, the Remove block); `ledgerEditCheck`, `ledgerPrivateCheck` and
  `ledgerRemoveCheck` answer ok with a plan or refuse (a `fields` refusal carries a problem per field, the first field
  and a summary; a `refused` one a message); `applyLedgerWrite` / `ledgerEntryState` are what a source runs and what an
  Undo restores. `LEDGER_AUDIT_NOTES` are the only audit words (content-free). `LedgerEntryFacts.neededNote` keeps a
  bare Venmo's note open after it is filled in (MR-116); the pull also sets it on a bank line no alias or movement named (`PullAdd.neededNote`), and a locked bank line with no envelope keeps its envelope open too (`LedgerPrivateRequest.envelopeId`; `ledgerPrivateCheck` takes `now` for the envelope list). `LedgerEntryFacts.postedOn` (bank entries only) is the bank's posted day: `postedNote` ("Posted Wed Dec 2") when it differs from the day and the column the entry sits in, and a "Bank posted it" line in the read-only facts (locked or someone else's Private); typed entries never show either, Private entries keep them (a date only); it changes no balance, lock or placement (MR-109). Fixtures: `packages/mocks/src/ledger.ts`.
- **The Settings editor** (`settings-page.ts`, `settings-wire.ts`; MR-121; `docs/settings-page.md`): `SETTING_SPECS` is the catalog of every key the app reads (label, type, validation, plain help, group, featured, required, sensitive); `SEALED_SETTING_KEYS` are never offered. `settingsSnapshotOf` builds the page's data from stored rows (the admin's phone masked through `settingRecordOf` / `maskSetting`; `settingVersion` is the stale-save stamp `<rows>@<newest day>`), `settingsPage(snapshot)` words it (value in force, history, what starts later, the groups), `settingFormStart` opens a form and `settingFormCheck` is the one check the page and the Worker both run: a good change (request, stored text, summary, warnings, and a `confirm` when going to live), refused (a message per field), stale or unknown. Money is typed as dollars and stored as cents; the hours go through `jobScheduleProblems`. A blank, a past day and a day more than `MAX_SETTING_AHEAD_DAYS` ahead are refused in a save. `settingVersion` is now `<rows>@<newest day>#<fingerprint of every day=value>` so an edit moves it. **Turn off / edit / remove:** `settingOffCheck` (optional keys only: a blank row from a day; `TURNED_OFF` is how a blank reads), `settingEditStart` + `settingEditCheck` (a row strictly after today; value only; kind `gone` when it isn't waiting) and `settingRemoveCheck` (the question's words); `maskedSettingValue` masks a sensitive key's value (a blank stays blank) for the editor and the old `GET /api/settings` list. `SetAsideAmount.off` is a turned-off set-aside in the forecast's history. Mutation-swept in `test/settings-actions.test.ts`; wire bodies/answers in `settings-wire.ts`. The phone's digits are never in a summary, a message or a view.
  bare Venmo's note open after it is filled in (MR-116); the pull also sets it on a bank line no alias or movement named (`PullAdd.neededNote`), and a locked line (bank or typed, but not a recurring item's typed line) with no envelope keeps its envelope open too (`LedgerPrivateRequest.envelopeId`; `ledgerPrivateCheck` takes `now` for the envelope list); a locked line with an empty note has its note open (`isNameless`), and the lock banner says `UNLOCK_WORDS` (no unlock is built; the Worker's unlock routes are stubs). `LedgerEntryFacts.postedOn` (bank entries only) is the bank's posted day: `postedNote` ("Posted Wed Dec 2") when it differs from the day and the column the entry sits in, and a "Bank posted it" line in the read-only facts (locked or someone else's Private); typed entries never show either, Private entries keep them (a date only); it changes no balance, lock or placement (MR-109). Fixtures: `packages/mocks/src/ledger.ts`.
- **Wire schemas** (`wire.ts`, import `@home-budget/core/wire`; the only place core depends on Zod): the two snapshots, the write
  requests and their answers as `z.ZodType<CoreType>`. The Worker validates bodies with them, the app parses answers with them. Cents in a request are bounded (`MAX_REQUEST_CENTS`, $10,000,000). Zod runs `jitless` (set at the top of `wire.ts`): the app's CSP forbids `eval`. Optional
  fields use `exactOptional`; a day is checked with `isIsoDate`. `packages/mocks/test/wire.test.ts` round-trips core's own output.
- **Hourly job dispatcher** (`job-dispatch.ts`, `docs/hourly-jobs.md`): `dueJobs({ now, timeZone, schedule, mode, lastRuns })`
  says which of the pulls (1 to 4 a day), the job-health check and the backup are due at the household's local hour.
  A slot is `'YYYY-MM-DDTHH'` (the scheduled hour); a job's slot is its latest one at or before local now, due when later
  than `lastRuns[job]` and within `CATCH_UP_HOURS`. Skipped spring-forward hours run at the next hour, a repeated
  fall-back hour is one slot, and `off` returns no pulls. The caller records each run's slot; core never reads a clock. **Overdue pull** (`pull-overdue.ts`, MR-170): `pullOverdue({ now, timeZone, mode, pullHours, lastGoodPullAt })` lists the pull slots missed since the last good pull (more than `PULL_GRACE_MINUTES` = 90 late, looking back `OVERDUE_LOOKBACK_DAYS` = 14); nothing for mode `off` or no good pull ever; same refusals as `dueJobs`.
- Tests use made-up dates and zones only. Tests run in Node (`vitest.config.ts`).
- **History import** (`import.ts`, `import/`; `@home-budget/core/import`; `docs/import.md`, ADR 0017): the pure part of the one-time spreadsheet import. No files, no database, no clock: a read `Workbook` comes in (the script's xlsx reader makes it), plain values go out. `workbook.ts` the cell/sheet shapes and address, date-serial and cents helpers; `grid.ts` a month tab (a day-per-column grid; summary rows found by formula, else the old fixed rows; fills and underline become marks); `tables.ts` the list tabs by header name; `plan.ts` `buildImportPlan` (the app's own rules for merchants, owners, tags, schedules; never throws on bad data: a problem is a rejected row or a notice; rows point at each other by position, envelope ids `new:<tag>`); `check.ts` the one-time check; `review.ts` the review list; `compare.ts` the dry-run reconcile against the cell marks; `report.ts` their text; `bank-lines.ts` the bank lines CSV; `history.ts` the start month's other half: the shared reconcile run and the entries the bank file adds (tab `Bank file`, never in the Sheet's balances or the compare). Every non-blank row ends loaded, rejected with a reason or left out with a reason. Marks: dark fill = cleared, underline = added by reconcile, yellow = amount changed to the bank's (`statusOf`). Tests: small hand-built sheets in `test/import`; the whole path on the fictional download in `packages/mocks/test/sheet-download.test.ts`. Learn the layout from the download's structure, never copy a real sheet's names, amounts or words into a test. Keep notes out of `src/` (coverage reads everything there).
