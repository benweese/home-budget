# The Merchant cleanup page

The admin's step-by-step screen for **bank names no alias catches yet**. It is **admin only** (`/cleanup`, a row in the Manage
list on the Account page, which the sidebar's foot link opens) and fits a phone. Anyone else who opens it sees "This page is for the admin" and none of the data. It is the screen that the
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
  "MOONLIT MARKET", which still catches "#4398"), cut back to the words every line of the name starts with, so they catch all of
  the lines. Change them if they are too long or too short.
- **Also apply to earlier entries**, not ticked at first. Ticked, Save **asks first**, the way the Aliases page does: "Also apply to
  3 earlier entries?", a few of the changes in words, what is left alone (locked entries, ones you changed by hand, other people's
  private ones) and how many the cap holds back. **Nothing is written until you press Yes**; "No, save only the place" writes just
  the alias and "Back to the form" writes nothing. With nothing to change, it saves at once. It is more than a rename: the apply
  can also change an entry's **envelope and owner**, over all earlier entries and not only the last year. A **new place has no
  envelope**, so an entry it catches loses the envelope it has now (unless it is locked, split, tagged or changed by hand), and
  the question says so; a place that exists gives its own envelope and owner. Unticked, no entry changes.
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

"Nothing to clean up": every bank name it read already reads as a place. With only names an alias can't fix it says
"Nothing to name here" and lists them.

## What it reads

The household's entries that came from the bank in the last 365 days (the Worker never stores the bank's raw text, so a line is the
entry's note, tags taken out). An entry a person has changed is not read: its note may be what they typed, not the bank's words. At
most the newest 3,000, and a line another person may not see uses up its share too.

**The page always says how far back it read**, under the intro and on the empty page too: "Read the lines back to Wed, Dec 3, 2025. Older lines are not checked." When the year held more than 3,000 lines it says "Read the newest 3000 lines, back to ..." and
the empty page says only that the lines it read are fine, so "Nothing to clean up" is never taken to cover older lines.

| Call                              | What it does                                                                                             |
| --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `GET /api/aliases/cleanup-wizard` | Admin only (403 first). The steps, the names an alias can't fix and the places to pick from. Reads only. |
| `POST /api/aliases/apply-preview` | The Aliases page's question, when "Also apply" is ticked.                                                |
| `POST /api/aliases`               | The Aliases page's save: the one write, idempotent on its request id.                                    |

A press writes once: it makes its request id when pressed and, if the answer is lost, the same press sent again goes out exactly as
it was (the same request id and apply), so a write that already landed is replayed rather than planned a second time; a new press
(the form changed) gets a new one. Rule tables are written by people only: this is the admin pressing Save, through the same routes as the
Aliases page.

**Known limits:** the wizard offers one alias per step, so a name that needs a different envelope or owner is saved here and
changed on the Aliases page; Bob reads one batch (the most recent bank names), so names outside it get no chip; a skipped name is
remembered only until the page is left.
