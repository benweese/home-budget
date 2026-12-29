# The Bank page

The admin's page for the connected accounts and for what the bank pulls and reconcile found. It was called Reconcile, and its address is still `/reconcile`. It is **admin only** and fits **every screen**:
it is a row on the Account page (the Manage list) on a phone and on a computer, so the admin can check a failed bank pull and press **Pull now** from an iPhone (checked at 402px and 320px, at 200% to 300% text and in high contrast). Anyone else who opens it sees "This page is for the admin" and none of the data. While the app finds out who is using it the page says "Loading…"; if the role can't be read it says so and has its own "Try again" button. On a phone it is one column; from 64rem Needs you sits beside the last run. **Pull now** is a full-width button on a phone, and its answer (pulled and saved, a dry run, refused, or failed) shows right under it, not further down the page.

It reads one thing, the Reconcile snapshot (`GET /api/reconcile`), and core's `reconcilePage` turns it into words
([MR-106](./money-rules)). The page decides nothing.

## In plain words

This page shows what the last bank pull and reconcile run found: how the bank's list lined up with what the household has
written down. Most of it matches by itself. (The scheduled pull that makes those runs is built and tested against a fake bank; see
[Hourly jobs](./hourly-jobs).) This page is for the few things that don't, and it is the only place the admin has to decide anything.

The **Bank** button on the [dashboard](./dashboard) opens it. Nothing here moves money at the bank, and nothing here
deletes anything. **Skip this one**, **Ended**, **Drop this?** and **Undo the last reconcile** archive entries (they stay in
the record, hidden from the lists), and **Still coming** keeps it waiting.

### Which button, and when

| Button            | Where it shows | Press it when                                                              | What it does                                                                                                                                  |
| ----------------- | -------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **Still coming**  | Didn't post    | The money should still arrive and you want to keep waiting.                | Starts the waiting count again from today. The entry keeps rolling forward and may be back here later.                                        |
| **Skip this one** | Didn't post    | It isn't happening this time (a bill you paid some other way, say).        | Archives the entry. If it came from a recurring item, the item carries on.                                                                    |
| **Ended**         | Didn't post    | It isn't happening again, such as a service that was cancelled.            | Archives the entry and ends the recurring item the day before this one. An entry typed in by hand has no item to end, so it is just archived. |
| **Drop this?**    | Drop this?     | The bank showed it as pending, then it vanished, and you agree it is gone. | Asks first ("Yes, drop it" or "No, keep it"). Yes archives the entry.                                                                         |

If an entry is locked (Posted and confirmed) the page says it can't change here and nothing happens. If the entry changed
since the page was read, the press writes nothing and the page says so in words.

### The two lists

- **Needs you** has the entries with buttons: **Didn't post** (an entry that rolled forward for the number of business days
  in Settings and still hasn't reached the bank; a paycheck gets one business day) and **Drop this?** (a pending entry that
  vanished at the bank a week or more ago).
- **For your information** has **Not at bank** (typed in as posted, but no bank line matches it) and **Amount differs**
  (the bank's amount replaced yours; the card shows both). These have no button, so they never count in "N items need you".

### What a Member sees

Nothing of the data. The page is admin only. A member who opens the address sees "This page is for the admin",
and the server refuses their request before it reads anything. On the dashboard their **Bank** button is switched off
and says who can open it. Nothing differs on a phone: the admin gets the same page.

### When there is nothing to do

"Nothing needs you." is the good answer. If the household is on a dry run (the mode in Settings), the lists come from the
last **live** run, because a dry run writes nothing and so can't say what was missed; a line on the page says so. A failed
pull says "The latest bank pull failed." (or "The bank connection needs a new login.") and, under it, the reason the run saved
("Why: SimpleFIN answered with an error (HTTP 503)."): the app's own sentence, never what the bank said (a bank login to renew is named by its connection's name). A run that worked can carry a **Note** the same way, when another bank login needs signing in to.

## What is on it

In reading order:

1. **Pull now and the last run.** **Pull now** runs a bank pull straight away instead of waiting for the hourly one
   ([Pull now](./hourly-jobs#pull-now)). Under it, the newest run: when (on the household's clock), live or dry run, whether
   it worked and its balance check ("The bank is $12.50 lower than the record."), with every count behind **All the counts**,
   and the Settings mode in plain words (live, dry run or off). A dry run that worked is a **warning** (it wrote nothing). A
   run that failed says "The latest bank pull failed." (or "The bank connection needs a new login.") with the saved reason
   under it, in the last run and in the history ("Why: SimpleFIN answered with an error (HTTP 503)."): the app's own
   sentence, never what the bank said. A run that worked shows
   "Note: …" there when another bank login needs signing in to.
2. **Needs you.** The entries that have a button, from the lists in [MR-103](./money-rules): Didn't post and Drop this?. Each
   item shows what it is for, the day, the amount (money in has a plus), why it is here in words, how long it has waited, and who
   added it (a name with an avatar) when a person did. "N items need you." counts only these, so "Nothing needs you." is
   reachable. In dry-run mode a line says the lists come from the last live run.
   - **Didn't post:** Still coming, Skip this one, Ended.
   - **Drop this?:** one button that asks first: "Yes, drop it" or "No, keep it".
   - Each button's name includes the item, e.g. "Still coming: Thing's manicure, Mon, Nov 23". Nothing is deleted: Skip, Ended and
     Drop archive.
3. **Accounts.** A tile for every account SimpleFIN has returned: its name and last four, the balance, how it is doing
   ("Up to date", "Stopped updating", "Bank problem" when balances still come under an error, or "Needs a new login") and when the balance is from. A fine account is not called up
   to date when that can't be known: "Not checked" after a failed pull, "Not updating" with bank pulls off, "No balance yet" before the bank sends one, and "Connected" when the bank gives no date. An account typed by hand is never listed. Only checking is reconciled.
4. **Accounts in trouble.** Only when there is one. Each says what happened and what to do, with a link to SimpleFIN Bridge
   (signing a bank in again happens there, not in this app).
5. **For your information.** Not at bank and Amount differs have no button, so they are listed in their own card, never counted
   in "Needs you". Amount differs shows the bank's amount and what it was. Every entry's age reads the same way everywhere:
   "Dated today.", "Dated 3 days ago." or "Dated in 3 days.".
6. **History** (folded). The newest 25 runs, dry runs marked "Dry run" in words and a dashed border. A filter (native radio buttons, "Show runs") narrows it: All, Live, Dry runs, Failed runs, each with its count. "Show more" (a native button) adds 25 more runs; the
   status line says "Showing 25 of 60 runs." (of the runs under the filter) and focus stays on the button, which stays on the
   page and says "All runs are shown." when there are no more. The **Bank pulls** table (one line per account per pull, a real
   table with a caption and column and row headers) lists the pulls of the runs shown. The filter starts the list over at 25. The
   last run and the lists of entries never change with the filter.

The Worker sends every run and pull; nothing is cut off on the server. The page words only the runs it shows, so a history of
thousands of runs stays quick (core's view model sorts and counts them, and words 25).

7. **Undo the last reconcile** (folded). See [below](#undo-the-last-reconcile).
8. **Activity** (folded). A read-only list of recent changes, in words (who, what, when). See [below](#activity-who-changed-what).

## Undo the last reconcile

Reconcile writes on its own every hour: it adds the bank's new lines and fixes the amounts and days of the ones you typed in.
If a run got something wrong, **Undo the last reconcile** takes back what that run wrote (MR-370).

- **Which run.** The newest live run that added or changed at least one line. Quiet runs, dry runs and failed runs wrote nothing, so
  they are skipped over. It is **once**: after an undo the card says `Undone <when>: ...` and the run in History says `Undone <when>.`.
  There is no undo of an undo, and an older run is never offered.
- **Never a bare click.** The button asks first ("Undo the last reconcile?") and lists, in words, what it will do and what it will leave
  alone; "Yes, undo it" is a separate button from "No, keep it". The card's own status box says "Undoing…" and then the answer.
- **Only what nobody touched.** A line is taken back only if nothing has changed it since the run. A line you edited, unlocked, or that a
  later run changed is **left alone and counted** ("1 line was edited since, so it was left alone"); one that was removed since is
  counted as already removed. A day being locked is not a reason to leave a line by itself: reconcile locks the lines it adds.
- **What taking back means.** A line the run **added** is archived (it stays in the record, hidden from your lists). A line it **changed**
  goes back the way it was (its roll-forward state too, unless a later run has rewritten it). A run that only moved a line's roll-forward
  state is not recorded and is not undone. Bank balances are facts from the bank and don't change, so a day can show a gap until the lines are put back.
- **Not added again.** The bank lines of the lines an undo archived are remembered, and later pulls never create a new entry for them,
  so the next hourly pull doesn't add them straight back. They are still matched, so fixing an alias (the usual reason to undo) lets
  such a line confirm its planned entry. If you want one back, add it by hand in the Ledger. **A line the run only changed is not held
  back:** if the bank still shows it the same way, the next pull changes it again, as a new run you can undo in turn, so for changed
  lines Undo is a pause. The question says both.
- **The question is about one run.** The press carries that run's id. If a pull wrote something after the page was read, the press is
  refused as out of date and nothing is undone; and if a read changes what the question would do while it is open, the question closes
  (with a note, and focus on the card's status) so "Yes" never answers words you didn't read.
- **States.** Nothing to undo (never, a run that left no record, or every line edited since), ready, asking, working, done, partly
  skipped, refused ("That run was already undone." or the page was out of date, with the page reloading) and "Nothing changed" when the
  server couldn't be reached (a retry reuses the press's request id and writes once).
- **Who.** Admin only; a Member's request gets a 403 before anything is read.

## Activity: who changed what

A read-only list at the end, folded behind "Activity: who changed what" and read when opened: the recent audit lines in
plain words, newest first, 25 at a time with **Show more**, and a filter (native radio buttons) by area: Everything, Reconcile, Ledger
lines, Names and rules, Envelopes and plans, Settings and bank, Accounts and people, Other (MR-371). A line says who (a person, or
"Reconcile" or "The app"), what ("changed an alias", "ran and added 1 line and changed 1 line") and when. It holds **no amounts, notes,
or names of merchants or envelopes**, and never the before-and-after text the audit keeps; queued jobs and bookkeeping aren't listed.
Reconcile runs and undos appear in it, and so do changes to aliases and settings.

## What a press says

The "Needs you" card has a status box that is on the page before it has any words, so what a press says is announced:
"Saving…", then the plain-words answer (done, or why it was refused), or "Nothing changed" with the reason when the server
couldn't be reached (a retry of the same press writes once, because it reuses the press's request id). After a press that
worked, focus moves to the status box (the pressed button usually leaves with its row), as it does after Undo and Move money.
If a "Yes, drop it" is refused or can't reach the server and the item is still listed, focus goes back to its "Drop this?"
button; if the item is gone, to the status box. If the list can't be read again after a press, the rows stay with "The list below may be out of date" and Try again.

## Not built yet

- **Not at bank does not link to its entry:** the app has no page for a single entry yet.
- **Matched and added items are counts only:** the server keeps the counts of a run, not each matched line, so there is no
  collapsed list of them.
- The buttons go through the data source. The mock keeps them in memory; the API source calls the Worker's routes.
