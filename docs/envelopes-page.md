# The Envelopes page

Where everyone looks at **custom and fund envelopes**, and both the admin and the member make, change, close and reopen them: an envelope for one purpose, like a trip, a party
or a gift fund, with a first day, a last day and a total. It is at `/envelopes`, fits a phone, and is in the "Switch page" menu
for the admin and the member alike on every screen width (on a phone that menu is the panel the bottom bar's Menu tab opens; Envelopes has no tab of its own there). The three weekly envelopes are listed, never closed for good or renamed; the admin changes what each holds a week ([MR-183](./money-rules)) and can close one for the week ([MR-184](./money-rules)).
The member sees the same list, the same numbers, the same "See the charges" links and the same Add, Edit, Close and Reopen buttons for custom and fund envelopes ([MR-132](./money-rules)), and none of a fund's money buttons or the weekly rows' buttons (Change amount, Close this week): those stay the admin's.

It reads one thing, the Envelopes snapshot (`GET /api/envelope-editor`), and core's view models word it
([MR-130 to MR-136](./money-rules)). The page decides nothing: the words, the checks and who may change what all come from
core and the Worker.

## In plain words

A custom envelope holds money back for a purpose between two days. Charges tagged with its word (`#reunion` in a note) come out
of it, and until the last day what it has left is held back from your cash flow. When it is used up it closes by itself, and when
you close it, **what is left goes back to your cash flow**. Closing keeps the envelope and its history: nothing is ever deleted,
and a closed envelope can be reopened if it still has something left, **until the week it was closed in is over** (envelope
weeks run Tuesday to Monday). After that it is **archived**: it drops out of this page and out of every picker and list (the
spend check, Partner's and the Ledger's pickers, the alias envelope choice), its entries keep its name, and nothing is deleted
([MR-136](./money-rules)).

A **fund** is money held in savings for a purpose. It **starts with an amount** (the form's Starting amount) that is on the
envelope only: it is not in the Ledger and not in your checking balance, so it holds nothing back in the forecast. Charges tagged
with the fund's word are paid from checking: each comes off what the fund has left and adds to **what savings owes checking**.
Money in tagged with the fund (a transfer back from savings, or any income) only pays that debt down: it never raises the fund.
You can tag money in on the Add form, on the edit form and, as the admin, on a locked line; the fund's word in the note works
too. **Money back from savings** records one by hand and **Give money back** records a "check back"; both are the admin's. Once it is over, the row
says "Move $X from savings to checking." or "Move $X from checking to savings." ([MR-135](./money-rules)). Everyone sees a fund: a fund can't be private.

If a money movement was entered wrong, the admin can **correct what is left**: type what the fund should have left, a day and an
optional note, and the app records one dated, audited correction. Left and Owed to checking recalculate from it, nothing old is
rewritten or deleted, and checking is untouched. It shows as its own line in the fund's history, and **Undo** (right after, or from
that line) stops it counting while the row stays in the history ([MR-138](./money-rules)).

A fund can also have a **goal** (MR-320): an amount to reach and, if you like, a day to reach it by. **Set a goal** is in the fund's More
section (the admin and the member both have it; Change the goal once one is set; leave both fields empty to clear it). The fund's row
then says where it stands in words and with an icon, never colour alone: "Ahead", "On track" or "Behind" ("$600.00 by Dec 20, you're
$40.00 behind."), "Done" once it holds the amount, "Day passed" if the day went by short, or "No day set" with what is still to go.
Underneath it says what to set aside each week to arrive on the day. The pace is a straight line from nothing on the fund's first day to the amount on the goal's day, with a dollar of slack. Ask Bob ("Are our funds on track?") and the Discord `/funds` line
say the same words. A goal changes nothing about the fund's money. A savings plan (`/plans`) has its own goal and is not touched.

**Both people change envelopes** (add, edit, close, reopen), with no approval step: the audit history records who did what (the signed-in person, never a role). The weekly envelopes are locked for both, and the page says so once above them ("The weekly envelopes can't be renamed or closed for good. Only the admin can close one for the week or change its amount."; both people read the same words). A fund's money is the exception: only the admin puts **money back from savings**, gives money back and **corrects what a fund has left** (and undoes a correction); a member has none of those buttons and the app refuses the call. Another person's private envelope has no buttons for anyone and says whose it is. An empty list says the same to both and has Add.

## What is on it

1. **The list.** A count ("3 open envelopes, 1 closed.", with "1 needs a look." when an open one is over its amount or past its
   last day) and the envelopes in two groups, **Open** and **Closed**. Each envelope is **one compact row** on a phone: its name
   with an **Edit** button beside it, then what is **left**, what was **spent** and the **total** (a fund says what it **started
   with**), then a chip for each of Fund, Private, Closed, Weekly, **Over its amount** and **Past its last day**, where it stands
   when that is more than "Open." ("Used up. It closes by itself.", "Closed on Dec 1, 2026. It can be reopened through Dec 7, 2026;
   after that it is archived."), a fund's "Move $X from savings to checking." line, **See the charges** (a 44px link, for
   everyone), and a **Details** fold with its dates, tag, who made it and, for a fund, what was given back and what checking is
   owed. From 56rem the same rows are a **table** (Envelope, Left, Spent, Amount, Status and details, then the buttons), with the
   form under it (56rem to 70rem) or beside it (from 70rem); only one of the two looks is ever in the page. Buttons name the
   envelope ("Edit Family reunion"), so a list of buttons can be told apart.
2. **The form.** **Add an envelope** and each row's **Edit** open it. On a phone it takes the whole screen in place of the lists
   (they are only hidden, so nothing is lost) and starts with **Back to the list**; from 56rem it sits in a panel and the table
   stays. Its heading takes focus; Cancel or Back puts focus on the row's Edit (or on Add). Fields: **Name**, **Tag**, **Kind**
   (Budget or Fund), **First day**, **Last day**, **Total** and "Make this envelope private". Each mistake is written on its own
   field; from two mistakes a "There is a problem" summary with a link to each field takes focus, with one the field does. The
   server checks again on its own rows (a tag clash with an envelope the person can't see is worded without naming it). **The tag
   can't change once the envelope is made**, because notes already use it. A total under what is already spent is allowed, with a
   "Heads up".
3. **More for this envelope** (under the form of an envelope that exists; nothing for a new one). **Close** asks first ("Yes, close
   it" or "No, keep it open", focus on the safe answer). The status then says what was left goes back to your cash flow and the
   form shuts.
4. **Reopen** (same place). A closed envelope in the week it was closed in, with something left, has **Reopen**. One with nothing
   left says to raise the total first (a fund needs nothing left). After the week it is archived and gone from the list.
5. **A fund's money.** A fund row shows Started with (the total typed on the form), Spent, Given back, Left and Owed to checking.
   Every dollar figure follows the one money rule (MR-160): what an envelope has is green, what was spent or given back is red
   with a minus, and a Left below zero reads "−$12.50 left" with an **Over its amount** chip and "It is over its amount." in words
   (never "−$12.50 over"). **Money back from savings** and **Give money back** are in the fund's More section, for the admin only (a member's
   More section has Close and Reopen and no money buttons); each opens a small
   form (amount, day, note) in the editor's place, and Cancel returns to the row's Edit. A check back can't be more than the fund
   holds.
6. **The weekly envelopes.** In their own card, as rows or a table with **See the charges**: they are never closed for good, renamed or archived here (the card says so once, not on every row). The admin has **Change amount** and **Close this week** on each row (a member has no button, and the card says only the admin changes an amount). It opens a small form under the rows (its heading takes focus): **New weekly amount** (dollars and cents, from $0.00 to $100,000.00; "It holds $225.00 a week now." and any change already waiting are said above it) and **Starts**, a native choice of "This week, from Dec 1, 2026" or "Next week, from Dec 8, 2026". A change starts at a week's first day and never reaches back, so earlier weeks keep their amount ([MR-183](./money-rules)). An amount the week already holds is refused in words; one under what is already spent saves with a "Heads up". Saving says what holds ("Groceries is now $250.00 a week, from Dec 1, 2026." or "...will be... from Dec 8, 2026.") in the weekly card's own status box, which takes focus; Cancel returns focus to the row's button. The amount is the envelope's weekly-amount row itself, the one the forecast, Partner's page, the dashboard and the Ledger read: nothing is copied.
7. **Close this week (MR-184, MR-185).** The admin can close a weekly envelope for the current week only ("we are not shopping
   this week"): each weekly row has a **Close this week** button (named for the envelope, 44px). A closed week holds nothing
   back (the forecast and the Open total leave the unspent allowance out), the cards and the row say **Closed this week** in
   words (with a padlock, never only colour), and the envelope opens again by itself on the next week's first day. Charges already
   made still count and show, so an envelope that was over stays over (red, with its minus). The row then offers **Reopen**
   (named "Reopen Shopping for this week"), any day of that week. There is no confirm step: nothing is lost and Reopen undoes it.
   The Member sees "Closed this week" but has no button; the card says only the admin can close one for the week. A closed row's
   figures say **Closed** where they would say how much is left (an over envelope keeps its minus). The press names the week the
   page showed: left open past the Monday-to-Tuesday midnight, it is told a new week has started and the list is read again.

The member sees the same list (the rows, the numbers, **See the charges**, the Details fold) and has the same buttons: Add, Edit and the More section
(Close and Reopen), but not a fund's money (money back from savings, give money back, a correction), a weekly row's Change amount or Close this week (those stay the admin's, and the weekly card says so).
What may be changed is core's call for each row, the same for both people (a weekly envelope, another person's private
one and a closed envelope past its week can't be), and a row that can't be changed says why in words instead of Edit.

## Private envelopes

The maker (the admin or the member) can hide a budget envelope's name (a fund can't be hidden: "A fund can't be private. Everyone sees it."). **Nobody but the maker ever sees a private envelope by name, the admin included, on this page and on every other.** The other person sees "Gomez made a private envelope" (or "Morticia made a private envelope") with its **total, spent and left**
and nothing else: no name, tag, kind or dates, and an opaque id, with no buttons and the reason in words ("Only Gomez can change a private envelope."). The maker reads and changes their own by name, and only the maker turns **Private** on or off (the form says so in words in place of the box). The cut is the same for both people, made in core's
`envelopesSnapshotOf` (through the Worker's own `privacyFor`) and never in the page. The Worker answers a write on someone else's private envelope with `gone`, by its real id or its opaque one, and writes nothing. The other person's private tag stays taken: trying it says only "That tag is already taken". Its charges page, the Ledger, the dashboard, every note and Discord also show it as "Private", with the numbers kept.

## What a press says

A status box sits above the list before it has any words, so what a press says is announced: "Added Spring picnic.", "Closed
Family reunion. What was left goes back to your cash flow.", or "Nothing changed" with the reason when the server couldn't be
reached. After a save or a change focus moves to the status box; a refused form puts focus on the first field to fix; a failed
close puts it back on that Close button (it sits in the open form's More section). A retry of the same press writes once, because it reuses the press's request id.
If the list can't be read again after a write, the rows stay with "The list may be out of date" and Try again. An envelope someone
changed first says so ("It changed first"), and the list is read again.

## What the server does

- **Save, close and reopen are open to both people** (`access: "any"` in the route table); **a fund's money (`fund-money`, both kinds, the correction and its Undo) is the admin's** (`access: "admin"`, a member gets 403 before the body is read). What a person may not change is decided on the Worker's own rows, in words, with nothing written: a weekly envelope or an archived one is `blocked` (a member's weekly words name the admin), and another person's private envelope is `gone` to the admin and the member alike (they only have its opaque id). Every other admin route still refuses a member with a 403 (a test walks the whole route table). Each audit line carries the signed-in person's id. A request id belongs to the person who made it (the other person's repeat is a 409). The mock answers the same.
- **Save, close, reopen** run core's checks on the Worker's own rows. A check that doesn't pass is an answer, not an error:
  `refused` (with the words for each field), `blocked` (a weekly envelope, an archived one, a reopen with nothing
  left), `stale` (the envelope changed since the person opened it: every write carries the **version** it was made from) or
  `gone`. Nothing is written for any of them.
- **One write, one audit line** (who, before, after). A repeat of the same request id gets the first answer and writes nothing
  more; the same id used for something else, or by the other person, is refused as a conflict.
- **Auto-close.** A custom budget envelope with nothing left closes by itself (a fund never does). The Worker records that (a
  "system" audit line) whenever an envelope is saved, closed or reopened here and when a charge is added from the pages;
  everywhere else the page works it out when it reads.
- **Never deleted.** There is no delete route, and a database rule refuses one.

| Call                                                      | What it does                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/envelope-editor`                                | The page's data (every envelope as this person may see it, the tags already taken, today). Admin and member.                                                                                                                                                                                                                                                                                  |
| `POST /api/envelope-editor`                               | Admin and member. Save: a new envelope, or the one named by `id` and `version`. Answers `saved`, `refused`, `gone`, `stale` or `blocked`.                                                                                                                                                                                                                                                     |
| `POST /api/envelope-editor/:id/close`                     | Admin and member. Close. Answers `closed`, `gone`, `stale` or `blocked`.                                                                                                                                                                                                                                                                                                                      |
| `POST /api/envelope-editor/:id/reopen`                    | Admin and member. Reopen. Answers `reopened`, `gone`, `stale` or `blocked`.                                                                                                                                                                                                                                                                                                                   |
| `PUT /api/envelopes/:id/weekly-amounts`                   | Admin only (a Member gets 403 before the body is read). A weekly envelope's amount from this week's or next week's first day (body: request id, version, cents, start). Answers `saved` (with the first day), `refused`, `gone`, `stale` or `blocked`.                                                                                                                                        |
| `POST /api/envelopes/:id/close-week`                      | Admin only. Close a weekly envelope for the current week (body: request id, version). Answers `closed`, `gone`, `stale` or `blocked`.                                                                                                                                                                                                                                                         |
| `POST /api/envelopes/:id/reopen-week`                     | Admin only. Reopen it for the week. Answers `reopened`, `gone`, `stale` or `blocked`.                                                                                                                                                                                                                                                                                                         |
| `POST /api/envelope-editor/:id/fund-correction`           | Admin only (MR-138). Correct what a fund has left (body: request id, `leftCents` = what Left should be, day, note). The Worker works the difference out from its own numbers and writes one dated correction row plus an audit line; no entry is written or changed. Answers `recorded` (with the words for what changed), `refused` (per field: `left`, `day`, `note`), `gone` or `blocked`. |
| `POST /api/envelope-editor/:id/fund-correction/:cid/undo` | Admin only (MR-138). Stops one correction counting (the row stays, marked undone). Answers `undone`, `gone` (already undone or never made) or `blocked`.                                                                                                                                                                                                                                      |
| `POST /api/envelope-editor/:id/fund-money`                | Admin only (a Member gets 403 before the body is read). A fund's deposit or check back (body: request id, kind, cents, day, note). Answers `recorded`, `refused`, `gone` or `blocked`.                                                                                                                                                                                                        |

## The charges behind an envelope

Click an envelope (its card on Partner's page, the dashboard or the Lynx Ledger, or "See the charges" on its row here) and a page lists the charges counted against it, like the Sheet's envelope view (MR-150). It has its own address (`/envelopes/<id>`) and no Menu entry.

- **The week.** A weekly envelope shows this Tuesday-to-Monday week, with Previous week and Next week buttons for the weeks before (as far back as the page's data goes: about seven weeks, and the button says so). A custom envelope or a fund shows its own dates, from its first day on, late lines included.
- **Each line** says its day, what it was, who it belongs to (the household's lines name nobody), its status (Planned, Charged, Pending or Posted) and this envelope's share of it. Money out is red with a minus sign ("−$87.40"), money in is green with none ("$250.00"); a screen reader hears "Money out" or "Money in" too.
- **Totals** are the card's own words ("$137.60 left"), then Set aside, Moved and Spent, or for a fund Started with, Spent, Given back, Paid back and Owed to checking. For this week it also says what the forecast still holds back for the envelope.
- **Not counted.** A line dated after today, and a refund on a weekly envelope (which gives nothing back), are listed in a second group with the reason, so nothing disappears.
- **A rolled charge** (a Charged or Pending line the bank pull moved to a later day) is listed in the week it was spent in, on that day, with a note.
- **Private.** A line another person marked Private shows its amount, day, status and owner but "Private transaction" for its words. Another person's private envelope shows its totals and who made it, and no lines.
- **Not found.** An envelope that is not there, or is archived (MR-136), says so in plain words, with a link to the Envelopes page.

## Known limits

- **Paybacks aren't matched from the bank.** They are tagged by hand, as decided (money in with the fund's `#tag`, or the
  envelope picked on the line). A pull from savings only counts once it is tagged to the fund (MR-135); an untagged money
  movement is internal and never changes what is owed.
- **A payback can't be marked private by itself.** A fund is never private, so its paybacks' notes are shown to everyone.
- **A goal's pace reads what the fund holds, not what was put in (MR-320).** Left drops when a charge is tagged to the fund, and a
  fund holds no dated record of deposits (raising its starting amount overwrites the old one), so the pace line can't be measured
  from contributions. A fund that is spent on as it goes (gifts bought along the way) can read "Behind" against a goal to hold
  the amount, which is true of the money held but may not be what the goal means. Leave the goal off such a fund, or set it on
  the amount to hold on the day. Two people saving a goal one after the other: the last save wins (no version is checked).
- **Archived is computed, not stored.** No job runs; the passing of the closing week is what archives an envelope.
- **Auto-close is recorded when a charge is added from the pages or an envelope is written from this page.** A charge that
  arrives another way (the bank pull, the Ledger's add) shows the envelope as used up on the page straight away, but the closed day
  is saved the next time one of those writes runs.
- **Two tabs, one envelope.** The version check refuses the second save ("It changed first"); nothing is overwritten.
- **Weekly amounts** are changed from this week or next (MR-183), one change at a time: the form shows the next change that is waiting, not every one planned further out, and a change for next week replaces the row of that week. A weekly envelope's name, tag and Private setting are never edited, and a built-in envelope can't be closed, archived or deleted.
- **Weekly amounts: rows dated mid-week, and a passed Tuesday.** A weekly-amount row that already exists with a first day in the middle of a week (the seed or the import wrote it, the form never does) can override a this-week change for the later weeks, because the amount in force is the latest row that has begun by a week's first day. And a this-week change is dated at that week's Tuesday even when it has passed, so it changes "left" for the whole week at once, charges already made included.
- **Charges page: weeks reach back about seven weeks** (the data the page reads carries every entry that far; older posted lines are left out of the snapshot). Fixing an old week needs a longer window.
- **Charges page: a line does not link to its Ledger day**, because the Ledger has no address for a day yet.
- **Charges page: a charge can't be edited from it.** Edit it in the Lynx Ledger.

## Sale events

Under the envelopes the page has a **Sale events** section: a one-off sale with a budget that tagged purchases draw down, in words ([Sale events](./sale-events), MR-440 to MR-443). It has nothing to do with an envelope's own money.
