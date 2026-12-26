# The Money movements page

The admin's list of **money movements**: words that mean money moving between the household's own pots and people, such as a
transfer to savings or an allowance. It is **admin only** (`/money-movements`) and fits a phone. It is a row on the
Account page (the Manage list), on every screen width. Anyone else who opens it sees "This page is for the admin" and none of the data.

It reads one thing, the Money movements snapshot (`GET /api/money-movements/snapshot`), and core's view models word it
([MR-122](./money-rules)). The page decides nothing: the words, the checks and what a Match catches all come from core.

## In plain words

Some bank lines are not spending or pay: "ONLINE TRANSFER TO MORTGAGE ESCROW" moves money to the mortgage. A money movement says
"when you see the words **to mortgage**, going out, it is a **Mortgage payback**." The **kinds** (mortgage borrow and payback,
savings in and out, hobby transfer, trust return, family loan in and payback, allowance) are built into the app. Only the
**words** that mean them are edited here.

A row has a kind for money coming in, a kind for money going out, or both (at least one). An **allowance** goes out only and
names a person from People; no other kind names a person.

**A money movement always wins over an alias.** A line that fits both is a money movement. The page says so before you save.

Nothing here moves money. **Saving does not rewrite earlier entries**: it changes how later bank lines are read.

## What is on it

The page is built from the shared **list kit** (see [The Aliases page](./aliases-page)), in this order:

1. **Try a bank line**, first on the page. Paste a line, say if it was money coming in, and press **Try it**. The page says what the
   money movements make of it, the way reconcile would read it: the row that wins, an alias, or nothing. Under it, the
   precedence in words: a money movement always beats an alias when a line fits both; between money movements the longest
   Match that fits, and has a kind for the way the money went, wins; there is no order to arrange (so nothing to drag).
2. **The list.** A count ("7 money movements.", or "Showing 2 of 31." when a search or "Show" narrows it) and, when some rows need
   fixing, "2 need fixing." with a button that shows just those. The count and that line always cover the whole list, so a filter
   never hides a problem. Then the **toolbar**: **Find a money movement (Match, kind or person)** (narrows as you type), **Show**
   (All, Needs fixing: native radio buttons) and the one **Add a money movement** button.
   - **Two looks, one at a time.** From 56rem (the page reads the width, so a screen reader never meets both) the rows are a real
     table in Match order: the Match is each row's header, then **Money in**, **Money out** (an allowance says who it is for:
     "Allowance for Pugsley"), **Status** (how many recent lines it decides, the chips, why it needs fixing) and one **Edit**
     button. Below 56rem each row is one tidy pair of lines, with a rule between rows: the **Match** (a level-3 heading) with its
     **Edit** button at the right on the same line (under it when the text is large), then "In: Savings in · Out: Savings out"
     (an allowance: "In: Not used · Out: Allowance for Pugsley"); a row that needs fixing has its chips (Needs fixing, Editing
     now) and why. Edit is a 44px button named for its row ("Edit to trust"); nothing else is on a row (how many recent lines it
     decides is in the form's **Saved now**). There are no figures on a row: a money movement has no amount.
   - **Nothing there yet** says why, what a money movement is for and has the page's one Add button (the toolbar is not drawn). **A
     search or Show that finds nothing** says "No match." (or "Nothing needs fixing.", or "Nothing that matches needs fixing."
     while a search is on) with a button that brings the rows back ("Clear the search", "Show all", "Show all that match"). Each of
     those buttons and "Show the ones that need fixing" disappears when pressed, so focus goes to the Find field or the checked
     Show choice.
3. **Rows that need fixing.** A row has a "Needs fixing" chip and says why, in words, under it: the same words as another row, an
   allowance with no person, a person who is gone, or a Match that an alias also uses (the movement wins, so the alias never gets
   those lines). An alias may hold several spellings ("A | B"): the movement's words count as used when they equal any one
   spelling, not when they only equal all of them run together.
4. **The form.** **Add a money movement** and each row's **Edit** open it: from 56rem in a **panel** (a raised region with a heading,
   not a modal: the list stays, focus goes to the form's heading, and Cancel returns focus to the row's Edit or to Add, or to the
   Find field when Find or Show has hidden that row meanwhile), under the table from 56rem to 70rem and beside it from 70rem; below
   56rem in the page under the toolbar (focus goes to the Match). If the width changes while it is open the form moves and keeps
   what was typed. A change to an existing row also shows **Saved now**, a fold with the row's facts as a key and value list.
   **Remove** is in this form, under it (see 6): a new row's form has none.
   Fields: **Match**, the kind when the money comes in, the kind when it goes out, and, for an allowance, the person. Each mistake
   is written on its own field; with two or more, **There is a problem** at the top of the form takes focus and has a link to each
   field, and with one focus goes to that field. The server checks the form again on its own rows. **Heads up** warnings never
   block a save.
5. **What this would catch.** Under the form (in the panel, or in the page on a phone). It lists the recent lines the words fit and
   what each becomes once saved: "Becomes Savings out.", "Another money movement wins: ...", or "These words fit, but this row has
   no kind for money going out." A line an alias names today says so ("already uses these words and gives ..."). A summary line
   above is announced as it changes; the list is not.
6. **Remove.** The **Remove** button is in the form a row's Edit opens (under what the words would catch), not on the row. It asks
   first, in the form: "Yes, remove it" or "No, keep it" (focus goes to "No, keep it", then back to Remove). Removing **archives**
   the row: it stops matching, and the row stays in the history. Nothing is deleted. Closing the form closes the question. A search that hides the open row leaves **Remove**, its question and **Saved now** in the form: they read the whole table, not the search.

## Plan a borrow

At the end of the page, **Plan a borrow** shows what taking money out of the mortgage pot would do before anything is saved
([MR-285](./money-rules#mortgage-pot-and-lock)). Fill in **Amount to borrow** and **Day to borrow**: the verdict, the pot
before and after and each paycheck's bigger transfer update as you type. **Plan this borrow** writes a planned Mortgage borrow
on the Lynx Ledger, with an Undo. A borrow that would take the pot below zero is refused; one that won't be put back by the
month's end needs a ticked box first (inside the
lock window it is refused). Ask Bob answers "can I borrow 150" from the same plan and saves nothing.

## What a press says

A status box sits above the list before it has words, so a press is announced: "Saved Coffin Cash.", "Removed to trust. It no
longer matches anything.", or "Nothing changed" with the reason. After a save or a removal focus moves to it; a refused form
puts focus on the first field to fix (or on "There is a problem" when two or more fields are wrong); a failed removal puts it back on that row's Remove button. A retry of the same press
writes once, because it reuses the press's request id. If the list can't be read again after a write, the rows stay with "The
list may be out of date" and Try again.

## What a Member sees

Nothing of the data. A member who opens the address sees "This page is for the admin", the page never asks for its data, and the
server refuses their request before it reads anything. The link is not in their menu.

## What the server does with a save

A save or a removal is **admin only**: a Member is refused before the request is read. The Worker reads the table fresh and runs
core's form check again on its own rows: a refusal (the same words as another row, no kind, an allowance with no person or for
money coming in, a person who isn't offered, text too long) comes back as an answer, with nothing written. A change or a
removal of a row that is already gone says so (`gone`: "That money movement is already gone. The list has been read again.").
A removal sets `archived_at`; nothing is deleted. Each change writes one audit line (who, before, after, request id), and a
repeat of the same request id gets the first answer and writes nothing more; the same id for other changes, or from another
person, is a 409.

| Call                                   | What it does                                                                                       |
| -------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `GET /api/money-movements/snapshot`    | The page's data: the active rows, the people, the aliases (to warn), the bank words, recent lines. |
| `POST /api/money-movements`            | Save a row: a new one, or the one named by `id`. Answers `saved`, `refused` or `gone`.             |
| `POST /api/money-movements/:id/remove` | Archive a row. Answers `removed` or `gone`.                                                        |

The recent lines are the same ones the Aliases page uses (notes of bank entries from the last 90 days; a line that touches
another person's private envelope, or that another person ticked Private, is left out). A note that has `#tags` also carries the whole note with them, because a money
movement reads a tag as the word it spells, the way reconcile does (MR-134): a Match typed as `cousin` or `#cousin` catches a
note tagged `#cousin`, and never `#cousins`. An alias still reads the note without its tags.

## Known limits

- **Reconcile reads this table (MR-134), at the start of each pull.** A saved, edited or removed row changes the next pull and
  nothing before it: entries already added keep the kind saved on them, lines the earlier pulls already put in the plan are not
  re-read, and this page doesn't re-run a pull.
- The duplicate-words check runs on the rows read a moment before the write, with no database rule behind it. Two admin tabs
  saving at the same moment can add the same words twice, or one edit can overwrite the other (the last save wins, and both are
  in the audit lines). The list marks a repeated Match as needing a fix.
- A recent line whose note is only a `#tag` (no words) is not among the recent lines, so "What this would catch" never lists it
  even when a tag Match would decide it. Reconcile still reads it that way.
- "Also apply to earlier entries" is not built: saving only changes how later lines are read.

## In the demo

The public demo keeps the list in the tab only: what you add or remove is in memory, and a reload starts again. The demo's
switches are `?movements=list|empty|problems`.
