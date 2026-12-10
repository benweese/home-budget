# 0030. Bob proposes, a person confirms, the app writes: held proposals and deterministic-first reading

- **Status:** Accepted. Amends ADR 0026 (the bot is no longer read-only) and ADR 0027 (Bob is no longer read-only; the numbers rule stands).
- **Date:** 2026-12-10

## Context

[ADR 0027](./0027-bob-one-model-facts-only-numbers) made Bob read-only: a model words facts the app computed and every figure
in his answer is checked against them. People now want to say "I put $50 toward the greenhouse", "add a charge of $12.50 at
the market" or "I want to buy a laptop for $400, what are my options?" and have Bob do it, in the app and in Discord, without
a second set of money rules and without a model ever supplying a number that is saved.

## Decision

- **Bob only proposes.** A typed request is turned into a proposal: core's own words for exactly what would be saved. Nothing is
  written until the person who asked presses Confirm. Cancel, or doing nothing, saves nothing, and a suggestion lasts 15 minutes.
- **Proposals are held by the server, in `bob_proposals` (migration 0027).** A row keeps who it is for, the channel, the payload core
  made, the words shown and a status (`open`, `done`, `cancelled`, `expired`). The id is `bp_` and 128 random bits. A button sends
  only that id, so no number or word can change between "what was shown" and "what is saved". A row is never deleted or
  replaced (the database refuses both); a decided row keeps its result so a repeat press gets the same answer.
- **A confirm is one claim, then one write.** `confirmProposal` claims the row with a single conditional `UPDATE ... open -> done`
  (so a double press or a Discord retry claims it once), then calls the app's own validated writer with a request id made from the
  proposal's id: `applyPlanProposal` for plans, the same function behind `POST /api/entries` for a charge, the same one behind an
  entry's Undo. Those re-check on the Worker's own rows, so a proposal that went stale is refused in words. A plan's audit line names the
  real person and the way in (`via`: `bob-app` or `bob-discord`) and never a plan's words; a charge's audit line is the app's own for an added
  charge, with Bob's request id (`bob-`) as its way in.
- **Who and where.** Only the person the proposal was made for can confirm it, and only in the channel it was made in (a Discord
  proposal is confirmed in Discord, an app one in the app). Another person's press is "made for someone else"; nothing is leaked.
- **Reading a request is deterministic first.** Core's `parseBobAct` reads the typed words with fixed patterns (golden-tested,
  with near-misses and hostile prompts), takes figures only from the text (dollar amounts and days written in it) and finds the plan
  or envelope by name among what that person may see. `bobAct` runs core's checks as a dry run and returns the drafts. A question the
  patterns do not read falls through to the model, which may only pick one of five tools (`propose_charge`, `propose_plan_options`,
  `propose_plan_set`, `propose_plan_close`, `propose_plan_deposit`) whose every argument must appear verbatim in the question
  (`parseActPick`). **The model never words a card or an intro, and no model number reaches a write (MR-227).**
- **Undo is a proposal too.** After a save the server holds the inverse (a plan create is closed, a close is reopened, an edit goes
  back to its old values, a deposit is taken off, a charge is archived through the existing entry Undo) as a new proposal and
  returns its id as the Undo button. An Undo has no Undo.
- **Discord uses a button component.** A `/bob` reply carries a Confirm and a Cancel button (a button per choice for several options).
  The button's `custom_id` is `bobp:ok:<id>` or `bobp:no:<id>`. The signed interaction route handles message-component presses
  (type 3) and answers by updating the message. **Discord is a shared room:** a private plan is never made, named, shown or changed
  there, and a request that says "private" is turned away with the reason.
- **Who a Discord user is** is two optional Settings, `discord_user_admin` and `discord_user_member` (a Discord user id each). A pressing
  user whose id is exactly one of them, and whose role has exactly one active person, is that person; they act with Member
  permissions whatever their role in the app. An id nobody mapped can't ask for a write or press a button (a plain private line).
  The audit log and the entries' `created_by` point at real people, so a write from an unmapped identity could not be recorded: it is
  refused, not logged as "Household".
- **Limits and cost.** A deterministic reading uses no model and no neurons. Each person may be offered 20 suggestions a household day.
  The neuron cap and the per-asker question limit of ADR 0027 are unchanged and apply only when a model pick is needed.

## Consequences

- One write path for plans and charges serves the pages, Bob and Discord. Nothing in `apps/worker/src/bob/` writes money by itself.
- The public demo implements the same flow in memory with the same core checks and no model; typed requests it can read work there,
  others say "needs the real app".
- A held proposal is data about what a person asked; it holds the card's words (a plan's name, an amount). It is part of the backup
  and not uploaded by the one-time import. It is never shown to anyone but the person it was made for, and the audit log never holds it.
- Adding a request Bob can write means a new `BobAct` in core (a parser case, a draft builder, an inverse) and nothing else.

## Alternatives considered

- **The client keeps the proposal and sends it back.** Simpler, but then a number in the browser or in a Discord button becomes input
  to a write. A held row makes "what you saw is what is saved" true by construction.
- **Let the model fill in the amount or the plan.** Rejected: ADR 0027's rule is that numbers come from the app; a model that can name
  an amount that gets saved breaks it. The model may only choose among tools, with arguments that must be in the question.
- **Log Discord writes as "Household".** Rejected: the audit log and `created_by` reference real people, and a shared identity would
  let anyone in the channel write as no one.
