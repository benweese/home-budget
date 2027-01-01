# 0051. Retirement: ranges in today's dollars, worked out in core

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

The household wants to see what its retirement savings and Social Security may make a month. Every input is a guess or goes stale:
growth, inflation, what Social Security will pay, and the balances themselves. A single figure would look more certain than it is.

## Decision

- **Today's dollars.** The growth rate is the return **after inflation**, and Social Security is entered as ssa.gov states it. No
  inflation rate is kept, and no figure is in future dollars.
- **Always a range.** Savings are projected at the growth rate and a spread either side; Social Security from a share of the
  estimate (78% by default, from the 2026 Trustees Report) to all of it. Low adds to low and high to high.
- **Whole cents, month by month.** The same rounding as debt interest (half up, per month). No floats are carried.
- **Pure maths in core, run in the browser too.** The server sends what was entered (and a workplace plan's monthly money, worked out from its pay); `retirementPage` makes the figures, so a
  retirement age slider moves them without a request and the two can't disagree.
- **The bank's balance is a separate step after the pull.** It has its own write, after the reconcile's has been saved, inside its
  own `try`. A failure says so in the pull's one line and changes nothing else. It takes a bank account only when exactly one
  unclaimed account matches, never one a household account or card could be, and never moves a link once made.
  A wrong or missing match only costs typing the balance.
- **Nothing missing is zero**, and only the month and year of a birth date are kept.

## Consequences

- The figures are a rule of thumb: taxes, pensions, spousal and survivor benefits and required withdrawals are not modelled.
- Contribution limits are a table in the code and need a new row each year; until then the newest is used and named.
- Social Security between the entered ages is a straight line, which is close to but not exactly the agency's own steps.
