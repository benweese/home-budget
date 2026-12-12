# Savings plans

A place to plan saving for something: "it costs this much; how long do I have, and what do I set aside that fits our budget?"
It is at `/plans`, named **Savings plans** in the "Switch page" menu (on a phone it is also the third tab of the bottom bar), and both the admin and the member use it. The app works out
the amounts; nobody has to do the arithmetic ([MR-220 to MR-226](./money-rules)).

This is part 1: the math, the plans on envelopes and the page. Parts 2 and 3 (Bob proposes and the app writes, in the app and in
Discord: [ADR 0030](./adr/0030-bob-proposes-the-app-writes), [Bob](./bob)) build on the seams named below and add no rules of their own.

## In plain words

- **Start a plan** with a name, what it costs, how much is already saved, a day you would like it paid for by (optional), and
  whether the money is held back in **checking** or kept in **savings** (a fund). **Check** shows up to three ways to do it: how
  much to set aside each paycheck (or each week), how many times, and the day it is paid for, each marked _Fits comfortably_,
  _Tight_ or _Does not fit_ against what the household can carry. Pick one and **Save**.
- **Set money aside** when you really do move it: press **I set this aside** (the planned amount, today) or give an amount and a
  day. It counts at once; **Undo** takes one back. The page shows what is saved, a bar, and whether the plan is **On track**,
  **Ahead**, **Behind**, **Waiting** or **Done**. A plan that is behind offers a new amount (keep the finish day) or a new finish
  day (keep the amount); it never changes by itself.
- **Close** a plan when you no longer want it (what was saved goes back to cash flow; nothing is deleted) and **Reopen** it
  later. Both people can change a shared plan.
- **Private** (checking plans only): only you see the name, cost, date and notes. The other person sees one line,
  **Private plan**, with the amount set aside, so the budget still adds up. A plan kept in savings can't be private, like any
  fund.

## How it is built

- **Core** (`packages/core/src/plans/`): `planSavings` (the options), `reviewPlan` (where a plan stands), `plansPage` (the page's
  words), `planProposalCheck` and `describeProposal` (the one write path), `plansSnapshotFor` (what one person may see),
  `planFormCheck` / `planFormOf` / `planChangesOf` (the form), and the wire shapes (`@home-budget/core/wire`). Money is whole
  cents throughout; `planSavings` throws on anything else.
- **A plan is an envelope.** The goal columns sit on the `envelopes` row; the money set aside is `plan_deposits` rows, and the
  envelope's amount is the opening amount plus their sum, written in the same batch (migration `0033_savings_plans`). The
  forecast already holds that amount back (a checking plan) or leaves it in savings (a fund), so nothing is counted twice
  ([ADR 0029](./adr/0029-savings-plans-on-envelopes)).
- **Worker:** `GET /api/plans` returns the signed-in person's own snapshot; `POST /api/plans` takes
  `{ requestId, proposal }` and runs `applyPlanProposal` (`apps/worker/src/api/plan-writes.ts`). A request id is saved with the
  audit line and the request's hash: the same id with the same body writes once and says "Saved."; the same id with another body
  or another person is a 409. The audit line names the person and the kind of change, never the plan's words.
- **Web:** `pages/plans/` (a controller with signals, a pure `PlansView`, `plans.css`). The mock source applies the same core
  checks as the Worker (`?plans=list|empty|lean` picks a scenario; `?mock=loading|error` as on every page).

## The seams for Bob and Discord

- **`PlanProposal`** (core): `create`, `edit`, `close`, `reopen`, `deposit`, `undeposit`. A proposal carries the numbers and
  words to write, never a computed amount a person has not seen.
- **`describeProposal(proposal, currentPlan?)`** (core, pure): plain sentences for a confirm step.
- **`planProposalCheck(plans, proposal, context)`** (core, pure): who may do it, whether it is valid and what it would write. A
  plan the person may not read is `gone`, the same words as an id that doesn't exist.
- **`applyPlanProposal(db, clock, viewer, proposal, requestId)`** (Worker): the only function that writes a plan. A caller
  that confirms in another channel builds the proposal, shows `describeProposal`, and calls this with the confirmer's own
  identity, never a service identity.
- **`loadPlansSnapshot`** (Worker) and `plansSnapshotFor` (core): what a given person may see. Anything that talks about plans
  (Bob, the morning brief, Discord, flags, the inbox) must start from a person's own snapshot, so a private plan arrives as an
  amount and nothing else.

## Privacy, exactly

- Owner: sees and edits everything about a private plan. Nobody else can read or change it.
- The other person: the saved amount only, as "Private plan"; its planned amount is part of an aggregate that lowers what is
  free for a new plan, with no name.
- Asking for a plan by id that you may not read, or that doesn't exist: the same `gone` answer.
- The private plan's envelope is private too, so every existing surface (Ledger, Partner, the dashboard, Bob's facts) shows
  "Private plan" and the amount, never the name or tag. The holder's last day is never the target date.
- A private plan that has been closed holds nothing, so the other person's Envelopes list leaves it out, and in the snapshots
  (which the forecast reads) it is closed from the day it began: the day it was really closed is never told.
- The audit history and the Worker's logs hold no plan words.

## Limits

- No stale-version check: two people editing one shared plan, the last save wins.
- The other person's line for an open private plan carries the day the plan began (it is the envelope's first day, which the
  forecast and the cards read to count what was spent). It names nothing, but it is not hidden.
- Two presses at once on one plan are not serialised: money set aside by the other person in the instant a shared plan is made
  private still lands (only that amount, which the private line shows anyway).
- The headroom is read from the 90-day forecast and carried forward; a plan far out is an estimate, and the review says
  "behind" or "ahead" as it goes.
- Future set-asides are not forecast lines. Only money already set aside is held back; planned amounts come off what is free.
- "Each paycheck" means each payday: two incomes give more paydays.
- Plans are left off the Envelopes page. Their holders show on the Ledger, Partner and dashboard as ordinary envelope cards (a
  private one as "Private plan").
- Core's sentences carry dollar amounts as text; the page shows its own figures with the money component.
