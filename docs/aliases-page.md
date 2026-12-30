# The Aliases page

The admin's list of **aliases**: bank words that name a merchant, and the envelope and owner it usually goes to. It is **admin
only** (`/aliases`) and fits a phone. It is a row on the Account page (the Manage list), reached from the foot link of the sidebar, on every screen width. Anyone else who opens it
sees "This page is for the admin" and none of the data.

It reads one thing, the Aliases snapshot (`GET /api/aliases/snapshot`), and core's view models word it
([MR-118](./money-rules)). The page decides nothing: the words, the checks, what a Match catches and which earlier entries an alias
would change ([MR-123](./money-rules)) all come from core.

## In plain words

The bank words every purchase differently: "PURCHASE AUTHORIZED ON 12/01 GRAVESIDE GROCER #12 NJ" is the corner grocer. An
alias says "when you see the words **Graveside**, the merchant is **Graveside Grocer**, it usually comes out of Groceries, and
it belongs to the household." Reconcile uses the aliases to name each bank line, and to guess the envelope and owner of a line
nobody has typed in yet.

This page is where the admin keeps that list. Nothing here moves money. An alias's results (the merchant, the usual envelope
and owner) are **saved on each entry when it is created or imported**, so a saved alias changes how later bank lines are read.
It changes earlier entries only when the admin says so: saving asks **"Also apply to N earlier entries?"** (below).
An alias's usual owner also shows on the Ledger's Planned row of a recurring item whose name the alias fits, and it is the owner
a bank line that shows no card gives, to an entry it adds or one nobody owned that it pairs with (MR-186).
The card used beats it.

## What is on it

The page is built from the shared **list kit** (the same parts the Money movements, Recurring and Settings pages reuse). **The list comes first**; Edit opens a panel, and "Try a bank line" is a fold under the list. In this order:

1. **The list.** A count ("7 aliases.", or "Showing 2 of 31." when a search or "Show" narrows it) and, when some rows need fixing,
   "2 need fixing." with a button that shows just those. The count and that line always cover the whole list, so a filter never hides a problem.
   Then the **toolbar**: **Find an alias (Match, merchant or notes)** (narrows as you type; capital letters and
   punctuation don't matter), **Show** (All, Needs fixing: native radio buttons) and the one **Add an alias** button.
   - **Two looks, one at a time.** From 56rem (the page reads the width, so a screen reader never meets both) the rows are a real table in
     Match order: the Match is each row's header, then Merchant (its notes under it), Envelope, Owner, Status (how many recent lines it wins, "Wins 2 of 12 recent lines.": the precedence in the row; the chips; why it needs fixing) and
     an **Edit** button (rows have no Remove). Below 56rem each row is compact: the **Match** (a level-3 heading, so heading navigation still lists the aliases) with a 44px **Edit** button at its right, then "Merchant · Envelope · Owner", then chips
     (Card payment, Needs fixing, Editing now). Rows sit closer together than before, so a phone shows the list near the top of the page.
   - **Nothing there yet** says why, what an alias is for and has the page's one Add button (the toolbar is not drawn). **A search or Show that finds
     nothing** says "No match." (or "Nothing needs fixing.", or "Nothing that matches needs fixing." while a search is on) with a button that brings the rows back
     ("Clear the search", "Show all", "Show all that match"). Each of those buttons and "Show the ones that need fixing" disappears when pressed, so focus goes to the Find field or the checked Show choice.
2. **Rows that need fixing.** A row has a "Needs fixing" chip and says why, in words, under it: the same words as another row, an envelope that
   is no longer offered, or a Match that a money movement also uses (the movement wins, so the alias never gets those lines). **Two rows
   with one name** (MR-200: one alias per place) both say so ("1 other alias is also called "X": merge them into one") and each has a
   **Merge them** button that opens the merge panel on exactly those rows. The form refuses a new or renamed alias whose name another one has.
3. **The form.** **Add an alias** and each row's **Edit** open it: from 56rem in a **panel** (a raised region with a heading, not a
   modal: the list stays, focus goes to the form's heading, and Cancel returns focus to the row's Edit or to Add, or to the Find field when Find or Show has hidden that row meanwhile). The panel sits under the table from 56rem to 70rem (six columns need the width) and beside it from 70rem; below 56rem it **covers the list** (the list and the Try fold are hidden, not removed, so a typed search is kept) with a **Back to the list** button at the top and Cancel at the bottom (Back and Cancel return to the row's Edit). If the width changes while it is open the form moves and keeps what was typed. A change to an
   existing row also shows **Saved now**, a fold with the row's facts as a key and value list. Fields: **Match**, **Canonical merchant**, **Default
   envelope**, **Default owner**, "This is a payment to a household credit card" and **Notes**. Each mistake is written on its
   own field; with two or more, **There is a problem** at the top of the form takes focus and has a link to each field, and with one focus goes to that field. The form is checked again by the server on its own rows, and a refusal from it
   is written on the fields it names. A Match that a money movement also uses is allowed, with a "Heads up" notice.
4. **What this would catch.** Under the form (in the panel, or in the page on a phone), it updates as you type the Match and merchant. It lists
   the recent bank lines the words fit and what each becomes once the alias is saved:
   - "Becomes Graveside Grocer."
   - "Another alias wins: Graveside Fuel." (a longer alias keeps the line)
   - "Tied with another alias for a different merchant, so nothing is guessed."
   - "A money movement wins: mortgage payback."

   A line that reads as something else today says what it reads as now. The one-line summary above the list ("These words fit 3
   of 12 recent lines; 2 would become Graveside Grocer.") is announced as it changes; the list is not.

5. **Remove.** **Remove** is in the open form (rows only have Edit), at its foot, and asks first ("Yes, remove it" or "No, keep it"; focus goes to "No, keep it"). Removing **archives** the alias: it
   leaves the list and **stops matching anything**, and the row is kept in the history, not deleted.
6. **Also apply to N earlier entries?** Pressing **Save alias** on a new alias, or on one whose Match, merchant, envelope or
   owner changed, first asks the server what the alias would change on the entries that are already there. If nothing would
   change, the alias is saved at once ("No earlier entries needed changing."). Otherwise the form steps aside and the question
   takes focus: the count, up to five of the changes in words ("Tue, Dec 1: ... Merchant becomes Graveside Grocer. Envelope
   becomes Groceries (was No envelope)."), and what is left alone ("1 locked entry keeps what the bank confirmed."). The
   answers are three native buttons: **Yes, apply to N** (saves the alias and applies it, in one write), **No, save only the
   alias** and **Back to the form** (nothing is saved, what was typed is kept, focus returns to Save alias). Locked entries,
   anything a person set by hand (a `#tag`, a change on the Ledger), entries a longer alias wins, money movements, entries
   dated after today, typed and archived entries are never changed, and another person's Private entries are never read. At
   most **200 entries** are applied at once, the newest first. When more wait, the answer says so and **Apply the rest (N
   more)** asks again. The result is announced in the status box: "Applied to 12 entries.", or "10 applied, 2 changed meanwhile
   and were skipped." (shown as a caution) when someone changed an entry after the question was asked.

The [Merchant cleanup page](./cleanup-page) is the guided way to name the bank names no alias catches yet: one step per name, each saved through the routes below.

## One alias per place (MR-200)

An alias is a place: its **name** is the one the app uses, and its **Match** holds every way the bank writes it, separated by a `|`
("Hemlock & Co | HMLK CO 12"). Each spelling is checked like a Match (real words, at most 80 characters; all of them at most 400).
Two live aliases never share a name (capitals, spaces and punctuation ignored, "&" the same as "and"): the form and the server refuse
a new or renamed one with "There's already an alias called "X": use it, or merge them." There is no unique index in the database,
so an older table can already hold twins; they load as before, show **Needs fixing**, and the bulk merge (below) joins them. A row that
keeps its own name can still be edited. The Ledger reads the names from `GET /api/aliases/names` (both people; the admin's carry the
Match) for its type-ahead and offers to add a renamed bank line as another match or a new alias (MR-201, MR-202).

- **A spelling is kept once.** Spellings that read the same (capitals, spaces and punctuation ignored) are saved once, so a Match never
  says "A | B | B".
- **A money movement and a spelling:** the movement wins a line when its words equal any one spelling of an alias, and the page warns
  about it; the movement's words equal all the spellings run together ("A B" against "A | B") is not the same words, and no warning.
- **Alias names are household-visible.** Both people see them in the Ledger's type-ahead (only an alias on an envelope the viewer
  can't see is left out), so never put anything private in a name. The Match is the admin's alone.
- **Names are compared by their ASCII letters and digits only** (the same rule a Match uses: "Café" reads as "caf", and a name with
  no ASCII letters or digits has no words at all and is refused). So two names that differ only by an accented or non-Latin letter can
  be called the same place (a false "There's already an alias called ..."): give one of them a plain-letter spelling, or merge them.

## What each store's amounts did

A grocery chain is one store with a new total on every visit, so the app keeps track of what each store's amounts do, for **every store the household has an alias for**. There is nothing to tick and nothing in Reconcile changes: "Amount differs" reads exactly as it always did. The numbers are the household's own record, kept for the dashboard's Insights widgets to draw later ([MR-211](./money-rules)).

**A store is its canonical merchant** (the alias's name and the entry's saved merchant; capital letters, spaces and punctuation ignored), so two alias rows of one name (old twins; MR-200 stops new ones) each show the same numbers.

**On this page.** The open edit form of a saved alias shows, under the form, **Spending at `<store>`** whenever the store has any posted spending in the last 6 calendar months: the usual amount, the lowest and highest, how the latest compares, and two small tables, "The last 8 amounts, newest first" (day, how long ago, spent) and "Money out by month, the last 6 months" (month, number of amounts, spent). Words and figures only: no chart image, and no colour carries anything (money out is "−$84.12" with its words for a screen reader). A store with fewer than 3 amounts says "2 posted amounts so far. It takes 3 to say what is usual." and still lists them. A store with no posted spending in the window shows nothing, and so does the add form. The tables have two columns: the day or month wraps by words, and a figure is never split across lines (the figure column does not wrap); if a table is ever wider than its box it scrolls inside the box, so 320px, 402px and 300% text never scroll the page (checked down to 134px).

### The shape (for the Insights widgets)

`varyingSpend(entries, aliases, now, timeZone?)` in `@home-budget/core` (`varying-spend.ts`) is pure and exported for the widgets (no widget uses it yet). `entries` are `{ id, date, amountCents, status, merchant? }` (money out is negative; only posted money out of a store's canonical merchant, dated up to today and inside the last 6 calendar months, counts); `aliases` are anything with `{ id, merchant }`; `now` is the moment asked and `timeZone` the household's (default UTC) for "today". It returns one `VaryingStore` for each alias whose store has posted money out in the window (an alias with none has no item), in the aliases' order. The newest-first order is made from the dates (then the id), whatever order the entries come in:

| Field                         | Meaning                                                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `aliasId`, `merchant`         | The alias and its canonical name.                                                                                                     |
| `count`                       | Posted money-out entries in the 6 months.                                                                                             |
| `recent`                      | The latest 8, newest first: `{ entryId, date, cents (positive), daysAgo }`.                                                           |
| `typicalCents`                | Median of `recent` (an even count averages the middle two, half a cent rounds up); `null` below 3 amounts.                            |
| `lowestCents`, `highestCents` | Least and most of `recent`.                                                                                                           |
| `lastVsTypicalCents`          | Newest amount minus typical (positive = more than usual); `null` without a typical.                                                   |
| `months`                      | 6 items, oldest first, this month last: `{ month: "2026-12", label: "Dec 2026", totalCents (positive), count }`; an empty month is 0. |

`varyingTableView(store)` words one store for a table (`heading`, `summary` lines, `amounts` and `months` rows with `moneyCents` as money out). A widget calls `varyingSpend` with its own entries; it never needs the Worker's snapshot.

On the wire the Aliases snapshot carries `varying` (an array of `VaryingStore`, `varyingStoreSchema`), only on the page's own read (`GET /api/aliases/snapshot`), never on the saves and questions. The Worker reads no extra rows: `loadHousehold` already has every entry, so `varyingEntries` keeps only the posted money out of stores that have an alias inside the 6 months (sorted newest first by date, then id; at most 300 a store), leaves out another person's Private entries and private envelopes as the "recent lines" do, and hands them to `varyingSpend`. No bound parameter is spent, so D1's 100-parameter limit never comes into it. Only a day, an amount and the saved merchant are used; raw bank text is never read or kept.

**Known limits:** a store is matched by the entry's saved merchant, so an entry that never got the alias's name (typed by hand, or from before the alias existed, until "Also apply to earlier entries" names it) is not counted. The page's read carries one small item for each alias that has spending, so the answer grows with the number of aliases (a few hundred bytes each).

## Try a bank line

**Try a bank line** is a fold under the list (and last on the page). Its heading "Try a bank line" is outside the fold's summary ("Paste a line from the bank", with the browser's own triangle and a 44px height), so the heading is always a heading. It opens by itself when a line has been typed or an answer is showing. Paste one line from the bank, say if it was money coming in, and press **Try it**. The page says what the aliases make of it, the way reconcile reads it: the alias that wins (with its envelope and owner), the money
movement, two aliases that tie, or that no alias fits and what reconcile would call it. The answer follows the list: save an
alias and the same line reads differently. Under it, the precedence in words: the longest Match that fits wins, a money
movement always beats an alias, a tie guesses nothing, and there is no order to arrange (so nothing to drag).

## What a press says

A status box sits above the list before it has any words, so what a press says is announced: "Saved Graveside Grocer.", "Removed
ATM. It no longer matches anything.", or "Nothing changed" with the reason when the server couldn't be reached. After a save or a
removal focus moves to the status box; a refused form puts focus on the first field to fix (or on "There is a problem" when two or more fields are wrong); a failed removal puts it back on
the form's Remove button. A retry of the same press writes once, because it reuses the press's request id. If the list can't be read
again after a write, the rows stay with "The list may be out of date" and Try again. A row someone else already removed says so, and
the list is read again.

## What a Member sees

Nothing of the data. A member who opens the address sees "This page is for the admin", the page never asks for its data, and the
server refuses their request before it reads anything. The Aliases link is not in their menu.

## What "Yes" does on the server

`apply` carries the moment the question was worked out (`asOf`) and the count it showed. The Worker reads the entries again, works
out the changes with core's `aliasApplyPlan` (the same function that wrote the question), and keeps only the entries untouched
since `asOf` (an entry changed after it, or created after it, is not part of the answer), at most the shown count and 200. Then it
writes **one atomic batch**: the alias, each entry's update guarded on the `updated_at` it was read with (and not locked or
archived), the entry's parts where the envelope moves, one audit line per entry (marked as an alias apply) and the alias's own
audit line. An entry that changed between the read and the write is skipped by its guard, and the answer counts it ("N applied, M
changed meanwhile and were skipped"). A repeat of the same request id answers the same and writes nothing; its numbers come from
the audit lines. The same id with another asOf or count is refused as a conflict. A "hand-set" test reads the audit log: any
person's edit after the entry was created, other than an apply, holds the envelope and owner.

**Known limits** (MR-123):

- The card-payment flag is stored on no entry, so it applies to nothing; clearing an alias's usual owner leaves entries as they are.
- A `#tag` holds both the envelope and the owner, and any edit by a person holds the envelope (the audit line doesn't say which
  field changed), so a few entries that could change are left alone and counted as set by hand.
- There is no apply for typed entries, and none for another person's Private entries (they are never read).
- One apply is one batch of up to about 600 statements (200 entries, up to three each). That is within the Worker's own limits
  and tested with 205 entries, but not measured against production D1; lower the cap if it ever times out.
- "Changed meanwhile" means `updated_at` is later than the moment of the question, to the millisecond.
- The answer applies the newest N entries the question showed (never more than 200), and only then drops the ones changed
  meanwhile, which are counted as skipped. So an entry the admin was never shown is not pulled in behind a changed one. If an
  entry stops qualifying between the question and the save (for example the bank locks it), the entries behind it move up into
  the window: they qualified when the question was asked too, and nothing changed on them since.

## Always put it there? (MR-326)

Not on this page, but it writes to it. When the admin moves a charge to another envelope on the Lynx Ledger (the edit form's Save, or
Find and fix, when every line that moved is one place), a labelled group asks **"Always put X in Y?"** with **Yes, always** and **Just this
once**, or, when an alias already reads the name, **"Change the rule for X from A to B?"** with **Yes, change it**. It is the same alias save
as this page's (one alias per place, MR-200): Yes makes one alias with the name as its Match, or writes the existing row back whole with
only its envelope changed. It is **admin only** (a Member is asked nothing, like the rest of the Aliases), never offered for a Private
line, money in, a line renamed in the same save (the rename offer, MR-202, takes that), or an envelope an alias may not name. **Also apply to
earlier entries** is a box, off every time: ticking it asks this page's question at once and shows "N earlier entries would change." before Yes
(Yes waits for the count), and Yes applies exactly that count in the same write (MR-123). **No version travels with the save:** `POST /aliases`
has none, so, as on this page itself, the last write wins; Yes reads the table again just before it writes and saves only if the same
question still comes out, which narrows the window but cannot close it.
The group stays until it is answered (no timer); focus goes to it when it opens and to its status line after the answer. `rule-offer/` in the
web app, core's `ruleFromFix` (`rule-from-fix.ts`).

## Merging several aliases into one

One company often has a row for each way the bank spells it. **Merge aliases** (under the toolbar, in the page) gives every row a
box to pick it, with a count that is read out as it changes and a **Pick the ones shown** shortcut that follows the search. With two or more
picked, **Merge N aliases** opens a panel (beside the table from 56rem, covering the list on a phone): which picked row keeps its words, the one
name, envelope and owner (offered from what most of the rows already say), and whether to remove the other rows once the kept one catches their words (a row whose words the kept Match doesn't hold has them added to it after a `|`, so nothing is lost).
Under it, one line per picked row says what happens to it, in words and a chip (Kept, Stays, Removed), so the admin reads the result before
pressing Merge. A row is only removed when that changes nothing about what the table reads (MR-175), and the name picked must not already belong to an alias outside the merge. The **Merge them** button on a row that shares its name starts all of this with those rows picked.

Then the page asks the MR-123 question for the earlier entries, the same way a save does: Yes merges and applies in one write, No merges
only, Back returns to the panel. Nothing is deleted: a removed row is archived. The status box says "Merged 3 aliases into Cobweb
Subscription Box." with what was removed and applied.

**On the server**, one batch writes the merge: an audit line on the kept row (guarded: every picked row must still be active and the
request id unseen), the kept row, then each other row (archived or renamed) with its own audit line, then the entries. The same request id
answers the same; other changes under it are refused. A row archived meanwhile makes the whole merge answer `gone`, and nothing is written.

| Call                              | What it does                                                                                             |
| --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `POST /api/aliases/merge-preview` | The question before a merge: the earlier entries it would change, a sample in words, what is left alone. |
| `POST /api/aliases/merge`         | Merge the picked rows. Answers `merged`, `refused` or `gone`. With `apply` it also applies the new name. |

**Known limits:** only the removed row's own words and the recent lines are checked, not every line that could ever come (a future line that holds its words together with another company's longer alias could read differently; turn off "remove" to keep every row); a row changed in another tab after the merge was worked out stops the whole merge (nothing is written and the page says it is gone and reads the list again); no Undo for a merge yet (a removed row can be added again by hand; the audit line keeps its old words); at most 40 rows a merge;
the merge panel isn't offered while a form or a question is open.

## Tidy up with Bob (MR-212 to MR-214)

The goal is **one alias per place**. A household that has used the app for a while has several spellings of the same place, as separate
aliases and as bank names no alias catches yet. **Tidy up with Bob** (a section under the list, before "Try a bank line", admin only, not shown while the table
is empty) asks Bob's model to **suggest** which of them are one place. The model only proposes. The admin ticks, and the app applies
through the checks this page already has.

**What is sent to the model.** Alias names and up to six of their spellings each, plus the 60 most recent distinct bank names no alias
catches (the stored shortened names, never the bank's raw text; a name with a `|` in it is not offered, and a bank line a person has changed, such as one renamed in the Ledger, is not used because its note may hold what they typed). Never an amount, a person, an envelope's name, a note, a date or a
database id, and **nothing tied to a private envelope** (the admin's own included, and bank lines are read as nobody, so a private line is
hidden too). The model answers in short refs (`a1`, `b3`), and the app maps them back, so no id ever leaves the app. The page says all
of this before the button is pressed. The names are put in the prompt as quoted data inside a delimited block, with control characters,
angle brackets and runs of quotes taken out, and the model is told that nothing in them is an instruction.

**Batches.** At most 120 names and 7,000 characters of name text in one batch, which keeps a run's cost predictable. Names are sorted
together so twins sit side by side. When more are left, the page says how many and offers "Run again for the next batch"; the cursor is
a place in the sort order, so aliases saved in between don't make one repeat or vanish. Limit: twins that sort far apart (a name and its
unrelated-looking abbreviation) can land in different batches and so are not seen together.

**What comes back.** Each suggestion is a card: a native checkbox **Merge these** (nothing is ticked at first), a labelled field **Name for
this place** the admin can edit, the members in words ("Alias "Hemlock & Co." (Match: Hemlock & Co). Envelope: Shopping. Owner: Not set.", "Bank name "HMLK CO 8812"" — the envelope and owner are drawn
from the admin's own list and are not sent to the model), and **Skip this group**. When the group's aliases disagree on envelope, owner or Card payment, the card carries a
caution "These disagree on envelope and owner" naming what a merge would pick, and it is never ticked for the admin: **Tick every group** leaves it alone and says so. Core reads the answer strictly (MR-213): not JSON, or the wrong shape, is "Bob's answer couldn't be used"; a
group with a made-up name or ref, fewer than two members, a member already used, a name with a `|` or over 80 characters is thrown away
and counted. A card whose name another alias already has says so at once ("Can't be applied as it is: ...").

**Applying.** **Apply the ticked groups** first shows one summary: how many aliases will be archived, how many spellings added, how many
new aliases made, every alias's change ("Kept. Envelope X becomes Y", the envelope and owner a removed alias had), and which ticked groups can't be applied and why. **Yes, tidy these groups** applies one group at a time through the
existing routes: the merge (`merge-preview`, then `merge`, MR-175) and then the alias save (`POST /api/aliases`, MR-200) for the bank
names, on the alias list read fresh for each group. The spellings are added the way the ledger's rename offer adds one: the alias row is written back whole with only its Match (and name) changed (core's `aliasRowWrite`), so every field it has, one added later included, round-trips. A group of bank names alone makes one new alias (no envelope, no owner). Earlier
entries are never changed. If a group fails, or the merge went through but the spellings were refused, the result lists it in words (for a half-done group, with the bank names that were not added) and
the others carry on; a half-done group stays on the page as the alias that now holds the place plus those bank names, unticked, so it can be tried again; a lost connection stops the run and names the groups not tried (they stay ticked). **Nothing the model says is
stored**: close the section, or leave the page, and it is gone.

**States.** Idle, running (a polite status), resting (Bob's own words when the day's allowance is used up), unavailable (no model bound),
junk, unreachable, nothing to tidy, the suggestions, checking, the summary, applying, done, and done with some groups left undone. After a
press whose button goes away, focus lands on the status box or the next heading, never nowhere. Every state is on `/gallery` (part
`tidy`).

| Call                                 | What it does                                                                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/aliases/cleanup-proposal` | Admin only. `{}` or `{ cursor }`. Answers `proposal`, `resting`, `unavailable` or `junk` (always 200); a Member gets 403. |

It writes nothing but one audit line with counts (never any name or text). It uses the same model, the same daily neuron cap and the
same per-person limit as Ask Bob (`docs/bob.md`, "A second use of the model").

## Where the recent lines come from

"Recent lines" are what the page compares an alias against (how many a Match wins, what a new Match would catch). The Worker
never stores the bank's raw text, so it builds them from the **notes of the entries that came from the bank in the last 90
days** (newest first, at most 200, with the `#tags` taken out). A note is the bank's words as reconcile kept them, which is what
an alias was matched on. A line that belongs to another person's private envelope, or that another person ticked **Private**, is left out of the page's data, not masked (the admin never sees what it was).

## What the server does with a save

A save, a removal or the question before a save is **admin only**: a Member is refused before the request is read. The Worker reads the table fresh and
runs core's form check again on its own rows, so the words are the page's words: a refusal (same words as another row, an
envelope or person that isn't offered, text too long) comes back as an answer, with nothing written. An edit or a removal of a row
that is already gone says so (`gone`). A removal **archives** the row: it leaves the list and stops matching, and stays in the
database (an alias is never deleted). Each change writes one audit line (who, before, after), and a repeat of the same request id
gets the first answer and writes nothing more; the same id used for other changes is refused as a conflict.

**Known limit:** the alias save has **no stale-row guard**: it writes every field it is sent over the row (it does not check that the row is
the one the page read). The Ledger's rename offer therefore reads the Aliases table again just before it writes and sends that row with
only its Match changed, but a change made between that read and the write is still overwritten. The duplicate-words and one-name checks run on the rows read a moment before the write, with no database rule behind them. Two
admin tabs saving at the same moment can add the same words twice, or one edit can overwrite the other (the last save wins, and
both are in the audit lines). The list marks a repeated Match as needing a fix. With one admin this is not worth a rule yet.

| Call                              | What it does                                                                                                                                                                       |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/aliases/names`          | Both roles: the alias names the Ledger's type-ahead offers (the admin's with each Match; none on a private envelope for a Member).                                                 |
| `GET /api/aliases/snapshot`       | The page's data (the active rows, the envelopes and people an alias may name, the money movements, the bank words, the recent lines and, for each store with spending, `varying`). |
| `POST /api/aliases`               | Save a row: a new one, or the one named by `id`. Answers `saved`, `refused` or `gone`. With `apply` it also applies the alias.                                                     |
| `POST /api/aliases/apply-preview` | The question before a save: how many earlier entries it would change, a sample in words, what is left alone. Writes nothing.                                                       |
| `POST /api/aliases/:id/remove`    | Archive a row. Answers `removed` or `gone`.                                                                                                                                        |

## In the demo

The public demo keeps the list in the tab only: what you add or remove is in memory, and a reload starts again. The demo's
switches are `?aliases=list|empty|problems`. "Tidy up with Bob" there answers with a canned set of suggestions about made-up places (there
is no model in the demo), read by the same core code as the real thing.

## The list kit

The Aliases page is the first user of a small kit in `apps/web/src/components/`, so the other editor pages look and behave the same. Each
part takes words and callbacks only; the page owns its rows, columns, words and focus ids. A page's CSS adds only what is special to it.

| Part                       | What it does                                                                                                                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ListCounts`               | The counts line (a polite live region) and a button that shows the rows that need fixing.                                                                                    |
| `ListToolbar`              | A labelled Find field, the native "Show" radio group, then the page's one Add button.                                                                                        |
| `EmptyState`, `NoMatch`    | Empty (why, what the page is for, one button) and "a search found nothing" (its own message, a Clear button).                                                                |
| `DataList`, `CompactRow`   | One list, two looks, one at a time (`useMatchMedia`, 56rem): a table from `columns`, or the compact rows from `compact`. `extra(row)` goes under a row in both looks.        |
| `Chip`                     | A status in words (an optional icon, a visible outline).                                                                                                                     |
| `ListSplit`, `useWideList` | The editor in a panel beside the list from 56rem when the page passes `panel`; below it the page draws the same form over the list (hidden, not removed) with a Back button. |
| `ErrorSummary`             | "There is a problem" with a link to each field, from two mistakes; the page moves focus to it (`focusAttrs`), and to the field when there is one mistake.                    |
| `SummaryList`              | A row's facts as a key and value list.                                                                                                                                       |

A page that uses it keeps the look the same by following these: the counts first, then the toolbar (left out while empty), then the list; a
form opens with focus on its heading in the panel and on its heading when it covers the list too, and Cancel returns focus to the row's Edit; Edit and
Remove buttons are named for their row; every state has words and an icon, never colour alone; and each state is on `/gallery`.
