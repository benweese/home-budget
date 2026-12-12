# The Merchant cleanup page

The admin's step-by-step screen for **bank names no alias catches yet**. It is **admin only** (`/cleanup`, under Manage in the
menu) and fits a phone. Anyone else who opens it sees "This page is for the admin" and none of the data. It is the screen that the
canonical-merchant cleanup list ([MR-098](./money-rules)) was waiting for; the rules are [MR-228](./money-rules).

## In plain words

The bank writes one place many ways: "MOONLIT MARKET #4412", "MOONLIT MARKET #4398". Until an alias says they are one place,
reconcile has to guess from the words. This page walks through those names **one at a time, the one on the most lines first**,
and for each you do one of three things: name it, skip it, or go back to the one before.

**Nothing is saved until you press Save and next**, and then exactly one alias is written, the same way the
[Aliases page](./aliases-page) writes one. Skipping changes nothing, and a skipped name comes back the next time you open the page.

## One step

- **Progress**, "Name 3 of 12", and the name as the bank wrote it, with how many lines carry it.
- **Some of the lines**: the newest three, each with its day, the bank's words and the amount (money out in red with its words,
  as everywhere), and "And 9 more." A line in another person's private envelope, or a charge they ticked Private, is **never
  counted or shown, for the admin too**: it is left out whole, not masked.
- **What is this place?** Two choices: **A new place** (type a short common name, like Moonlit Market) or **A place I already
  have** (pick it from a list). Picking a place that exists adds the words to it as one more spelling, so there is still **one alias
  per place**; its envelope and owner stay. Typing a name that is already a place does the same, and says so.
- **Bank words to look for**, filled in for you: the leading words up to the first one with a digit ("MOONLIT MARKET #4412" is
  "MOONLIT MARKET", which still catches "#4398"). Change them if they are too long or too short.
- **Also apply to earlier entries**, not ticked at first. Ticked, the same press also renames the lines already in the Ledger that
  these words catch, the way the Aliases page's "Also apply to N earlier entries?" does: locked entries, ones you changed by hand
  and other people's private ones are left alone, and the result says how many changed. Unticked, no entry changes.
- **Back**, **Skip** and **Save and next** ("Save and finish" on the last step), all 44px.
- **Ask Bob for name ideas** (optional, above the step): Bob reads the names and, where he has an idea, a chip says "Bob
  suggests: Moonlit Market" with a button that **only puts the name in the field**. Bob never saves anything; you still press Save.
  It uses the same daily allowance as Ask Bob and is the only part that does.

When the last step is done the page says "You named 4 places and skipped 2." and offers **Go over the skipped ones**.

## What it can't fix

Some names are not a job for an alias, so they are not steps. They are listed under the steps ("2 names this wizard can't fix") with
what to do: a name that is no use as a name (only "Card", only "and", only numbers, one letter): give those entries a real name in
the Ledger; a name that an alias reads as one of those: fix that alias on the Aliases page; a tie between aliases for different
places: merge them on the Aliases page.

## Empty

"Nothing to clean up": every bank name in the last 12 months already reads as a place. With only names an alias can't fix it says
"Nothing to name here" and lists them.

## What it reads

The household's entries that came from the bank in the last 12 months (the Worker never stores the bank's raw text, so a line is the
entry's note, tags taken out). An entry a person has changed is not read: its note may be what they typed, not the bank's words. At
most the newest 3,000.

| Call                              | What it does                                                                                             |
| --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `GET /api/aliases/cleanup-wizard` | Admin only (403 first). The steps, the names an alias can't fix and the places to pick from. Reads only. |
| `POST /api/aliases/apply-preview` | The Aliases page's question, when "Also apply" is ticked.                                                |
| `POST /api/aliases`               | The Aliases page's save: the one write, idempotent on its request id.                                    |

A press writes once: it makes its request id when pressed and reuses it on a retry after a lost answer, and a new press (the form
changed) gets a new one. Rule tables are written by people only: this is the admin pressing Save, through the same routes as the
Aliases page.

**Known limits:** the wizard offers one alias per step, so a name that needs a different envelope or owner is saved here and
changed on the Aliases page; Bob reads one batch (the most recent bank names), so names outside it get no chip; a skipped name is
remembered only until the page is left.
