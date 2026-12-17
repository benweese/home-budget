# 0038. Debts: the payoff plan is pure maths in core, in cents and basis points

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

The household owes money in several forms (cards, car and other loans, a store deal that charges back interest if it is not paid
by a deadline, payment plans, a person) and nothing said when it would be paid off or what to do with extra money. The family
loan already computes itself from tags and is a different thing.

## Decision

- **A debt has a kind**, and the kind decides which fields it has and whether it takes extra money (MR-390). A field the kind
  doesn't use is refused, never dropped.
- **Cents and basis points, no floats.** A rate is an integer number of basis points and a month's interest is
  `round-half-up(balance * apr / 120000)`. Nothing stored is a float, and the maths lives only in `packages/core`.
- **One simulation, two orders.** `simulatePayoff` plays every active debt forward month by month (at most 600) paying the
  minimums, then the extra. The main plan serves store deals that must clear by a deadline first, then the highest rate; the
  snowball (smallest balance first, deadlines ignored) is computed by the same code and returned beside it. A freed payment goes
  into the extra pool the same month.
- **A missed deadline is a result, not an error.** The interest the deal held back (what the owner typed from the statement, plus
  what the plan counts since) is added to the balance and a warning is returned. The month it is charged, that month's interest also runs on the balance plus
  the deferred interest (the charge comes first, then the month's interest). A store deal with no deadline is not in a deal. A plan that cannot finish in 600 months is
  returned as "never pays off" with the debts named.
- **Reminders and the page are pure too.** `promoReminders` takes the paychecks left as a number the caller counts from the
  schedule; `debtsPage` returns every word and sum for the page.
- **Nothing is deleted.** A paid-off debt keeps its row with a status and a day.
- **The family loan is not migrated** into debts here. It keeps computing from its tags; moving it is a possible later step.

## Consequences

- The Worker and the app only store and show what core returns; they add no maths.
- The plan is month-based and approximate to a day: a deal paid on a day inside its last month counts as on time only if the
  month's day is on or before the deadline.
- Interest is simple monthly interest on the balance before the month's payment, as most statements show it. A lender that
  charges daily interest will differ by a few cents a month.
- Deferred interest follows the typed statement amount; the plan does not know a lender's own rules (for example one that waives
  it when the balance is under a threshold).
