# The Cards page

The admin's list of **cards**: the last four digits of a card, who it belongs to, and from which day to which day. It is **admin only**
(`/cards`) and fits a phone. It is a row on the Account page (the Manage list), reached from the foot link of the sidebar, on every screen width. Anyone else who opens it sees "This
page is for the admin" and none of the data.

It reads one thing, the Cards snapshot (`GET /api/cards/snapshot`), and core's view models word it ([MR-126](./money-rules)). The
page decides nothing: the words, the checks, the problems and the look-up all come from core, and the look-up uses the same
functions reconcile does, so what the page says about a bank line is what reconcile will do with it.

## In plain words

A bank line says which card paid ("... Card 1031"), not who it belongs to. The Cards registry says "card 1031 is Morticia's from Oct 1".
Reconcile reads the four digits off a line, finds the row that covers that day and gives the line to its owner. A card nobody
listed goes to the household and is flagged ("whose card is this?"). A replaced card is a **new row from an effective day**, and
the old row ends the day before, so history keeps its owner.

This page is where the admin keeps that list. Nothing here moves money. **Changing a row does not rewrite earlier entries**: it
changes how later bank lines are read. The exceptions (MR-186), both when the bank pairs a line with an entry already there: a
transaction a person typed goes to whoever's card paid for it, and an entry nobody owned (the household's, not typed by a person,
no `#tag` in its note) takes the card's owner.

## What is on it

The page is built from the shared **list kit** (the same parts the Aliases, Money movements and Recurring pages use). **The list
comes first**; Edit opens a panel, and "Check who a bank line belongs to" sits under the list as before.

1. **The list.** A count ("2 cards.", or "Showing 1 of 2." when a search or "Show" narrows it) and, when some rows need fixing,
   "1 needs fixing." with a button that shows just those. The count and that line cover the whole list, so a filter never hides a
   problem. Then the **toolbar**: **Find a card (digits, owner or notes)** (narrows as you type), **Show** (All, Needs fixing,
   Ended: native radio buttons) and the one **Add a card** button, then **Show ended cards** as before. Rows in use come first,
   then ones yet to start, then ended ones; ended rows are hidden unless **Show ended cards** is on, **Show: Ended** is picked, or
   they have a problem.
   - **Two looks, one at a time.** From 56rem (the page reads the width, so a screen reader never meets both) the rows are a real
     table: **Card** (each row's header, "Card ending 1031"), **Belongs to**, **Status** ("In use", "Starts Oct 1, 2026", "Ended
     Sep 30, 2026", with the chips and why a row needs fixing), **Days**, **Notes** and an **Edit** button. Below 56rem each row is
     compact: the **card** (a level-3 heading) with a 44px **Edit** button at its right, then "Owner · Status · Days", then chips
     (Needs fixing, Editing now) and, for a row that needs fixing, why. A phone shows the first rows near the top of the page. The
     notes, **End** and **Remove** are in the form Edit opens.
   - **Nothing there yet** says why and has the page's one Add button (the toolbar is not drawn). **A search or Show that finds
     nothing** says "No card has those words.", "Nothing needs fixing." ("Nothing that matches needs fixing." while a search is on)
     or "No card has ended." with a button that brings the rows back ("Clear the search", "Show all", "Show all that match"). Each
     of those buttons and "Show the ones that need fixing" disappears when pressed, so focus goes to the Find field or the checked
     Show choice.
2. **Rows that need fixing.** A row has a **Needs fixing** chip (an icon and the words) and says why under it: a card that isn't
   four digits, a last day before the first, the same card on two rows whose days overlap (reconcile ignores both until one is
   fixed), or an owner who is no longer one of the people. These are the problems reconcile already finds (`cardRowProblems`); the
   page only words them.
3. **The form.** **Add a card** and each row's **Edit** open it. From 56rem it sits in a **panel** (a raised region with a
   heading, not a modal): under the table up to 70rem, beside it from 70rem. On a phone it takes the screen in place of the list,
   with **Back to the list** first (the list is hidden, not removed, so Find and the look-up keep what was typed). Focus goes to the
   form's heading, and Cancel (or Back) returns focus to the row's Edit, or to the Find field when Find or Show has hidden the
   row. Fields: **Last 4 digits**, **Belongs to** (the people with a login), **First day** (empty = since always), **Last day**
   (empty = still in use) and **Notes**. A card that is already saved also shows **Saved now**, a fold with the row's facts. Each
   mistake is written on its own field; with two or more, **There is a problem** at the top of the form takes focus and links to
   each field, and with one focus goes to that field. Days that overlap another row for the same card are a mistake on the card
   field, naming the other row's days. Changing a row says "Entries already placed keep the owner they have." Saving is checked
   again by the server on its own rows, and a refusal from it is written on the fields it names.
4. **End or remove this card.** Under the form of a saved card (not a new one) is its own section with **End** and **Remove**,
   named for the card and its days. **End** opens a small box with the day it ends (today for a card in use). It refuses a day
   before the row's first day, and a result that would overlap another row. After it the page says what the row now covers and the
   day a replacement can start (the day after), and the form closes. A row that has a last day also offers **No last day**, which
   takes it away (under the same overlap rule). **Cancel ending** closes the box and returns focus to End.
   The section says both close the form, so any change typed in it is saved first.
5. **Remove.** In the same section, **Remove** asks first ("Yes, remove it" or "No, keep it", focus on "No, keep it"). Removing
   **archives** the row: it leaves the list and stops mapping its card, and the row is kept in the history, not deleted.
6. **Check who a bank line belongs to.** Paste one line from the bank, optionally pick a day (empty = today), say if the money came in
   and press **Look it up**. The page says the card on the line, the owner and the rule that decided: an alias that names an owner,
   a virtual-card charge, a payment to a household card, the row for that card on that day, or the household when no row covers
   it (flagged). A money movement says it has no card rule. The answer follows the list: save a row and the same line reads
   differently. **The pasted line is read in the page and never stored or sent.** **Clear** forgets it.

## What a press says

A status box sits above the list before it has any words, so what a press says is announced: "Saved Card ending 2468.", "Ended
Card ending 1313. It now covers: Through Dec 31, 2026.", "Removed Card ending 1031.", or "Nothing changed" with the reason when
the server couldn't be reached. After a write focus moves to the status box; a refused form puts focus on the error summary (two
or more mistakes) or on the field to fix; a refused End puts it on the day; a failed removal puts it back on that row's Remove
button (the form stays open). A retry of the same press writes once, because it reuses the press's request id. If the list can't
be read again after a write, the rows stay with "The list may be out of date" and Try again. A row that changed since it was opened
("That card changed since you opened it, so nothing was saved") or that someone else already removed says so, closes the form and
the list is read again. A new card saved while Show is narrowed puts Show back on All, so it is seen.

## What a Member sees

Nothing of the data. A member who opens the address sees "This page is for the admin", the page never asks for its data, and the
server refuses their request before it reads anything. The Cards link is not in their menu.

## What the server does with a write

A save, an end or a removal is **admin only**: a Member is refused before the request is read. The Worker reads the table fresh and
runs core's checks again on its own rows (`cardSaveCheck`, `cardEndCheck`, `cardRemoveCheck`), so the words are the page's words:
a refusal comes back as an answer with nothing written. A write goes through only while the row is still as the page read it (the
`basis`), checked in core and again inside the SQL, so two admin tabs can't overwrite each other: the second one is told the row
changed. The same goes for days that overlap: a new row, an edit and an end day each check, inside the same statements that write
them, that no other active row for the card shares a day (open ends count as every day), so two tabs can't leave two rows that
reconcile ignores; the write that loses is told the row changed (`stale`) and the page reads again. This is a check in the
statements, not a database rule. A removal **archives** the row (`archived_at`); nothing in the Cards table is ever deleted or replaced. Each change writes
one audit line (who, before, after), and a repeat of the same request id gets the first answer and writes nothing more; the same id
used for other changes, or by another person, is refused as a conflict.

| Call                         | What it does                                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `GET /api/cards/snapshot`    | The page's data (the active rows, the people a card may belong to, and what reconcile reads a bank line with).          |
| `POST /api/cards`            | Save a row: a new one, or the one named by `id` with its `basis`. Answers `saved`, `refused`, `stale` or `gone`.        |
| `POST /api/cards/:id/end`    | End a row on a day, or clear its last day with `on: null`. Answers `ended` (with `same`), `refused`, `stale` or `gone`. |
| `POST /api/cards/:id/remove` | Archive a row. Answers `removed`, `stale` or `gone`.                                                                    |

## In the demo

The public demo keeps the list in the tab only: what you add, end or remove is in memory, and a reload starts again. The demo's
switches are `?cards=list|empty|problems`.
