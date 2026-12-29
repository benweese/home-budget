# Debts

A place to list what the household owes and see **when it will be paid off**: cards, loans, store deals with a deadline, payment
plans and money owed to a person. The app works out the dates and amounts ([MR-420 to MR-425](./money-rules)); nobody has to do
the arithmetic. The pure maths and the page's words are in `packages/core`, the saved list and its API in the Worker, and the page itself in `apps/web`.

## In plain words

- **Each debt** has a name, a kind, what is owed (and the day that was typed in), the monthly payment, and the yearly rate where it has one. A loan or fixed
  payments have an **end day**; a store deal has a **deadline** and the interest built up so far (from the statement).
- **The payoff plan** pays every minimum each month, then puts the extra money (an amount the household sets aside each month) on
  the debts that take it. A store deal that must be cleared by its deadline is looked after first; the rest goes to the
  **highest rate first**. When a debt is paid off its payment goes on to the next one. The plan is shown beside **paying the
  smallest balance first**, with what the first saves in interest.
- **A missed store-deal deadline** adds the interest it held back to what you owe, and the plan says so in a warning. That
  month's interest is worked out on the new, larger balance. A store deal with no deadline is not a deal: its rate runs from the
  start.
- **A debt with no set payment** is left out of the date with a warning, and the page then says "All debts with a set payment
  are paid off in ..." rather than "Debt-free". The interest saved over the smallest-balance-first plan is shown only when both
  plans pay everything off.
- **A debt that is never paid off** (the payment does not beat the interest) says so and gives no date.
- **Reminders** for a store deal come at 60 and 30 days before the deadline, and after it, with what to set aside from each
  paycheck left.
- **Both people** see every debt; only the admin adds or changes one, or marks it paid off. Nothing is deleted: a paid-off debt
  keeps its row, with the day it was paid.
- **The family loan is here** (MR-137): a debt of the kind "Owed to a person" with "This is the family loan" ticked. Its balance is live:
  what was typed, plus the Ledger's family-loan lines (borrowed adds, paid back takes off) after that day, up to today, held at
  $0.00 on this page if more was paid back than was owed (the dashboard's Owed card says who owes whom). Saving it again with a
  balance starts it over from today. Only one active debt can be the family loan. A store or Apple card is a debt entered by hand
  and never a ledger line. It may have a tag like any other debt (below); the Money movements words keep working beside it, and a line both
  read counts once.

## Balances from the bank

Any debt but money owed to a person may carry the **last 4 digits** of its account at the bank ([MR-551](./money-rules)). After a live bank pull the
debt takes that account's balance as what is owed, and its card says the balance is from the bank.

- One match or nothing: two bank accounts ending the same way, or two rows wanting one account, change nothing. A debt may be found by a card's last 4,
  never by the last 4 of a household account.
- A figure you type wins for the day you typed it; a later day from the bank replaces it. The one exception: a first pull after you add the last 4
  may replace a figure typed the same day.
- A bank balance already holds every payment, so tagged Ledger lines stop moving it until a balance is typed again.
- Typing a balance always works.

## What the bank account says

A debt with a bank account also keeps that account's posted lines, from the same pull: no extra call to the bank. They are never
Ledger lines and never change checking. The debt's card then says:

- **Was the agency's payment made?** ([MR-620](./money-rules#debt-accounts)) For a plan debt with a payment day. A payment within 10 days
  before the pay day or later counts, and it may be up to $1.00 short. With none 5 days past the pay day the card says so, the
  [flags](./flags) raise it and Discord is told once.
- **Interest and fees** this month and this year ([MR-621](./money-rules#debt-accounts)).
- **New charges on a closed card** ([MR-622](./money-rules#debt-accounts)): any purchase on a debt in the plan in the last 30 days.
- **Ahead of or behind the estimate** ([MR-623](./money-rules#debt-accounts)): the payoff plan's date, run on the real balance, against
  the agency's payoff date. Within a month is on track.

## A debt's tag

A debt may have a **tag**, so Ledger payments and charges tagged with it move that debt's live balance, the way the family loan's Money movements lines move its balance
([MR-484 to MR-487](./money-rules)). It is the same idea as an envelope's tag: a word typed after `#` in a note.

- **Set it** (admin) in the add or change form: **Tag (optional)**, a hint under it and the word without the `#`. It has the tag list's shape (lower case letters and
  hyphens, up to 30 characters). It must mean nothing else yet: an envelope's, a fund's, a person's, `#none` or another debt's is refused in
  plain words under the field, and a private envelope's word is refused without saying what it is. A word that is only on the Tags page is free: once the debt takes it, notes read it as the debt, so archive the list tag (Insights stops totalling it). A paid-off debt keeps its tag. **The family loan takes one too:**
  a tagged line moves it like any debt's, its Money movements lines (without the tag) still count, and a line both read counts once, by its tag.
- **Live balance:** a tagged debt shows **the balance that was typed plus the tagged Ledger lines dated on the day it was typed or later, up to today**. Money out of
  checking with the tag is a payment and lowers it; money in raises it (an assumption: a charge or the reversal of a payment). **A debt in the debt management plan is a closed account:** only a payment lowers it, and tagged money in is ignored (it neither raises nor lowers it); its card and the form say so. The typed number is what was owed before the day shown, so a line dated that day or later counts and a line from the day before is already in it (a payment logged on the typed day before the save counts twice: type the balance as it stood before that day's lines, or save first). A Planned line and a line after today wait, and the page holds the balance at $0.00. The card says "Balance as of Dec 1, 2026 plus tagged Ledger lines",
  shows the tag and one line on what it does.
- **One payment, many debts:** a note splits an amount by tag as it does for envelopes: `Agency payment #plana:120 #planb` on $200.00 puts $120.00 on Plan A and $80.00
  on Plan B (the bare tag takes the rest, the parts must add up). A debt's tag in a split takes its part out of the envelopes, like `#none`.
- **The payoff plan and the plan summary run on the live balance**, so a payment tagged today shortens the date at once.
- **Saving the debt again** with the live number (or a changed tag) starts the count over from today; a line from before the tag was set is never pulled in.

## A debt management plan

A debt management plan is money an agency takes from checking each month, in one or two pulls, and splits across the cards and loans in the plan at
lowered rates ([MR-480 to MR-483, MR-508 and MR-509](./money-rules), [ADR 0039](./adr/0039-debt-management-plan)). The household still has debts outside it.

- **Set up** (admin): "Set up a debt management plan" asks for a name (up to 60 characters) and up to two **pulls from checking** (MR-508). For each
  one, pick a bill that is already on the Recurring items list, or **Add it for me** with an amount and a day of the month, which adds a monthly bill
  named after the plan. The bill holds the amount and the day, so the forecast counts each pull once: change them on the Recurring items page. There is
  at most one active plan; end it before setting up another.
- **Or start from a debt:** tick "A debt management agency handles this one" on a credit card or loan when there is no plan yet, give the agency's name,
  and saving sets up the plan (add its pulls under Change plan).
- **Put a debt in the plan** by ticking "In the &lt;plan name&gt; plan" when adding or changing a credit card or a loan with an end day. The rate and
  monthly payment you type then are the plan's ("Rate in the plan (%)", "Monthly amount in the plan"; a rate of 0 is fine), and a bill link of the
  debt's own is not offered. You may also type the **day of the month the agency pays it** and the **agency's estimated payoff date** (MR-509): both
  are only shown. Unticking takes the debt out of the plan and clears those two.
- **What the plan shows:** each pull's amount and day (both people; the bill's name is the admin's), what goes to the debts each month (the sum of the
  monthly amounts of its open debts that still owe something; a $0.00 debt drops out), the date the plan is debt free, the interest inside the plan and
  each debt's rate, amount, payoff and what the agency lists. The pulls and the debts' amounts are not compared.
- **The plan and the rest:** debts in the plan are never the target of extra money. When one of them is paid off, its amount rolls to the other open debts in the
  plan, never to the debts outside it. Which one gets it is the plan's **Where a paid-off debt's payment goes** setting (MR-488, the admin sets it under Change plan): **smallest balance first** (the default) or **highest rate first**. Your agency decides, so match what it does; the setting is only a model and the real split is whatever amounts you type. A household with no plan gets the same dates it did before.
- **End plan** (admin) is available once every debt in the plan is paid off; it asks first, on the page, then ends the plan's bills, including a rule that a not-yet-started change is about to replace. An ended plan stays on record
  and can't be changed. Marking a plan debt paid off touches no bill.
- Everyone reads the plan; only the admin changes it.

## How the plan works

| Kind             | Plain name           | Rate               | Ends             | Takes extra money    |
| ---------------- | -------------------- | ------------------ | ---------------- | -------------------- |
| `fixed_term`     | Fixed payments       | optional (none)    | end day          | no                   |
| `installment`    | Loan with an end day | yes                | end day          | yes                  |
| `revolving`      | Credit card          | yes                | no               | yes                  |
| `promo_purchase` | Store deal           | yes (charged back) | deadline         | yes (deadline first) |
| `managed_plan`   | Payment plan         | optional           | optional end day | no                   |
| `informal`       | Owed to a person     | none               | none             | no                   |

- Money is whole cents and a rate is whole basis points (2499 is 24.99%). A month's interest is the balance times the rate over
  120,000, a half cent rounding up.
- The plan plays forward month by month for at most 600 months. Month `m` falls on the same day of the month as today, `m`
  months on.
- A store deal needs its balance divided by the months left each month to be cleared on time. In the main plan the deals needing
  the most get their share of the extra money first.
- **The end day is shown only.** The plan runs on the balance, the rate and the payment; it never reads a debt's end day, so a
  payment too small to finish by that day still shows its real payoff date.
- Money owed to a person takes a blank rate or 0; any other rate is refused.
- The snowball plan ignores deadlines on purpose, so its warnings show what going by balance alone would cost.

## Where it lives

- `packages/core/src/debts.ts`: the kinds, `debtCheck`, `monthlyInterestCents`, `addMonthsClamped`, `promoReminders`.
- `packages/core/src/debts-payoff.ts`: `simulatePayoff` and the plan it returns.
- `packages/core/src/debts-page.ts`: `debtsPage`, the page's view model, for an admin or a member.
- Tests: `packages/core/test/debts*.test.ts`, and the golden fixtures for MR-420 to MR-425 in `packages/mocks/test/golden.test.ts`.
- `packages/core/src/debt-tag.ts`: `debtTagMoves` (what a line does to each debt it names), `debtLiveCents` (the live balance, reusing `familyLoanOwed`), `debtTagProblem`, `debtTagWords`.
  The split reader is `readNoteTags` with `vocabulary.debts` (`packages/core/src/tags.ts`).
- `packages/core/src/debt-plans.ts`: `debtPlanCheck`, `planSummary`, `planBillWords`, `planPulls`, `planPullFields`, `newPlanPullsCheck`.
- `packages/core/src/bank-link.ts`: which bank account fills which debt, retirement account or 529 (`bankLinkBalances`, `bankBalanceWins`).
- `packages/core/src/debt-bank.ts`: `paymentCheck`, `cardLineKind`, `cardTotals`, `closedCardCharges`, `payoffProgress`;
  `debt-watch.ts` puts them together for the page (`debtWatchRow`) and the flags (`debtAlerts`).
- `apps/worker/src/pull/debt-lines.ts` keeps the lines, `api/debt-bank-data.ts` reads them and `jobs/debt-alerts.ts` posts the ping.
- Decisions: [ADR 0038](./adr/0038-debts-and-the-payoff-plan-in-core), [ADR 0039](./adr/0039-debt-management-plan).

## Using the Debts page

**Debts** is in **Goals**, after Savings plans and Christmas. Everyone in the household can read it; only the admin sees the
buttons that add or change a debt.

- **At the top**, a store deal that ends within 60 days gets a reminder card: how many days are left, how much you owe, and how much to set aside from each
  paycheck left before the deadline to pay it in full. At 30 days it says so again, and after the deadline it says the deal has ended and to check the
  statement. The reminder always says the stage in words ("Ends within 60 days", "Ends within 30 days", "Past the deadline").
- **Totals** show what is owed in all and what the monthly payments add up to. Both are drawn as money out, red with a minus. The page says each balance is
  what was last typed in, on the day shown on its card, and that the plan counts from today.
- **The payoff plan** says in a sentence when everything is paid off, or that it never is at these payments. Type an amount in **Extra each month** to see
  the date move as you type (a screen reader is told the new plan when you leave the field, not at each key); the plan is worked out on the page from the same maths the server uses, so nothing is saved by trying a number. Under it, two
  ways to pay are side by side: **Highest rate first** (the plan) and **Smallest balance first**, each with its date, the time left, the interest and the
  order the debts are cleared. Warnings are in plain words: a debt with no set payment is left out of the date, and a missed store-deal deadline says what
  was added back.
- **Each debt** is a card: its name, its kind in words, what is owed, a small line such as "Balance as of Dec 1, 2026" (the day the balance was last typed in, in the household's time zone; saving a change that leaves the balance alone keeps the day; a paid-off debt has no such line; nothing says a balance is out of date), the payment, the rate and the deadline or last day. A store deal shows how many days
  its deal has left. A debt paid off moves to **Paid off** with the day it was paid.
- **Add a debt** (admin): pick the kind first and the form shows only what that kind has. A credit card has a rate and a payment; a loan also has the day of
  the last payment; a store deal has a deadline and the interest held back so far; a payment plan has an optional rate and end day; money owed to a person
  has no rate. Every kind but money owed to a person takes the last 4 digits at the bank. Every field has a visible label and a hint. A mistake is written under its own field and listed at the top of the form, in the same words
  the server uses. You may link the debt to a bill on the Recurring items list, so that marking it paid off also ends that bill.
- **Change** (admin) opens the same form with what is saved. If someone changed the debt meanwhile, the page says so and reads the list again.
- **Mark paid off** (admin) asks first, on the page (a group named by its question, with a button named for the debt, "Yes, mark &lt;name&gt; paid off"): it sets the balance to $0.00, ends the linked payment today and keeps the debt on the list as paid off.
  A paid-off debt cannot be changed.

## On the web (developers)

- The page is `apps/web/src/pages/debts/`: `debts-controller.ts` (signals over the data source), `DebtsPage.tsx` (a pure `DebtsView` that the gallery's
  `g-debts` states and the component tests draw), `debts-form.ts` (the typed text into cents and basis points, then core's `debtCheck`; which fields each kind
  shows is `DEBT_FORM_FIELDS`, and a test holds it to what `debtCheck` accepts) and `debts-words.ts`.
- The form has a **Tag (optional)** field on every kind (`debts-form.ts`: `tag`), and the card draws `row.tagText` ("Tag: #storecard") and `row.tagHelp` under the balance line.
  The mock (`mock-debts.ts`) reads the Ledger's lines (`readLedger`) with the debts' tags added to the note reader, so a line typed in the mock Ledger moves a mock debt; the
  `plan` household's three enrolled debts carry the tags `storecard`, `medicalcard` and `personalloan`.
- The data source has `debts(extraCents)`, `addDebt`, `editDebt` and `markDebtPaidOff`. The mock (`data/mock-debts.ts`) uses the same core checks as the
  Worker and `?debts=list|empty|promo|never|kinds|plan` picks a household (`plan` has an active plan with three debts in it). The shared contract test runs the same cases against the mock and the Worker.
- The extra money is typed on the page, and `debtsPage` runs again on the snapshot the Worker returned, so the plan moves without a request; the next read
  asks the server with the amount typed.
- The form's list of payments to link comes from the Recurring items read (admin only), minus the ones another debt uses and any paycheck. If that read
  fails the form says so and leaves an existing link as it is.

## The API (Worker)

Debts live in the `debts` table (migration 0048; the tag column, migration 0053; the bank link and the agency's day and date, 0069). All routes sit under `/api/debts`; the shapes are the schemas in
`packages/core/src/debts-api-wire.ts`, imported from `@home-budget/core/wire`.

| Route                          | Who              | Body                                           | Answer                      |
| ------------------------------ | ---------------- | ---------------------------------------------- | --------------------------- |
| `GET /api/debts?extra=<cents>` | everyone         |                                                | `debtsResponseSchema`       |
| `POST /api/debts`              | admin (403 else) | `debtCreateBodySchema`                         | `debtWriteResultSchema`     |
| `PATCH /api/debts/:id`         | admin            | `debtEditBodySchema` (with the debt's `basis`) | `debtWriteResultSchema`     |
| `POST /api/debts/:id/paid-off` | admin            | `debtPaidOffBodySchema` (with `basis`)         | `debtWriteResultSchema`     |
| `POST /api/debts/plan`         | admin            | `debtPlanCreateBodySchema`                     | `debtPlanWriteResultSchema` |
| `PATCH /api/debts/plan/:id`    | admin            | `debtPlanEditBodySchema` (with `basis`)        | `debtPlanWriteResultSchema` |
| `POST /api/debts/plan/:id/end` | admin            | `debtPlanEndBodySchema` (with `basis`)         | `debtPlanWriteResultSchema` |

- `GET` answers `{ snapshot, page, meta }`: the snapshot the maths ran on (today, every debt, `extraCents`, the paychecks left before each store
  deal's deadline), core's `debtsPage` for the caller's role (`page.canEdit`, the rows, totals, the payoff plan and `page.reminders`), and `meta` by debt id
  (`basis` to send back with a change, and the `recurringId` that pays it). `extra` is the money a month to plan with on top of the payments (default 0).
- A write answers 200 with `saved` (the debt's id), `refused` (core's words per field, plus `recurring` for the payment link), `stale` (the debt changed
  since the page read it) or `gone`. A repeat of one press (same `requestId`) gets the first answer back and writes nothing.
- **Paying off** sets the status, the day and a balance of 0, keeps the row and ends the payment rule it is linked to (its last day is today, or it is
  removed when it has not started). A paid-off debt cannot be changed.
- **Linking a payment:** a debt may point at an existing bill on the Recurring items page (not a paycheck, and not another debt's). Nothing here makes a
  recurring rule.
- **The plan's pulls:** the plan's create and change bodies take `recurringId` and `secondRecurringId` (an existing bill, or null to unlink) or
  `newPull1` and `newPull2` (`{ amountCents, day }`) to add one. A new bill is written in the same batch as the plan. A rule change on the Recurring
  page moves the plan's link to the new row.

- **The plan** is in `page.plan` (null when there is none) and `planMeta` (`basis`, the bills' ids) beside `meta`. A debt's create and change bodies take `planId`
  (the plan must be active). Ending is refused until every debt in the plan is paid off.

### Known limits

- **Debt management plan:** the agency's fee is not modelled; the plan rate and amount are typed, not verified against the agency; the rollover rule (a freed amount goes
  to the other open debts in the plan, in the order the admin picked: smallest balance first, or highest rate first) is a model of the agency, which the household has not verified, so it is only a model and the real split is whatever amounts are typed; there is one active plan at a time; interest is estimated at the typed rates; no note
  is made when the plan's pulls differ from the sum of its debts.
- **The plan's bills:** renaming the plan doesn't rename a bill it added. Unlinking a bill leaves it on the Recurring items list, still counted. "Add it
  for me" always adds a new bill, so pick the one you already have instead of adding it twice. A debt's own link to a bill does not follow a rule
  change the way the plan's links do.
- **Bank balances:** a card with a credit balance reads as owed, since the bank's sign isn't trusted. A balance is never filled when the account's last
  4 is shared. Setting a plan up from a debt saves the plan first: if the debt is then refused, the plan stays.

- A debt does not create its payment rule: it has no payment day, so adding a rule stays on the Recurring items page and the debt only links to it.
- The 60 and 30 day reminders are in `page.reminders` for the Debts page. They are not yet raised as a warning flag or in the Alerts feed.
- Two presses at once on different request ids can both pass the check; the second is `stale` in SQL (the row changed), never a double write.
- The audit history page lists debt changes under "Other".
- Ending a debt management plan ends its bills first, one at a time, then the plan. The plan's own write is refused in SQL while any debt in it is open; the check is repeated right before the bill is ended, and if a debt is put in the plan in between, the answer says the plan stays active and a bill has already ended (link a bill again under Change the plan).
- Marking a debt paid off ends its recurring item first, then writes the debt. If the debt write then loses a race (the debt changed in between), the bill stays ended and the debt stays active; a retry finds the bill already ended and finishes the debt.
- A debt's link to a bill is checked when it is made or changed. Once saved, a bill later removed on the Recurring page does not block edits to the debt; paying the debt off finds nothing to end.
- **Debt tags:**
  - Only the line's own note counts (a person's note on a line never moves a debt, MR-270), so a bank line needs its note fixed to carry the tag.
  - A line dated before the day the balance was typed is not counted, and a line after today waits. A line dated the typed day counts, so one logged on that day before the save and also in the typed number is counted twice (the line has no time of day to tell them apart).
  - A `charged` or `pending` line counts like a posted one; only a Planned line waits.
  - A line in a private envelope still moves a debt's balance; only numbers leave, nothing readable.
  - A debt in the debt management plan ignores tagged money in (an enrolled account is closed), so a refund-style credit that should lower it is not modelled.
  - Money in raising a debt outside the plan is an assumption about what a charge looks like in checking. A line that got into the table another way (the history import, the bank) is read
    the same way, but a note whose split doesn't add up moves nothing (the Ledger refuses to save one).
  - An overpaid debt shows $0.00 and is saved as $0.00 if the debt is changed.
  - A debt's tag can't be a word that a Settings spelling already gives an envelope or a person (it is refused in words), but the Settings spelling check doesn't know debt tags: a spelling added later that matches a debt's tag is read as the envelope's.
  - Two admins saving the same new tag at once: the unique index holds, but the loser sees an error, not the words.
- **Family loan:** a Money movements line (without the debt's tag) dated on the day the balance was typed counts as already in that number, so a loan line added later for that same day isn't counted (also true after saving the debt again, which retypes the balance as of today). Saving from a stale form keeps the number it showed. An overpaid loan shows $0.00 here and is saved as $0.00 if the debt is edited. Two admins marking a family loan at once: the table's unique index holds, but the loser sees an error, not the words.
- **Bank lines:** watching starts the day the account is first linked, so earlier pay days are never warned about and earlier purchases
  are never new. Joining a plan starts the new charges over, and a change to the pay day or monthly amount starts the payment checks over.
  A payment more than about three weeks late reads as the next month's until that month's own payment posts. A purchase whose words hold
  "fee" or "penalty" (school fees, say) is read as a card fee, so it isn't listed as a new charge. Interest and fees are told apart from purchases by the bank's words, so an unusual description is read as a payment or a
  purchase. Money to the debt is read as positive. A payment check needs the bank's data to be current past the warning day; if it stops
  short, the card says so and nothing is flagged. A dry-run pull keeps nothing.
