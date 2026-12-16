# 0034. What if is the forecast with changes tried on a copy, and nothing is saved

- **Status:** Accepted (the runway part is changed by [0035](./0035-what-if-runway-follows-the-scenario-links-and-cuts))
- **Date:** 2026-12-13

## Context

The household wants to ask "what if" without touching real data: a raise, a job loss, a skipped bill, a new expense. The forecast
(`buildForecast`, MR-100) is a red-zone rule that "Can I spend this?" and the dashboard depend on, and it must not change. The answer
has to be the same in the app, in Ask Bob and in Discord, and Bob answers it without a model.

## Decision

- **A scenario is a small value, and the view is a function of the list.** `whatIf(input, scenarios)` builds the baseline forecast
  untouched, copies its lines, tries each scenario in order on the copy and adds the balance up again from the same opening
  balance. Removing a scenario is passing a shorter list. `forecast.ts` is not edited; the Escrow split is therefore not recomputed
  when a paycheck goes (a known, careful-side limit, written in the rule).
- **Nothing is stored.** The changes live in the page's signals or in a Bob question's words. No migration, no route, no
  data-source method: the page reads `partnerSnapshot()`, the same snapshot the spend check reads, so both roles see the same
  numbers and another person's private envelope is already masked in it.
- **Runway is its own pure function** (`runwayWeeks`), because other features will want it: the bank balance over the average
  weekly outflow, rounded down; 0 for a balance at or below zero; no end when nothing goes out.
- **Bob reads three plain shapes, strictly** (a raise, a job loss, the runway), by patterns, with no model and no neurons, beside the
  spend check and sharing its daily direct-question count. A question that doesn't fit whole goes on as before.
- **The page is a standalone page in the sidebar**, not a dashboard widget, so no card count changes.

## Consequences

- A new scenario kind is one case in `fieldProblem`, one in `tryScenarios`, one form in the page and a test for each.
- The what-if never agrees with a state the forecast can't produce (a paycheck that doesn't exist can't be raised); it says
  "Nothing to change" and why.
- It is only as good as the owner and name facts on the recurring items; the page says when a person has no paycheck to change.
