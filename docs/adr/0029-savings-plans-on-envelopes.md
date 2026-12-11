# 0029. Savings plans: goals on envelopes, one write path, a private plan only its owner reads

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

A person wants to say "I want something that costs this much: how long do I have, and what do I set aside that fits our
budget?" and keep the answer where she can look at it and change it. The app already holds money back for a purpose in
envelopes ([ADR 0014](./0014-d1-data-model), MR-054, MR-135), already forecasts every day (MR-100) and already has a Private
idea (MR-132: nobody but its maker reads a private envelope by name, the admin included). A second system for "money set
aside" would have to agree with the forecast forever; and a private plan must stay as private as a private envelope.

Later work (Bob proposing a plan and writing it, Discord confirm buttons) must write plans through the same checks as the page.

## Decision

- **A plan is goal columns on an envelope.** The holder is a custom envelope: a budget one ("checking, held back") or a fund
  ("savings"). Its amount is the opening amount plus the sum of its live `plan_deposits` rows, recomputed by SQL in the same
  batch that writes the deposit, so the envelope, the forecast and every page already agree. Migration 0033 only adds columns
  and one table. A plan holder is skipped by `shouldAutoClose` (a plan is not used up by charges) and is left off the
  Envelopes page, which keeps its own rules.
- **The arithmetic is one pure module.** `planSavings` and `reviewPlan` (`packages/core/src/plans/`) work in integer cents
  and word their own results: the amount is the cost left divided by the number of set-asides rounded up, the real count is
  the fewest that cover it, the last one is the remainder (MR-222). The headroom is read from the forecast, not recomputed
  (MR-221). The page, Bob and Discord say what core says.
- **One validated write path.** Every change is a `PlanProposal` (create, edit, close, reopen, deposit, undeposit). Core's
  `planProposalCheck` decides if it may be applied, who may do it and what it writes; `describeProposal` words it. The Worker
  runs it as `applyPlanProposal` (one batch, an idempotency key, an audit line) and the mock runs the same check. The page, and
  later Bob and Discord, only build proposals: a second write function would be a second set of rules.
- **Private means private from the admin too.** A private plan is a private checking envelope with a goal-private flag, and
  only its owner may read or change it. The other person sees one line, "Private plan", with the amount set aside, so the
  budget math stays right. The name, tag, cost, date and notes are masked by the existing `privacyFor`, so every surface that
  already masks a private envelope masks it too; the plan's own page builds the other person's list from `{ savedCents }`
  alone. An id the person may not read answers exactly as an id that does not exist (`gone`). Money in a fund is never private
  (core, the Worker and a database CHECK all enforce it). The holder's last day is always start plus two years, never the
  target date, so no existing route can leak it. Audit lines record the real person and the kind of change, never the plan's
  words.
- **The planned amount of someone else's private plan is an aggregate.** It comes off the headroom as one number with no
  name, so a new plan never promises money that is already spoken for.

## Consequences

- A plan is one more envelope to the forecast, the ledger, the dashboard and the morning brief: nothing new to keep in step.
  The cost is that plan holders have to be left off the Envelopes page, and that the Envelopes page's rules (MR-132, which
  lets the admin read a member's private envelope by name) are deliberately weaker than the plan's.
- An aggregate of one hidden plan is that plan's planned amount, which an admin who knows the household might infer. It is the
  price of correct headroom, and it names nothing.
- Shared plans can be edited by either person, last write wins (no version check yet).
- Bob and Discord later add proposals and a confirmation step; they must not add a write function of their own.
