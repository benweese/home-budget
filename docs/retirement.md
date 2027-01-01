# Retirement

A place to see **what the household may have to live on when it stops working**: 401(k), 403(b) and IRA balances, what goes in each
month, and Social Security estimates from ssa.gov. Every figure is in **today's dollars** and is shown as a **range**
([MR-540 to MR-550 and MR-590 to MR-593](./money-rules), [ADR 0051](./adr/0051-retirement-ranges-in-todays-dollars)). It is a rule of thumb, not advice.

## In plain words

- **Each person** has a birth month (the month and year, never the day), a retirement age (65 unless changed) and their accounts.
- **Each account** is a 401(k) or 403(b), or an IRA, with its balance. The balance is typed each month, or filled by the bank pull
  when the bank shows the account.
- **On a 401(k) or 403(b)** you enter your percent of pay, the company's percent and your salary before tax. The monthly money is
  worked out from them. Without the salary nothing is counted, and the page says so. **An IRA** takes a monthly amount instead.
- **Deposits are read off a linked account's own bank lines**, so they needn't be typed: after a full month with two deposit days,
  the average of up to the last three full months stands in for the figures from pay or the typed one. A bank that sends no lines,
  or words them in a way the app doesn't know, leaves those in charge. The account says which it is using, and the admin can open the latest
  lines to see what counted.
- **Only the admin sees the percents and salary.** Both people see the monthly money they come to.
- **Social Security** is typed once a year from your statement at ssa.gov: the monthly amount claiming at 62, 67 and 70.
- **The assumptions** (the admin's to change): growth after inflation 4% a year, low and high 2% either side, 4% of the savings
  taken each year, and a low case for Social Security of 78% of the estimate.
- **Where those come from** (checked December 2026). Growth: [J.P. Morgan's 2027 long-term forecast](https://am.jpmorgan.com/us/en/asset-management/adv/about-us/media/press-releases/jp-morgan-releases-2027-long-term-capital-market-assumptions/)
  is 7% a year for a 60/40 mix with 2.6% global inflation; 4% after inflation is that, rounded down. Withdrawal: the 4% rule of thumb;
  [Morningstar's 2027 research](https://www.morningstar.com/retirement/why-starting-safe-withdrawal-rates-are-looking-better-2027-retirees)
  puts a new retiree's starting rate at 4.1%. Social Security: the [2026 Trustees Report](https://www.ssa.gov/oact/tr/2026/II_A_highlights.html).
- **Nothing missing is shown as zero.** With no birth month, balance or estimate the page says what to add.
- **Both people** read it; only the admin changes it.

## Using the Retirement page

**Retirement** is a row in **Goals** (`/retirement`), for both people. A Member reads it and has nothing to press but the
retirement age sliders.

- **Together** shows the household's monthly income estimate and its savings at retirement. It assumes each person has retired at the
  age on their own slider, and says who is left out or counted only in part.
- **Each person** has a **retirement age** slider from 55 to 70. Moving it reworks their figures at once and saves nothing; the admin
  can save it as the target. Below it are the monthly income estimate, the savings at retirement (low, middle and high), what comes
  from the savings and from Social Security, and the claim age (retiring before 62 claims at 62).
- **Add an account** (admin) asks for a name, the kind, the percents of pay and salary (or an IRA's monthly amount), the last 4 digits at the bank if you want the pull to
  fill the balance, and the balance now if you have it.
- **Update balance** (admin) types this month's balance. A balance more than 35 days old says to update it.
- **Remove** (admin) asks first. The account leaves the figures; what was typed is kept.
- **Contribution limits:** if your own contributions for the year are over the IRS limit for your age, the page says by how much.
- **Each January** the admin is asked to "Pull Social Security estimates from ssa.gov", on this page and on the To do card's
  reminders due, until this year's are entered.

## Where it lives

- `packages/core/src/retirement/`: `math.ts` (growth, months, Social Security), `limits.ts` (contribution limits by year, with their
  sources; add a year there), `checks.ts`, `page.ts` (`retirementPage`, the view model, run again as a slider moves), `reminder.ts`,
  `wire.ts`. Which bank account fills which account is
  `packages/core/src/bank-link.ts`, shared with debts and college. `packages/core/src/deposits.ts` reads the deposits.
- `apps/worker/src/api/`: `retirement-data.ts`, `retirement-writes.ts` and `routes/retirement.ts`;
  `apps/worker/src/pull/linked.ts` saves the bank's balances and `pull/deposits.ts` the lines after a live pull.
- `apps/web/src/pages/retirement/`: `retirement-controller.ts`, `retirement-form.ts`, `RetirementPage.tsx`, `retirement-words.ts`.
  The mock is `data/mock-retirement.ts` (`?retirement=list|empty|over|due|stale`).
- Tables (migration 0063): `retirement_profiles`, `retirement_accounts`, `retirement_balances`, `retirement_estimates` and
  `retirement_assumptions` ([data model](./data-model)); migration 0069 adds `retirement_pay`, `deposit_feeds` and `deposit_lines`.

## The API (Worker)

All routes sit under `/api/retirement`; the shapes are the schemas in `packages/core/src/retirement/wire.ts`.

| Route                                       | Who              | Body                                |
| ------------------------------------------- | ---------------- | ----------------------------------- |
| `GET /api/retirement`                       | everyone         |                                     |
| `PUT /api/retirement/people/:id`            | admin (403 else) | `retirementProfileBodySchema`       |
| `POST /api/retirement/accounts`             | admin            | `retirementAccountCreateBodySchema` |
| `PATCH /api/retirement/accounts/:id`        | admin            | `retirementAccountEditBodySchema`   |
| `POST /api/retirement/accounts/:id/archive` | admin            | `retirementAccountRemoveBodySchema` |
| `POST /api/retirement/accounts/:id/balance` | admin            | `retirementBalanceBodySchema`       |
| `POST /api/retirement/estimates`            | admin            | `retirementEstimateBodySchema`      |
| `PUT /api/retirement/assumptions`           | admin            | `retirementAssumptionsBodySchema`   |

- `GET` answers `{ snapshot, meta, canEdit }`. The page works its figures out from the snapshot with core's `retirementPage`, so a
  slider needs no request. A Member is never sent an account's last 4.
- A write answers 200 with `saved`, `refused` (core's words per field), `stale` or `gone`. Each takes a request id and, for a change,
  the `basis` from `meta`; a repeat of the same press writes once.
