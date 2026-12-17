# 0036. A fund's goal is two columns on the fund, worded by core

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

A fund holds money in savings for a purpose, but nothing said how much it should hold or by when ("Christmas: $600 by Dec 20"),
so there was no way to see if the household was ahead or behind. Savings plans (ADR 0029) already carry a goal, but they are a
separate page and a separate kind of envelope, with a planned amount per paycheck and a one-write path; a fund is on the
Envelopes page and has no plan.

## Decision

- **Two nullable columns on `envelopes`**, `fund_target_cents` and `fund_target_date`, added in place (the guard triggers stay;
  nothing is rebuilt). They are not the plan's goal columns: a plan is found by those, and a fund that is a plan holder never
  takes these. The database only allows them on a fund, and a day only with an amount. No new table, no new audit table.
- **One pure view model**, `fundGoal` in core (MR-320): done, no day, day passed, or ahead / on track / behind by an amount, from a
  straight pace line from nothing on the fund's first day to the amount on the goal's day, with a dollar of slack, and
  what to set aside each week. A weekly amount, when a fund has a known one, replaces the line with where it will land; funds
  have none today, so it is an input and nothing reads it yet. No paycheck logic is invented: savings plans own that.
- **The write is an ordinary envelope update**: `POST /api/envelope-editor/:id/goal`, both people (as for any change to a fund),
  one audit line through the envelope writer, so the idempotency and audit shape are the existing ones (the goal sends no version: last save wins).
- **Every surface reads core's words**: the Envelopes row, Bob's `funds` tool (both roles, from the Partner facts), and `/funds`.
  Status is a word and an icon, never colour alone.

## Consequences

- A goal never moves money: Left and Owed to checking are unchanged. A fund's balance only rises by raising its starting amount,
  so a goal above it is reached that way; the page says so rather than inventing a deposit.
- A fund holds only what it was started with, less what was spent, so it rises only when its starting amount is raised; the
  status reads Left as what has been saved, with no history of when it was added. Funds also have no weekly amount, so the
  planned-pace input is unused until a weekly or recurring deposit exists.
- Two people saving a goal one after the other: **the last save wins**, as for a correction and a savings plan. The page sends no
  version with it, so there is no lock; the version the Worker reads just before its write only stops two writes that land at
  the same instant from tearing, and the later one is told to try again with nothing saved.
- A fund edited into a budget envelope loses its goal in the same write.
