# The Recurring items page

The admin's list of **recurring items**: the bills, paychecks and transfers that repeat, and the schedule each one follows. It
is **admin only** (`/recurring`) and fits a phone. It is a row on the Account page (the Manage list), reached from the foot link of the sidebar, on every screen width. Anyone else who
opens it sees "This page is for the admin" and none of the data.

It reads one thing, the Recurring snapshot (`GET /api/recurring/snapshot`), and core's view models word it
([MR-124](./money-rules)). The page decides nothing: the words, the checks, the plan and the preview all come from core, and
the days come from the schedule engine.

## In plain words

The forecast does not guess what is coming: it places each recurring item on the days its schedule says. A paycheck every other
Friday, the electric bill on the 20th, the insurance on the last day of the month. This page is where the admin keeps that list.

Nothing here moves money or rewrites entries that already exist. **Entries already placed stay where they are**, and the page
says how many an item has before a change or a removal.

A recurring item has no owner field. On the Ledger its Planned row shows the usual owner of the **alias its name fits** (the
Aliases page's "usual owner"; MR-186), and nobody when no alias fits. A bank line paid on a person's card gives that person to
the entry it pairs with (MR-186).

## What is on it

1. **Two views.** A **View** choice (two native radio buttons, **Upcoming** and **All items**) sits above the list, with one
   **Add an item** button beside it. **Upcoming** is the page's first view: every time an item falls in the next 30 days
   (today included), nearest first, in three groups: **Within a week**, **In 1 to 2 weeks** and **In 2 to 4 weeks**
   ([MR-172](./money-rules)). Each line says the day ("Fri, Dec 4, tomorrow"), the name, the amount (money out negative,
   money in with a plus), the kind and a day that moved off a weekend; a weekly item shows once for each time it falls. Nothing
   falls in that time: it says so and points to All items. **All items** is the list below: one compact row per item. Both
   views carry an **Edit** button on every item, named with the item (and, in Upcoming, the day), so an item is always one press
   from its form. "Today" is the day the data source reports, never the device's clock.
2. **The list (All items).** A count ("7 items.", or "Showing 2 of 7." when Show is narrowed: always against the open items, the same base as the whole list; "Showing 1 of 2 ended items." under Ended) and, when some rows need fixing, "2 need
   fixing." (with a button that shows just those). The counts always cover the whole table, so a filter never hides a problem.
   Above the list one toolbar: **Find an item (by name)** and **Show** (All, Needs fixing, and Ended when something has ended); under it **Show only** narrows to one kind (Fixed bill, Variable bill, Flex spending, Subscription,
   Transfer, Income or Other). When some subscriptions are running one line says what they cost ("2 subscriptions cost about
   $24.24 a month ($290.88 a year)."), and under it "Subscriptions that went up" says which of them rose in the last 12 months, with the old and new
   amount, the rise and its percent and the day it began ([MR-360](./money-rules#subscriptions); read-only, so a price change is still made with Edit); it always covers the whole table. **Show ended items** only appears when there are some; an ended item with a problem is always shown.
   The items are **grouped by type** ([MR-171](./money-rules)): **Money out**, **Money in**, **Transfers** and, apart, **Ended**.
   Each group has a heading, how many items it holds and what they come to in a month ("About $1,290.00 a month out."; a weekly
   item counts 52 weeks over 12 months, every 2 weeks 26, a monthly one 12; an item that starts later is named and not counted, and an item with no more times to come counts 0; a transfers group that goes both ways says what goes out and what comes in, each its own way).
   Inside a group the soonest **next day** comes first, written "Dec 20, in 2 weeks". From 56rem each group is a table (Name,
   Amount, Repeats, Next, Status and the buttons; the Name is the row's header); below it each item is a two-line row: the name,
   then the amount and the next day, with the status in words (Running, Starts Dec 21, Ended Nov 30) and Paycheck / Needs fixing
   as chips. Money out is negative, money in has a plus. A search finds nothing: "No match" (saying whether the words, the kind or both caused it) with **Clear the search**; no items at
   all: what the page is for and one **Add an item** button (no View choice until there is something to show).
3. **Rows that need fixing.** A row says why, in words, under "Needs fixing": an amount of $0.00, a bill that comes in, income
   that goes out, a schedule mistake, an end day before the start day, two items with the same name running at the same time and falling on the same day (that problem also offers **Edit this one** and **End this one** right under it; each button also says the amount and the schedule, so twins can be told apart). The same name on different days is fine: a car payment on each of two paydays is two items, and neither is flagged.
   The table also notes when no paycheck or no mortgage paycheck is open, because the dashboard's verdict and the day lock start
   from them.
4. **The form.** **Add an item** and every **Edit** (in both views) open it: beside the list in a panel from 56rem (focus goes to its
   heading, and Cancel returns to that Edit), over the list on a phone (a **Back to the list** button at the top, the form
   alone under it, and Back or Cancel returns focus to that item's Edit; a weekly item has a line, and an Edit, for each time it falls, and focus goes back to the first of them). Nothing is typed into a row: the row only
   has Edit. An edit starts with a "Saved now"
   fold that lists what the row says now. With two or more mistakes "There is a problem" at the top of the form links to each
   field and takes focus; with one, focus goes to that field. Fields: **Name**, which way the money goes, **Amount**,
   **Kind**, **Paycheck**, **Repeats every** (weeks, months or years) with **How many**, the day of the week or month, **When
   the bank is closed**, **Starts** (or **New rule starts** for an item that is already running) and **Last day (optional)**.
   Each mistake is also written on its own field. The server checks the form again, and a refusal from
   it is written on the fields it names. There is **no Envelope kind**: an envelope's reserve is computed, so nothing is stored
   for it.
5. **What saving does.** Once the form is good, one sentence says what pressing Save will do: "A new item that starts Dec 3,
   2026.", "The item is changed where it is.", or "The old rule ends Dec 9, 2026 and a new rule starts Dec 10, 2026." A "Heads
   up" notice says when entries already placed stay where they are.
6. **When it falls.** Beside the form (under it on a phone), the next five days the typed rule falls on, the way the forecast
   places them: a day moved off a weekend says so. One short summary line is live; the list under it is plain text.
7. **End.** The edit form's **End** button (under "End or remove this item", below the form's own buttons) asks for a last day (not before the item starts). Nothing after that day falls; earlier days keep
   the rule. It does not delete anything. Once it is answered the form closes and the status box says so.
   A row that has a last day also offers **No end** in the same box: it takes the last day away, so a mistaken End can be undone
   without going through Edit. The status says so ("Crypt insurance no longer has a last day."). It is refused (the
   button says why beside it, and presses do nothing) when the row would then fall on a day another item with its name falls on,
   which is the case for the old row of a rule change: end the other one, or change a name, first.
8. **Remove.** The same place's **Remove** asks first ("Yes, remove it" or "No, keep it"). Removing **archives** the item: it leaves
   the list and the forecast, and the row is kept in the history, not deleted.

## A rule change versus an edit in place

A **new amount, schedule, shift or paycheck flag** is a new rule. Saving it **ends the old row the day before** the new rule's
first day and **starts a new row that day**, so earlier days keep the old rule and the history stays true. The new rule's first day
must be after the old row's first day, today or later, and no later than the day after the old row's end.

A **new name, kind or last day** changes the same row where it is. So does any field of an item that has not started yet.

## What a press says

A status box sits above the list before it has any words, so what a press says is announced: "Saved Cobweb dusting.", "Removed
Crypt insurance. It is out of the list and the forecast.", "Nothing changed" with the reason when the server couldn't be reached.
After a save, an End or a removal focus moves to the status box; a refused form puts focus on the first field to fix; a failed
removal puts it back on that row's Remove button. A retry of the same press writes once, because it reuses the press's request
id. If the list can't be read again after a write, the rows stay with "The list may be out of date" and Try again. An item that
changed since the page read it says "That item changed first", and one someone else already removed says so; both read the list
again.

## What a Member sees

Nothing of the data. A member who opens the address sees "This page is for the admin", the page never asks for its data, and the
server refuses their request before it reads anything. The Recurring link is not in their menu.

## What the server does with a write

Every write is **admin only**: a Member is refused (403) before the request is read. The Worker reads the table fresh and runs
core's checks again on its own rows, so the words are the page's words. A refusal comes back as an answer with nothing written.

- **Stale-save refusal.** The page sends what it last saw of the item (its `basis`). If the row is different now, the answer is
  `stale` and nothing is written. The check is made again inside the database write, so a change that lands between the check
  and the write still writes nothing.
- **Archive, never delete.** A removal sets `archived_at`; a rule change ends a row and adds another. No row is deleted.
- **Idempotent.** Each write carries a `requestId`. A repeat of the same request gets the first answer back and writes nothing;
  the same id used for something else (or by someone else) is a 409. A new row's id is made from the request id, so two copies
  of one press can only insert once.
- **Audit.** Each change writes an audit line (who, before, after); the `after` also holds the request id, what was asked and
  the answer. A rule change writes one line for the old row and one for the new row.

**Known limit:** the "same name at the same time" check runs on the rows read a moment before the write, with no database rule
behind it. Two admin tabs saving at the same moment can add the same name twice (the list then marks both as needing a fix).
With one admin this is not worth a rule yet.

**Known limit:** the page has no "this month" strip (paid so far, still to come, left after bills). The snapshot holds no ledger,
so it can't say what has been paid, and a plan's total would read as money left. The monthly totals per group are the plan's, from
the schedules.

| Call                             | What it does                                                                                                         |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `GET /api/recurring/snapshot`    | The page's data: today, and the active rows with how many entries ahead each has.                                    |
| `POST /api/recurring`            | Save: a new item, or the one named by `id` (an edit in place, or a new rule). `saved`, `refused`, `stale` or `gone`. |
| `POST /api/recurring/:id/end`    | Set the last day. `ended`, `refused`, `stale` or `gone`.                                                             |
| `POST /api/recurring/:id/remove` | Archive an item. `removed`, `stale` or `gone`.                                                                       |

## In the demo

The public demo keeps the list in the tab only: what you add, end or remove is in memory, and a reload starts again. The demo's
switches are `?recurring=list|empty|problems|history|kinds|subscriptions` (`history` shows an item whose rule changed once, so an old row has ended
and a new one has begun; `subscriptions` adds made-up subscriptions, one of which went up, for the subscription audit).
