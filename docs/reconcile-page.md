# The Reconcile page

The admin's page for what the bank pulls and reconcile found. It is **admin only** and **desktop width only** (`/reconcile`):
it is in the admin's "Switch page" menu from 56rem up, and a phone shows the "This screen is desktop only" card with links to
the pages that fit a phone. Anyone else who opens it sees "This page is for the admin" and none of the data.

It reads one thing, the Reconcile snapshot (`GET /api/reconcile`), and core's `reconcilePage` turns it into words
([MR-106](./money-rules)). The page decides nothing.

## What is on it

1. **The mode and the last run.** The Settings mode in plain words (live, dry run or off), then the newest run: when
   (on the household's clock), live or dry run, whether it worked, its counts, and its balance check ("The bank is $12.50
   lower than the record."). A dry run that worked is a **warning** (it wrote nothing). A run that failed says only
   "The latest bank pull failed." (or "The bank connection needs a new login."): what the bank said stays on the server.
2. **Needs you.** The four lists from [MR-103](./money-rules): Didn't post, Drop this?, Not at bank and Amount differs. Each item
   shows what it is for, the day, the amount (money in has a plus), why it is here in words, how long it has waited, and who
   added it (a name with an avatar) when a person did.
   - **Didn't post:** Still coming, Skip this one, Ended.
   - **Drop this?:** one button that asks first: "Yes, drop it" or "No, keep it".
   - **Not at bank** and **Amount differs** have no button; Amount differs shows the bank's amount and what it was.
     Each button's name includes the item, e.g. "Still coming: Thing's manicure, Mon, Nov 23". Nothing is deleted: Skip, Ended and
     Drop archive.
3. **History.** Every run, newest first, dry runs marked "Dry run" in words and a dashed border. A filter (native radio buttons)
   narrows it: All, Live, Dry runs, Failed runs, each with its count. It also narrows the **Bank pulls** table (one line per
   account per pull, a real table with a caption and column and row headers). The last run and the needs-you list never change
   with the filter.

## What a press says

The "Needs you" card has a status box that is on the page before it has any words, so what a press says is announced:
"Saving…", then the plain-words answer (done, or why it was refused), or "Nothing changed" with the reason when the server
couldn't be reached (a retry of the same press writes once, because it reuses the press's request id). When the item is gone,
focus moves to the next item's first button, else the one before it, else the status box ("Nothing needs you.").
If the list can't be read again after a press, the rows stay with "The list below may be out of date" and Try again.

## Not built yet

- **Not at bank does not link to its entry:** the app has no page for a single entry yet.
- **Matched and added items are counts only:** the server keeps the counts of a run, not each matched line, so there is no
  collapsed list of them.
- The buttons go through the data source. The mock keeps them in memory; the API source calls the Worker's routes.
