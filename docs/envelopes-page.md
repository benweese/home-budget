# The Envelopes page

Where both people make, change, close and reopen **custom and fund envelopes**: an envelope for one purpose, like a trip, a party
or a gift fund, with a first day, a last day and a total. It is at `/envelopes`, fits a phone, and is in the "Switch page" menu
for the admin and the member alike on every screen width. The three weekly envelopes are listed but never changed here.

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

A **fund** is money someone else gave you for a purpose. It keeps a tally: **put in, less spent, less given back**. You type
each deposit in by hand (**Add money**), spending is any charge tagged with the fund's word, and when some goes back to the giver
you press **Give money back** (a "check back"). A reimbursement from savings changes nothing. Everyone sees a fund: a fund can't be private. Once it is over, the row says "Check back $X." or "Ask for $X more." ([MR-135](./money-rules)).

Both people can do all of it. There is no approval step: the audit history records who did what.

## What is on it

1. **The list.** A count ("3 open envelopes, 1 closed.") and the envelopes in two groups, **Open** and **Closed**. A row shows
   the name, a chip for each of Fund, Private and Closed, where it stands today ("Open.", "Used up. It closes by itself.",
   "Closed on Dec 1, 2026. It can be reopened through Dec 7, 2026; after that it is archived."), and its dates, total, spent, left, tag and who made it. Buttons name the envelope ("Edit Family
   reunion"), so a list of buttons can be told apart.
2. **The form.** **Add an envelope** and each row's **Edit** open it. Fields: **Name**, **Tag**, **Kind** (Budget or Fund),
   **First day**, **Last day**, **Total** and "Make this envelope private". Each mistake is written on its own field and focus
   goes to the first one. The server checks again on its own rows (a tag clash with an envelope the person can't see is worded
   without naming it). **The tag can't change once the envelope is made**, because notes already use it. A total under what is
   already spent is allowed, with a "Heads up".
3. **Close.** **Close** asks first ("Yes, close it" or "No, keep it open", focus on the safe answer). The status then says what was
   left goes back to your cash flow.
4. **Reopen.** A closed envelope in the week it was closed in, with something left, has **Reopen**. One with nothing left says to
   raise the total first (a fund needs nothing left). After the week it is archived and gone from the list.
5. **A fund's money.** A fund row shows Expected (the total typed on the form), Put in, Spent, Given back and Left. Every dollar figure follows the one money rule (MR-160): what an envelope has is green, what was spent or given back is red with a minus, and a Left below zero reads "−$12.50 left" with "It is over its amount." in the status line (never "−$12.50 over"). **Add money**
   and **Give money back** open a small form (amount, day, note) under the row; a check back can't be more than the fund holds.
6. **The weekly envelopes.** In their own card, with no buttons: they are never closed, renamed or archived here, and their
   amounts are set by the admin.

## Private envelopes

The maker can hide a budget envelope's name (a fund can't be hidden: "A fund can't be private. Everyone sees it."). The other person sees "Gomez made a private envelope" with its **total, spent and left**
and nothing else: no name, tag, kind or dates, and an opaque id. Only the maker renames it, changes it, closes it, reopens it or
turns Private off; for anyone else the buttons aren't there and the row says why. The Worker does this through its one privacy
check (`privacyFor`), never in the page. The tag of a hidden envelope stays taken: trying it says only "that tag is already taken".

## What a press says

A status box sits above the list before it has any words, so what a press says is announced: "Added Spring picnic.", "Closed
Family reunion. What was left goes back to your cash flow.", or "Nothing changed" with the reason when the server couldn't be
reached. After a save or a change focus moves to the status box; a refused form puts focus on the first field to fix; a failed
close puts it back on that row's Close button. A retry of the same press writes once, because it reuses the press's request id.
If the list can't be read again after a write, the rows stay with "The list may be out of date" and Try again. An envelope someone
changed first says so ("It changed first"), and the list is read again.

## What the server does

- **Save, close, reopen** run core's checks on the Worker's own rows. A check that doesn't pass is an answer, not an error:
  `refused` (with the words for each field), `blocked` (a weekly envelope, someone else's private one, a reopen with nothing
  left), `stale` (the envelope changed since the person opened it: every write carries the **version** it was made from) or
  `gone`. Nothing is written for any of them.
- **One write, one audit line** (who, before, after). A repeat of the same request id gets the first answer and writes nothing
  more; the same id used for something else, or by the other person, is refused as a conflict.
- **Auto-close.** A custom budget envelope with nothing left closes by itself (a fund never does). The Worker records that (a
  "system" audit line) whenever an envelope is saved, closed or reopened here and when a charge is added from the pages;
  everywhere else the page works it out when it reads.
- **Never deleted.** There is no delete route, and a database rule refuses one.

| Call                                       | What it does                                                                                                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/envelope-editor`                 | The page's data (every envelope as this person may see it, the tags already taken, today).                                     |
| `POST /api/envelope-editor`                | Save: a new envelope, or the one named by `id` and `version`. Answers `saved`, `refused`, `gone`, `stale` or `blocked`.        |
| `POST /api/envelope-editor/:id/close`      | Close. Answers `closed`, `gone`, `stale` or `blocked`.                                                                         |
| `POST /api/envelope-editor/:id/reopen`     | Reopen. Answers `reopened`, `gone`, `stale` or `blocked`.                                                                      |
| `POST /api/envelope-editor/:id/fund-money` | A fund's deposit or check back (body: request id, kind, cents, day, note). Answers `recorded`, `refused`, `gone` or `blocked`. |

## Known limits

- **Deposits aren't matched from the bank.** They are typed by hand, as decided. How a reimbursement pull from savings is matched
  to a fund purchase is not built: it is a money movement with no envelope, so it is internal and never changes the tally.
- **A deposit can't be marked private by itself.** A fund is never private, so its deposits' notes are shown to everyone.
- **Archived is computed, not stored.** No job runs; the passing of the closing week is what archives an envelope.
- **Auto-close is recorded when a charge is added from the pages or an envelope is written from this page.** A charge that
  arrives another way (the bank pull, the Ledger's add) shows the envelope as used up on the page straight away, but the closed day
  is saved the next time one of those writes runs.
- **Two tabs, one envelope.** The version check refuses the second save ("It changed first"); nothing is overwritten.
- **Weekly amounts** are the admin's, set elsewhere, and are out of this page's scope.
