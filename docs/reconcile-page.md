# The Reconcile page

The admin's page for what the bank pulls and reconcile found. It is **admin only** and fits **every screen** (`/reconcile`):
it is in the admin's Menu on a phone and on a computer, so the admin can check a failed bank pull and press **Pull now** from an iPhone (checked at 402px and 320px, at 200% to 300% text and in high contrast). Anyone else who opens it sees "This page is for the admin" and none of the data. While the app finds out who is using it the page says "Loading…"; if the role can't be read it says so and has its own "Try again" button. On a phone it is one column; from 64rem the history sits beside the last run. **Pull now** is a full-width button on a phone, and its answer (pulled and saved, a dry run, refused, or failed) shows right under it, not further down the page.

It reads one thing, the Reconcile snapshot (`GET /api/reconcile`), and core's `reconcilePage` turns it into words
([MR-106](./money-rules)). The page decides nothing.

## In plain words

This page shows what the last bank pull and reconcile run found: how the bank's list lined up with what the household has
written down. Most of it matches by itself. (The scheduled pull that makes those runs is built and tested against a fake bank; see
[Hourly jobs](./hourly-jobs).) This page is for the few things that don't, and it is the only place the admin has to decide anything.

The **Reconcile** button on the [dashboard](./dashboard) opens it. Nothing here moves money at the bank, and nothing here
deletes anything. **Skip this one**, **Ended** and **Drop this?** archive the entry (it stays in the record, hidden from
the lists), and **Still coming** keeps it waiting.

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

### Amount differs at a store whose amount varies

A grocery chain's total is different every visit, so on the [Aliases page](./aliases-page) the admin can tick **The amount is different every time** for it ([MR-210](./money-rules)). A line under Amount differs at such a store is then tagged **Expected to vary** (a chip with an icon and the words), with how far from usual it is ("$24.00 more than usual.") and what usual is ("Usual at Graveside Grocer: $100.00, the middle of the last 5 amounts (from $80.00 to $110.00)."), when it is no more than 50 per cent above the highest of the store's latest 8 posted amounts. It is still listed under "Amount differs", still shows the bank's amount and what it was, and still has no button or count in "N items need you"; the differences that are not expected are listed first. A difference more than 50 per cent above that highest, a store with fewer than 3 earlier amounts, and money in all read as an ordinary Amount differs. Reconcile itself is unchanged: it still sets the bank's amount.

### What a Member sees

Nothing of the data. The Reconcile page is admin only. A member who opens the address sees "This page is for the admin",
and the server refuses their request before it reads anything. On the dashboard their **Reconcile** button is switched off
and says who can open it. Nothing differs on a phone: the admin gets the same page.

### When there is nothing to do

"Nothing needs you." is the good answer. If the household is on a dry run (the mode in Settings), the lists come from the
last **live** run, because a dry run writes nothing and so can't say what was missed; a line on the page says so. A failed
pull says "The latest bank pull failed." (or "The bank connection needs a new login.") and, under it, the reason the run saved
("Why: SimpleFIN answered with an error (HTTP 503)."): the app's own sentence, never what the bank said.

## What is on it

1. **The mode and the last run.** The Settings mode in plain words (live, dry run or off), then the newest run: when
   (on the household's clock), live or dry run, whether it worked, its counts, and its balance check ("The bank is $12.50
   lower than the record."). A dry run that worked is a **warning** (it wrote nothing). A run that failed says
   "The latest bank pull failed." (or "The bank connection needs a new login.") with the saved reason under it, in the last run and
   in the history ("Why: SimpleFIN answered with an error (HTTP 503)."): the app's own sentence, never what the bank said.
2. **Needs you.** The entries that have a button, from the lists in [MR-103](./money-rules): Didn't post and Drop this?. Each
   item shows what it is for, the day, the amount (money in has a plus), why it is here in words, how long it has waited, and who
   added it (a name with an avatar) when a person did. "N items need you." counts only these, so "Nothing needs you." is
   reachable. In dry-run mode a line says the lists come from the last live run.
   - **Didn't post:** Still coming, Skip this one, Ended.
   - **Drop this?:** one button that asks first: "Yes, drop it" or "No, keep it".
   - Each button's name includes the item, e.g. "Still coming: Thing's manicure, Mon, Nov 23". Nothing is deleted: Skip, Ended and
     Drop archive.
3. **For your information.** Not at bank and Amount differs have no button, so they are listed in their own card, never counted
   in "Needs you". Amount differs shows the bank's amount and what it was. Every entry's age reads the same way everywhere:
   "Dated today.", "Dated 3 days ago." or "Dated in 3 days.".
4. **History.** The newest 25 runs, dry runs marked "Dry run" in words and a dashed border. A filter (native radio buttons, "Show On a phone (under 40rem) the whole history is folded behind one closed button, "History: every run and bank pull", so the last run and Pull now lead the page; one press opens it.
   runs") narrows it: All, Live, Dry runs, Failed runs, each with its count. "Show more" (a native button) adds 25 more runs; the
   status line says "Showing 25 of 60 runs." (of the runs under the filter) and focus stays on the button, which stays on the
   page and says "All runs are shown." when there are no more. The **Bank pulls** table (one line per account per pull, a real
   table with a caption and column and row headers) lists the pulls of the runs shown. The filter starts the list over at 25. The
   last run and the lists of entries never change with the filter.

The Worker sends every run and pull; nothing is cut off on the server. The page words only the runs it shows, so a history of
thousands of runs stays quick (core's view model sorts and counts them, and words 25).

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
