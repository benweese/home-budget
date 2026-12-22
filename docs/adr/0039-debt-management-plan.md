# 0039. Debt management plan: one agency payment that splits across enrolled debts

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

A debt management plan is one monthly payment to an agency, which pays several cards and loans at lowered rates. The
household still has debts outside it. The Debts page needs to show both without double counting.

## Decision

- **A plan is its own table** (`debt_plans`, migration 0052), never deleted, with at most one active (a unique partial index).
  It may point at the one existing bill that pays it; it never creates a recurring item.
- **Enrolment is a column on the debt** (`debts.plan_id`), written by the existing add and change writes. An enrolled debt
  keeps its own rate and monthly amount fields, now holding what the agency gave: the plan rate and the plan amount.
  Only credit cards and loans with an end day can be enrolled, and an enrolled debt has no bill link of its own.
- **The plan's payment is derived**: the sum of the amounts of its open enrolled debts that still owe something (a $0.00 debt is dropped, as the run drops it). Nothing is stored twice.
- **Core maths (MR-480 to MR-483).** Enrolled debts are never payoff targets and take no extra money from the pool. Money an
  enrolled debt frees rolls to the other open enrolled debts (smallest balance first, then higher plan rate, then id, or highest rate
  first when the plan's rollover order says so: MR-488, migration 0054), in
  avalanche and snowball alike, and never into the outside pool. A household with no plan gets exactly the numbers it had before.
- **Ending needs every enrolled debt paid off**, and then ends the plan's bill the way paying a debt off does. Paying off an
  enrolled debt touches no bill.
- **Admin writes, everyone reads**, like the rest of Debts. Plan audit lines hold no content (no name).

## Consequences

- The rollover rule is an assumption (agencies differ), stated on the page's docs. It is unverified, so the admin picks the order per
  plan (smallest balance first by default, or highest rate first); it is a model and the real split is whatever amounts the admin types.
- An enrolled account is closed: tagged money in is ignored for a plan debt (only payments lower its live balance). A refund-style credit is not modelled.
- The agency's fee is not modelled; the plan rate is typed, not verified.
