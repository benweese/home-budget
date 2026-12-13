# Warning flags

The app watches for a few things that are easy to miss and says so in plain words: a charge that is much bigger than usual, a
charge that looks doubled, a subscription that started on its own, a bill that hasn't shown up, and an envelope that is on pace
to run out. Each one is a **flag** with a one-sentence reason ("This is 3.1x the usual at Graveside Grocer: $112.40, where the
usual is $36.67."), how much it matters in words, and **two answers**: **It's fine** and **Remind me in a week**.

One more kind is not worked out at all: a **mark** a person sets by hand on a Lynx Ledger line, "look at this later" (below). It sits in
the same Flags card and the same line disclosure, with the same two answers.

**There is no AI in this.** Every flag is a plain comparison against the household's own history, the same on every run: the same
numbers give the same flags with the same ids. The rules are in `packages/core/src/flags/`, one file each, and the money rules
list is MR-240 to MR-253 ([Money rules](./money-rules#warning-flags)).

## Where they show

- **The dashboard's Flags card** (both people, on by default; it can be moved, resized or hidden like any card). It lists the
  flags highest first: "Check soon", "Worth a look" or "Just so you know" in words (an icon repeats it, colour never carries it
  alone), the title, the reason, the amount and the two answers. With nothing raised it says "Nothing looks off." and when it was checked.
  More than 25 raised shows the highest 25 and "And N more."
- **A Lynx Ledger line.** A flag that is about one charge (bigger than usual, a double charge, a new subscription, a price that went up) also sits
  under that line as "Flag: bigger than usual" (and so on). It is a native disclosure: open it for the reason and the two answers. The
  flags about a bill that is missing or an envelope are on the card only, because no single line is theirs. A line can carry more than one
  (a charge the rules flagged that someone also marked): each has its own disclosure under the line.
- **The Dashboard link in the sidebar** carries a count of the open flags, on every page: "3" drawn, ", 3 flags" ("1 flag") in
  words for a screen reader, nothing at 0, "99+" over 99. It counts what is raised and not answered (the card's flags and the
  "And N more."). The app reads it once after sign-in (a page that reads the flags itself, the dashboard or the Ledger, gives it the
  number instead of a second read) and every answer or Undo on any page moves it. If the flags can't be read there is no badge and
  no error. The badge is a bordered pill (not colour alone), keeps its place at the right edge of the link as the number changes, and
  follows Increase Contrast and forced colours like any badge.
- **The two answers.** **It's fine** hides the flag for good, for both people (MR-245). **Remind me in a week** hides it for 6 days
  and raises it again on the 7th (MR-247), counting from the household's day in the flags read, never the browser's clock. After
  either press the card (or the line) says which, with an **Undo** button right there: "It's fine: Bigger than usual." or
  "Reminded in a week: Bigger than usual. It comes back on Sat, Dec 19." Focus moves to Undo, and after an Undo back to the flag.
  Both are native 44px buttons whose names start with the visible words and add the flag's title, amount and day ("It's fine:
  Bigger than usual, $112.40, Fri, Nov 27"); they wrap, one above the other, on a narrow screen and at the largest text.

## The rules

| Rule                                        | What it looks for                                                                       | Raised when                                                                                                                                                                                                                                                                                                 | Left alone                                                                                                                                                                                                                                               |
| ------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Bigger than usual** (MR-240)              | A charge much larger than that store's usual                                            | 2.5 times the usual (median of the store's earlier charges in the last 90 days, at least 3 of them) or more, and at least $20.00, and from the last 14 days                                                                                                                                                 | A store with fewer than 3 earlier charges; refunds, plans, transfers; payment apps' own words                                                                                                                                                            |
| **Possible double charge** (MR-241)         | The same amount at the same store twice                                                 | Same amount, same store, 0 to 3 days apart, both money out, a charge from the last 14 days                                                                                                                                                                                                                  | A charge under $10.00; a split across envelopes; a recurring item posting on its schedule                                                                                                                                                                |
| **Looks like a new subscription** (MR-242)  | A store charging the same amount every week, month or year that is not a Recurring item | Last 2 or more charges (3 for a weekly one) the same amount a week (6 to 8 days), month (26 to 35) or year (360 to 370) apart; first charge in the record within 60 days; the record reaches back 30 days before it                                                                                         | Under $3.00; a store that is a Recurring item; a run that went quiet; a record too short to call it new                                                                                                                                                  |
| **A subscription's price went up** (MR-252) | A store that charged one amount on a steady cadence, then charges more                  | The first charge at a higher price, from the last 14 days: at least 2 earlier charges at the one old amount (3 for a weekly one) a week (6 to 8 days), month (26 to 35) or year (360 to 370) apart, the new one a gap of the same cadence after, and up by at least $1.00 and at least 5% of the old amount | A price that went down or stayed; the second charge at the new price; a charge a few days after the old one; a day with two charges at the store; a charge Bigger than usual already raised (MR-253); refunds, plans, transfers; payment apps' own words |
| **A bill hasn't shown up** (MR-243)         | A Recurring bill with no charge for its latest day                                      | The day was more than 5 days ago (and not more than 26) and no charge stands for it: none that names it, none at a store with its name, none within 15% of its amount (a transfer or another item's charge never counts)                                                                                    | Paychecks, income, transfers, the old mortgage set-aside, an item the household said varies, an ended or not-yet-started item                                                                                                                            |
| **Envelope may run out** (MR-244)           | A budget envelope heading past its amount                                               | After 3 days of the period, spending carried on in a straight line ends more than 10% over what it holds, or the planned charges are more than what is left                                                                                                                                                 | An envelope already over (its card says so), under $20.00, a fund, a closed one, a period under a week                                                                                                                                                   |

A **seventh** flag is not about money: **A canary token was caught** (MR-246). It is always high, has no amount and is raised by Bob's canary
guard ([Bob](./bob#the-canary-guard)), not by the household's entries: one flag per day on which a model call was stopped, kept for 30 days. An answer ("It's fine" or a reminder) hides what was caught so far: another catch that day is a new flag.
It says how many calls were stopped and the first 3 characters of each different token, never more.

An **eighth** flag is not worked out either: **Marked to look at later** (MR-248 to MR-250), set by a person (see [Look at this later](#look-at-this-later)).

### Severity

| Rule                    | High ("Check soon") | Medium ("Worth a look")          | Low ("Just so you know") |
| ----------------------- | ------------------- | -------------------------------- | ------------------------ |
| Bigger than usual       | 5 times or more     | 3.5 times or more                | below that               |
| Possible double charge  | $100.00 or more     | below that                       | none                     |
| New subscription        | none                | $50.00 or more                   | below that               |
| Price went up           | none                | up $5.00 or more, or 20% or more | below both               |
| Missing bill            | $300.00 or more     | below that                       | none                     |
| Envelope may run out    | more than 25% over  | more than 10% over               | none                     |
| Canary token caught     | always              | none                             | none                     |
| Marked to look at later | none                | always                           | none                     |

### The limits

They are constants in core (`FLAG_LIMITS`, `packages/core/src/flags/types.ts`), not Settings: a new Setting would change every "of N" count
on the Settings editor. Changing a number is a code change with its tests. Flags are looked for in the **last 120 days** of entries
(the longest look-back any rule has is 90 days), and "recent" means the last 14 days.

| Limit                                                                                                  | Value                            |
| ------------------------------------------------------------------------------------------------------ | -------------------------------- |
| A charge counts as recent                                                                              | 14 days                          |
| Bigger than usual: earlier charges needed / look-back / times the usual / minimum charge               | 3 / 90 days / 2.5 / $20.00       |
| Double charge: days apart / minimum charge                                                             | 3 / $10.00                       |
| New subscription: first charge no older than / record must reach back / minimum charge                 | 60 days / 30 days / $3.00        |
| Price went up: old charges needed (weekly) / smallest rise / and at least / medium from a rise of / or | 2 (3) / $1.00 / 5% / $5.00 / 20% |
| Missing bill: grace / look-back / amount tolerance                                                     | 5 days / 21 days more / 15%      |
| Envelope pace: days into the period / smallest envelope / margin                                       | 3 / $20.00 / 10%                 |
| Flags shown at once                                                                                    | 25                               |

## Look at this later

Monarch has a separate "needs review" status; this is the same idea as **one flag in words**, not coloured labels like a budgeting
app's flag colours, and **not a tag** (a [tag](./tags) files money by what it was for; a mark files nothing: it only says "come back to
this").

- **Who and what.** Either person can mark any Ledger line they can see (a plan, a charge, a refund, money in; another person's Private
  line too, which they see as an amount) and take the mark off again. It never changes the line's amount, day, status, envelope, tags,
  Private box or lock, nor any envelope, balance or answer. It is the household's: a mark by one person shows for both.
- **Where you press it.** In the **Edit transaction** form (press the line, as for any edit), under the Private box, a group named
  **Look at this later** holds ONE button: **Mark to look at later**, or **Take the mark off** once it is on. The state is also said
  in words ("Now: marked to look at later." / "Now: not marked."), the button's name adds the line ("Mark to look at later: Graveside
  Grocer"), it has a status line of its own (what happened, or why it didn't), it waits while a press is on its way, and focus stays on it.
  There is no button on the Ledger's list (that would be a tab stop on every line). If the flags can't be read, the group isn't drawn.
- **What it raises.** One flag, always "Worth a look", titled "Marked to look at later", with the chip "Flag: look at this later" under
  the line and the reason "Morticia marked Graveside Grocer to look at later." in the Flags card, with the line's amount and day, and
  the same answers: **It's fine**, **Remind me in a week** and **Undo**. Answering the flag hides the flag, never the mark: the form
  still says "Take the mark off". Taking the mark off removes the flag; marking again is a **new flag**, shown even if the old one was
  answered.
- **Private.** If the line is private to someone else, they see the amount and the day, the marker's name, and "marked this to look at
  later" with no store name. The person it is private to sees it all. A flag's id never holds a name.
- **How it is kept.** Marks are an append-only log (`entry_flag_marks`, migration 0037: no update, delete or replace); the newest row
  for a line says marked or not. A press on a line already that way writes nothing. Each press that writes leaves one audit line (who
  and when, never what the line was). A line that is removed carries no flag while it is gone, and a line older than the 120 days the other
  rules read is still found by its id (only this rule reads it). A mark on a line that is removed doesn't count toward the limit below.
- **The most marks at once: 90.** The flags read at most 90 marked lines (D1 allows 100 values in a statement), so a new mark is refused
  when 90 are on: "That's the most marks at once (90). Take one off first." Nothing is written, the line stays as it was, and the
  status line says so. Taking a mark off is never refused, and a line that is already marked is not a new mark. Two people pressing
  at once on one line write one mark (the second is a repeat), and two new marks at 89 write one (the other is refused): the Worker
  checks both in the write itself.

## The two answers, Undo and privacy

- **An answer is the household's.** Either person answers a flag and it goes for both. It is written as one new row; nothing
  is changed or deleted, and **Undo** is another new row (with no last day) that shows it again, for "It's fine" and "Remind me in a
  week" alike. The newest row for a flag says which, so a "Remind me" followed by an Undo, then an "It's fine", ends hidden for
  good. Every press also leaves one line in the audit log saying who and when and, for a reminder, its last day (never what the
  flag was).
- **A reminder comes back by itself.** "Remind me in a week" sends the last day the flag stays hidden (today plus 6; the route's
  `snoozeUntil`) and the flag is raised again the day after (today plus 7), with nothing written on that day. It is the same flag
  with the same id, so if it is still true it shows again, and if the charge was fixed meanwhile it doesn't. The route takes a
  last day only after today and within a year; the app only ever sends a week. A page left open for days that sends a day the
  server refuses says so, reads the flags again and asks for another try. (A press of "Remind me in a week" also reads today again first, so a page left open overnight still counts the week from today.)
- **A flag keeps its dismissal while it is the same flag.** Its id is made from the rule and what it is about (the charge, the two
  charges of a double charge, an envelope and its week, a bill and its day, a subscription's first charge and its amount), so a new
  unusual charge is a new flag even at the same store. Two things follow: a dismissed flag stays dismissed if its charge is edited
  later (the id names the charge, not the amount), and an envelope dismissed for a week stays dismissed for that week even if it
  gets worse. An id never holds a store's name, so what is private cannot be looked up from it.
- **A guessed or old id does nothing.** The Worker only accepts a dismiss or an Undo for a flag it raises right now; any other id
  answers "That flag isn't raised any more. Nothing was changed." and writes nothing.
- **Private items: the amount shows, the name does not.** If a flag is about a charge someone ticked Private, or a private
  envelope, the other person still sees the flag, the amount and the date, but the store, the envelope and its id are left out of
  what is sent ("This charge is bigger than usual", not which store). The person it is private to sees everything. This is done
  by core before anything leaves the server, and a Worker test searches the Member's answer for the names.

## What it can't do yet

- A **mark** is only for Ledger lines (not an envelope, a bill or a flag the rules raised), has no note of its own, and can't be
  put on past 90 at once (the flags read at most 90). The Edit form has to have the flags read to say which state a line is in; editing a line
  doesn't re-read them until the next visit.
- **Bob, Discord and the morning brief don't read flags** (only the canary guard writes the audit line a flag is made from), so none of them mentions a mark; they compile and behave as before.

- **A reminder is always a week.** The route takes any last day within a year, but the app offers one length. There is no "pick a day".
- A **yearly** subscription can't be seen: the look-back is 120 days, shorter than a year. The rules are written for it and are tested
  with a wider window (a yearly price rise is seen only by a build that reads a longer look-back).
- A **price rise** needs the old price to have been steady and the store's charges to follow one another: a different charge at the store between two old ones breaks the run, and a second rise right after the first isn't flagged until the new price has been charged twice. It is read for a store on the Recurring list too (its listed amount is the one gone stale). The flag's facts (`oldCents`, `chargeCents`, `riseCents`, `every`, `lastOldDate`) and its one entry id are what a "update the recurring amount?" prompt reads; the flag holds no Recurring id, so the prompt matches the store to its item itself, and it exists only while the flag does (last 14 days, not for a charge Bigger than usual).
- A flag **doesn't refresh itself** while a page is open; it reads when the page opens, after Undo, and on a reload. Editing a flagged
  Ledger line does not re-read the flags until the next visit.
- A **custom envelope** that began more than 120 days ago is not judged (the spending before the look-back is not read).
- **Missing bills** count any charge within 15% of the bill's amount, at any store, as the bill (the Recurring name and the bank's
  name often differ); that can hide a late bill when an ordinary charge happens to be close in size.
- **Missing bills** read the Recurring list as it is; an item whose amount varies can be marked so (`varies`) once the Recurring page
  has that choice, and until then a late variable bill can be flagged.
- The public demo plants one flag of each kind on the demo Thursday and does not move them as the date moves, so a reminded flag in
  the demo stays away (its "comes back on" day is a week after the demo Thursday and never arrives).
