# College

What college may cost for each kid, and what their 529 savings may cover. One page for the household: both people read it, only the admin
changes it. In **Goals** the page is **College** (`/college`), after Retirement. Every figure is an estimate.

## In plain words

- A **kid** has a name you type, a **birth month and year** (never the day), a **goal** (Community college is 2 years, Four-year college is 4;
  **Undecided** is planned as four-year, and the page says so), an optional **start year**, the **529 balance** with the day it was read, the
  **monthly saving** and an optional **cost per year**.
- College starts in the **fall** of the year the kid turns 18 (born January to August) or 19 (born September to December), unless you type a
  start year.
- Projections are **ranges**: savings growth at 2 points below the rate, at the rate and 2 points above.
- Every yearly cost says which school year's prices it is in ("2026–27 prices"). A cost you add or change counts as the school year running
  now (it starts September 1); one you leave alone keeps its year. Later school years are raised from that year, so totals don't move just
  because September 1 passed.
- Changing only a kid's 529 balance sets **Balance as of** to today, so the growth and deposits already in the new figure aren't counted again.
  A date you typed yourself is left alone.
- For each kid the page says when college starts, what it may cost in all, what may be saved by then, whether that covers it, and **the monthly
  saving that would cover it** at the middle rate.
- **School years** lists every year from the first in college to the last: who is in college, the cost, what savings cover and what is still to
  pay. A year with two or more kids in college at once says so in words. A kid who has finished is left out, and a year the balance already
  counts shows a note instead of figures.
- **The balance can come from the bank:** type the **last 4 digits** of the 529 account and the bank pull fills the balance and its day when exactly one
  account ends in them ([MR-567](./money-rules#college)). A figure you type holds for its day (a first pull after you add the last 4 may replace it).
- **So can the monthly saving:** once a linked account has shown deposits on two days in a full month, the bank's usual month stands in
  for the typed figure, and the card says so. The admin can open the latest lines to see what counted. A 529 provider that sends no
  lines leaves the typed figure in charge.
- **Assumptions** (the admin can change them): how fast savings grow (5.00%), how fast college costs rise (3.00%), and a year's cost for
  a four-year college ($26,720.00) and a community college ($15,470.00), both in 2026–27 prices.

## Where the starting costs come from

College Board 2026-27 national averages, before financial aid:

| Goal                            | Tuition and fees                       | Housing and food            | A year     |
| ------------------------------- | -------------------------------------- | --------------------------- | ---------- |
| Four-year college (public)      | $12,290 (published, in-state students) | $14,430                     | $26,720.00 |
| Community college (public, two) | $4,210 (published, in-district)        | $11,260 (living off campus) | $15,470.00 |

Sources, both from College Board's _Trends in College Pricing 2026_:

- [Trends in College Pricing and Student Aid 2026](https://research.collegeboard.org/media/pdf/trends-in-college-pricing-and-student-aid-2026.pdf) (the report)
- [Trends in College Pricing: highlights](https://research.collegeboard.org/trends/college-pricing/highlights)

They are averages of published prices. What a family pays after grants is usually different, and a private or out-of-state college usually
costs more: type the cost per year on the kid when you know better.

## Rules

[MR-560 to MR-566](./money-rules#college) have the rules and worked examples: the start year and length (MR-560), a school year's cost (MR-561),
how savings grow and are spent (MR-562), the range (MR-563), the monthly saving that covers it (MR-564), the household's years (MR-565) and what
is kept and who changes it (MR-566). The bank's balance is MR-567 and its deposits MR-594 (read by MR-590 and MR-591).

## Where it lives

- `packages/core`: `college.ts` (the sums and the two checks), `college-page.ts` (the page's view model) and `college-wire.ts` (the shapes that
  cross the wire).
- `apps/worker`: tables `college_kids` and `college_assumptions` (migration `0066_college.sql`, with triggers that refuse a delete or a
  replace), routes `GET /api/college`, `POST /api/college/kids`, `PATCH /api/college/kids/:id`, `POST /api/college/kids/:id/remove` and
  `PUT /api/college/assumptions` (every write is the admin's).
- `apps/web`: `pages/college/`, the gallery's College states, and the data source's `college`, `addCollegeKid`, `editCollegeKid`,
  `removeCollegeKid` and `saveCollegeAssumptions` (mock: `?college=list|empty|edges`).

## Known limits

- Taxes, financial aid, scholarships, loans and the 529's own rules (limits, penalties, which costs qualify) are not worked out.
- The balance is typed in, or comes from the bank by the account's last 4. A 529 your bank connection can't see has to be typed: read it again now and
  then. A last 4 that a household account, a card or another row shares is never matched.
- Each kid's 529 is their own: money left over in one is not moved to another.
- A year's whole cost leaves the savings each September; in real life it is paid a term at a time.
- Nothing from this page goes to Bob, Discord, the dashboard or the forecast. The monthly saving is not a bill and is not set aside in an
  envelope.
- The change history lists these edits under "Other", and never names a kid, a birth month or an amount.
- The Worker's demo data has no College rows: a fresh database starts with an empty list.
