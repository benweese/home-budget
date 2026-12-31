# The dashboard

The page that answers "are we okay for the next three months?" at a glance. It is built for the admin, and the
member can open it too (what changes for them is in [What a Member sees](#what-a-member-sees)). It lives at
`/dashboard` and is in the **Menu** (the sidebar on a wide screen; on a phone the Menu tab at the right of the bottom bar).
There are no links to and from Partner's page: the Menu is the one way between pages.

Everything on it is worked out by the app's money rules (see [Money rules](./money-rules)) from the same snapshot the
other pages read. The page decides nothing: it only shows the answer, in words and an icon, never in colour alone.

## From the top

Under the heading is the [Ask Bob](./bob) box.

1. **An amber notice, only when the numbers may be old.** It says "Numbers may be out of date." and "The numbers below show
   the last ones we have." The tiles are dimmed while it shows.
2. **The "Updated" line.** When the app last read the bank, such as "Updated today, 9:02 AM" or "Not updated yet".
3. **The verdict.** One headline with an icon and a sentence of why.
4. **One status card:** the bank line with the Bank button. While the To do card is shown, the admin's warnings and the
   payment notes are on that list instead of here; hide To do and this card says them.
5. **To do:** one list of what wants attention: bank and Settings problems (the admin's), the [warning flags](./flags), the reminders that are
   due and the payments that need a note (MR-475). Flags and reminders are answered right there. Both roles have it, on by default.
   **At a glance:** one outlined card holding the four tiles (below).
6. **Savings** and **Owed to family** (two outlined cards side by side on a wide screen), then **the balance chart** and
   **Envelopes this week**, each its own outlined card.
7. **Add a charge,** a card that stops at 40rem wide.
8. **Highlights** (both people's pages start with it): a few plain sentences about where the money went. It is one of six
   [Insights widgets](./insights); the other five start off and are added from **Hidden cards**.
9. **Help and Emergency links** at the very end.

On a phone everything runs in one column, and **Owed to family** starts hidden.
The look is the Lynx Ledger's: dark outlined cards with a one-step lighter tile inside At a glance (two by two on a
phone, four across from 56rem). The verdict keeps its coloured bar, its words and its icon.

## The verdict

It counts the days from today on when checking would **end the day below zero** in the 90-day forecast.

| Days below zero | Headline                 | What it means                                                    |
| --------------- | ------------------------ | ---------------------------------------------------------------- |
| None            | **You're okay**          | "Never below zero through" the last day of the forecast.         |
| One or two      | **It's tight**           | It says how many days, the lowest balance and which day.         |
| Three or more   | **Not okay**             | Says the same: how many days, the lowest balance and which day.  |
| Not known       | **Nothing to judge yet** | A question mark, not a verdict. The reason says what is missing. |

Days that dip under the cushion are mentioned next to a good verdict ("It dips under the cushion on 2 days.") but they
do not change it.

**Nothing to judge yet** shows when the bank has never been read, when only dry-run pulls have worked (a dry run reports
but writes nothing, so it does not update the numbers), or when no paycheck is set up so the forecast has only bills in it.
The app would rather say it does not know than say "You're okay" about numbers it cannot back up. A household that is
already overdrawn today keeps its real verdict, whatever its income.

## The bank line

This line reads the last pull the app has on record. The scheduled bank pull that fills it ([Hourly jobs](./hourly-jobs)) is built and tested
against a fake bank, so the times and warnings come from the pulls it records.

"Bank: last good pull today, 9:02 AM" with a check mark means all is well. When something is off it lists what, in
this order, with an alert icon (on the To do card's Bank and Settings rows while that card is shown, with this line pointing to it):

- Bank pulls are off (the reconcile mode in Settings is off).
- Reconcile is in dry-run: it reports but writes nothing.
- The bank connection needs a new login.
- No bank pull has worked yet.
- No bank pull has worked in a number of hours (from 26 hours on).
- The latest bank pull failed.
- A Settings problem, such as the Escrow (the monthly mortgage) not being filled in.

The **Bank** button next to it opens [the Bank page](./reconcile-page), which is where you decide what to do
about entries the bank did not match. The details of why a pull failed stay on the server; the page only says that it did.

## The four tiles

| Tile               | What it shows                                                                                                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Checking today** | Where checking is expected to end today, and under it "In the bank:" the bank's own posted balance. The first is lower when something has not posted yet or an envelope's money is held back. |
| **Scariest day**   | The lowest end-of-day balance in the forecast, and the day it happens.                                                                                                                        |
| **Next payday**    | The day, and what comes in ("+" the amount, and "(2 checks)" when more than one lands that day).                                                                                              |
| **Mortgage**       | Either "Locked until" a day (with a lock icon), or how much is set aside "of" the target, "borrowable".                                                                                       |

The mortgage pot is what has been set aside this month for the mortgage, never the trust account's own balance
(MR-070). The mortgage is **locked** from the month's last mortgage payday until the day before next month's first (MR-072),
and the tile says until when. Outside the lock it shows the pot, its target and "borrowable". If the target (the escrow
amount) isn't in Settings, the tile says so.

## Savings, Owed to family and Envelopes

- **Savings** is the savings account's balance and when the bank last updated it. "Not set up yet" until the account is
  connected. With a **Backup fund target** in Settings (MR-400) the admin's card adds a progress line, "Backup fund: $8,150.00 of
  $10,000.00 (81%). $1,850.00 to go.", with a bar and a status chip (Building or Reached): savings less what the open funds hold,
  against the target. It is the admin's alone, and it moves no money.
- **Owed to family** starts from the family loan debt's balance (Debts page, MR-137), then entries the Money movements table reads as a family loan in or payback add and take off (MR-137). The card says "Owed to &lt;name&gt;" with that debt's name (the Addams household's is "Uncle Fester") and "Owed to family" when no debt is marked as the family loan. While the household owes, it is red with a minus ("−$13,000.00", MR-160). When more has been paid back than was owed it is not a debt: it is green, with no sign, and reads "&lt;name&gt; owes the household" ("Family owes the household" with no name). At exactly zero it is neutral. It starts hidden on a phone.
- **Envelopes this week** is the same set of cards Partner's page shows: what each weekly envelope has left this week. On a phone the cards start closed: a button named "Envelopes this week" shows "Open $X", the total the envelopes still hold back, and opens them. On a wide screen (60rem and up) there is no button and the cards are always shown, in a row. Each card is a dark card with a thin outline; on a phone they stack one per row.

## The balance chart

"Checking balance, next 90 days" is a line chart of the end-of-day balance. It marks:

- the **cushion**, as a line;
- **zero**, as a line, so a dip below it is plain;
- **paydays**, with what comes in (a mortgage paycheck is marked, since it moves the lock);
- **weekends and bank holidays** as shaded bands, because money moves slowly over them.

The chart is never the only way to read it. Above it a sentence gives the first day's balance, the lowest, the highest and
how many days end below zero or under the cushion. **Show the numbers** opens a table of every day with its balance and
notes.

## Add a charge

For writing down something that already happened, without asking "Can I spend this?" first.

1. Type the **Amount** (dollars and cents, like 12.50).
2. Say **What is it?** in a few words.
3. Pick **Which day?** and **Which envelope?**
4. Press **Add charge**.

It does not run the spend check and does not pull anything: it writes what you say. The app still refuses a bad amount, a
day out of range or an envelope that cannot cover it, and says why under "Nothing was added". If the server cannot be
reached it says nothing was added, so you know to try again. After a charge is added the form clears and the numbers on
the page are read again.

## Needs a note

"2 Venmo payments need a note — Morticia can add them on their own page." It is a row on the To do card (on the status card
when To do is hidden). The line only counts the payments still
waiting for a note. The member writes the notes on their own page, so there is nothing for the admin to press here.

## Editing the dashboard

"Edit dashboard" (above the widgets) turns editing on; "Done editing" turns it off. Outside editing the page is plain and
nothing can be dragged by accident. What you can do:

- **Move.** On a wide screen, press a widget to pick it, then drag it by its body to another place, or use **Move left**,
  **Move right**, **Move up** and **Move down** in the edit bar (a step trades places with the nearest widget that way, or
  moves one column when nothing is in the way). Shift with an arrow on a picked widget does the same. A widget that has
  nowhere to go says so ("Savings can't go higher.").
- **Resize.** Drag the corner of a widget, or use the **Width** choice (1 to 3 columns on three columns, 1 to 5 on five) and
  **Shorter** and **Taller** in the edit bar. A widget is never shorter than its words need, and the balance chart is at least
  2 of 3 columns wide (3 of 5). A larger text size makes a widget taller by itself instead of cutting its words off.
- **Hide, right on the card.** While you are editing, every widget has its own **Hide** button (on its top right corner on a
  wide screen, in its bar on a phone): no need to pick the widget first. It says "Savings hidden. Add it back from Hidden
  cards or press Undo." and offers **Undo** (in the edit bar on a wide screen; on a phone, right where the widget was). Focus moves on to the
  next widget, so a keyboard can go on down the page. The last widget left can't be hidden.
- **Hidden cards.** The list above the grid shows what you hid; **Add** puts one in the first free place for its size.
- **Settings** (At a glance, the balance chart and Last few months): which of the four tiles show (at least one), whether the
  chart covers 30, 60 or 90 days, and how many months Last few months shows (3, 6 or 12; three on a phone and six on a wide
  screen until you change it, saved for each screen on its own, like the chart's days).
- **Back to the usual layout** resets the screen you are editing.

Dragging is only a shortcut: every drag has a button next to it, so nothing needs a drag (WCAG 2.2 SC 2.5.7). The edit bar
sticks to the top of a tall window so its buttons are never far from the widget; every move, resize, hide and add is said
in a status line, and a save that fails puts the layout back, says so and offers **Try again**.

**Two layouts.** A wide screen and a phone each have their own layout for each person (so it is per person **and** per
device), and the page shows the one that fits the screen. "Edit dashboard" edits the one you are looking at and says which
("You are editing the desktop layout"); to change the other, open the page on that kind of screen.

**Three or five columns.** A wide screen is three columns from 56rem and five columns from 90rem (a full-size desktop; the
sidebar takes 15rem of it, so each column is at least 14rem). Larger text counts as a narrower window, and browser zoom shrinks the window in CSS pixels, so
it never makes five cramped columns (a narrow enough window is the phone's one column). The layout you save remembers how many columns
you made it on. Seen on the other number of columns it is drawn by a fixed rule (every card keeps its share of the row, its
row and its height) and **nothing is saved by looking**: your three-column layout from before is still there, and shows
on five columns with the same cards in the same order. Only an edit saves, and it saves what you were looking at. A phone is one column: each widget has its own bar with **Move up**,
**Move down** and **Hide**, and no dragging. The phone starts without Owed to family: Add brings it. See MR-120.

Each edit is saved for that person only (the Member's page keeps its own layouts). A Member never gets a widget that is for
the admin only.

**To do** is a widget (`flags`, both roles): the list, "Nothing to do." when there is none, and an Undo line under it after an answer. The Dashboard link in the sidebar shows how many flags and due reminders there are. It reads on its own, so the page's numbers never wait for it. Details: [Warning flags](./flags).

**The Insights widgets** (Highlights, This month vs last month, Spend by envelope, Top stores, Last few months, Tag totals) are
cards like the others: add, hide, move and size them the same way. Highlights is on from the start for both people; the other
five are under **Hidden cards**. A page with none of them never asks for them. They share one
read, so five on the page are one request. See [Insights](./insights).

**The Net worth card** (`net-worth`, both roles, on from the start) is what you have less what you owe: checking, savings, retirement and
college savings, minus the debts. No house or car. Checking is what has posted by today; the mortgage trust account is not counted.

- **What it counts.** The balances the other pages already hold, whether the bank sends them or you type them. Retirement and college come
  from those pages, debts from **Debts**.
- **Missing and old.** Something with no balance is named ("Not counted, no balance yet"), never counted as nothing. An old balance still
  counts and is named too: more than 4 days for checking and savings, more than 35 for the rest.
- **Over time.** Today, then each month end, with how it moved since a point at least four weeks back (or the first day recorded). Only what
  is known at both ends is compared, so adding an account does not look like getting richer. A debt paid off counts as a gain.
- The trend starts the day this first runs. It cannot look further back, though retirement balances typed for past days fill in from
  that day on.

Money math is core's `netWorthView` (MR-640 to MR-643). Add, hide, move and resize the card like any other.

**The Year in review card** (`year-review`, both roles, off to start with: it waits under **Hidden cards**) is the year in three lines from
the same figures as the [Year in review](./year-review) page: what was spent so far this year, the biggest leak (or, with the hours a week
set, what spending cost in hours of work) and the runway if income stopped. Each line is a sentence from core. It says "not enough history
yet" when nothing is on record, and shows loading and an error with Try again. It reads the review only once it is on the page. It has no
link to the page: open **Year in review** from **Reports**. Add, hide, move and resize it like any card.

**The This week card** (`week-ahead`, both roles, off to start with: it waits under **Hidden cards**) is the week ahead at a glance: the
bills due today and the next six days, day by day, what they add up to, and the lowest balance in those days, said in words when it dips
under the cushion or below zero. It is the same reading Ask Bob and the Discord brief use. A private bill shows its day and amount and
reads "Private bill". It lists six bills and then says how many more there are (the Bill calendar has them all). It reads the
dashboard's own numbers, so it asks for nothing extra.

**For the next widget** (the inbox): a widget is one row in core's widget table
(`packages/core/src/dashboard-widgets.ts`: id, title, who may have it, its least, usual and most columns and rows) and one
view in the web registry (`apps/web/src/pages/dashboard/widgets.tsx`). The grid, the edit bar, saving and the gallery read
those two, so nothing else changes. Details: [ADR 0028](./adr/0028-gridstack-for-the-dashboard-grid).

## What a Member sees

The same page, with the admin's private parts left out. The member cannot get at them even by asking the server.

- **The bank line is short.** "Bank numbers are up to date.", "a little late" or "may be out of date." No mode, no login
  state, no failures, no settings problems.
- **The Bank button is switched off,** with the reason in words (it names the admin, for example "Only Gomez can open the
  Bank page.") instead of being left out.
- **The notice reads "Numbers may be out of date" and asks them to ask the admin,** by name.
- **A line about notes** tells them to add them on their own page.
- **Another person's private envelope reads "Private".** The numbers still add up (the Envelopes page too: the Admin reads a Member's private envelope as "Private" there as well, MR-132). See
  [the data model](./data-model#roles).

## Accessibility

The page follows the [accessibility rules](./accessibility): one `h1`, a named region for each card, no animation, targets of
at least 44px, a text version of the chart and a table for its numbers, and a verdict that is always words plus an icon.
