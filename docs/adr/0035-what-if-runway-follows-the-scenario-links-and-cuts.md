# 0035. The runway follows the scenario, Bob links to the page, and cuts are ranked by core

- **Status:** Accepted (changes the runway part of [0034](./0034-what-if-is-a-copy-of-the-forecast))
- **Date:** 2026-12-13

## Context

0034 made the runway "how long the balance lasts if no income came in at all". That answers one question only. A job loss for one
person keeps the other's paychecks, and the household asked how long they would last _in that case_. They also wanted Bob's answer
to open the page with the same changes loaded, and a way to ask "what can we cut to stay afloat?".

## Decision

- **Runway follows whatever scenario is active.** Net burn is what goes out minus the income that still arrives over the 90 days;
  the runway is the opening balance over the weekly net burn, rounded down. A net burn of zero or less is "no end"; a balance at or
  below zero is 0 weeks. `runwayWeeks` takes an optional `incomeCents` (default 0), so a caller written before income counted gets the
  same weeks; `forecastRunway(forecast, { countIncome: false })` is the old question. "No income at all" is now an explicit scenario,
  **all income stops** (`income-stops`), which also takes paychecks nobody owns. In Bob, "we both lose our jobs" means that scenario.
- **A what-if is a link.** Core owns a small query codec (`what-if-query.ts`): ids, days and numbers only (no names, no typed labels),
  at most 12 scenarios, 2,000 characters, unknown keys ignored, never throws. A new recurring item or a one-off holds a typed name, so
  it is never written to a link. Bob's answer carries `link: { label, path }` as its own field (the answer's `text` stays plain text
  with no links). The app draws a native link; Discord adds a line with the path. The app has no setting for its public address, so
  Discord shows the path inside the app, not a full address, and no domain is written anywhere. The page reads the query once, when it
  opens, with the same checks as a form, and nothing is saved.
- **Cuts are ranked by core, not worded by a model.** `whatIfCuts` takes the active scenarios as the base and finds candidates among
  subscriptions, variable bills, flex items, big fixed bills (a hundred dollars or more each time) and weekly budget envelopes. Never the
  mortgage, Escrow or set-aside, loans, rent, savings, funds, paychecks, transfers or an item with no kind. Each candidate is tried on the
  base for its savings and its runway. The set is greedy by savings, keeping a cut only if it raises the lowest balance, then putting back
  any a smaller set manages without. It says plainly when even every helpful cut leaves a gap. Bob answers from core's lines with no model;
  there is no model path for it, so there is nothing a model could change.
- **One small new scenario, "cut".** A bill or an envelope, by a share in hundredths of a percent (10,000 is all of it), so a way to cut
  is added to the page's list like any other change and can be removed.

## Consequences

- The page's runway row compares the runway now (income counted) with the runway with the changes, and "all income stops" is how to
  see the old number. Existing links and the year-in-review's use of `runwayWeeks` keep working unchanged.
- A trimmed share (a quarter) is a fixed choice, not advice: the page shows what it saves and nothing is imposed.
- Adding a scenario kind that holds text must stay out of the codec.
