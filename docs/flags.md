# Warning flags

The app watches for a few things that are easy to miss and says so in plain words: a charge that is much bigger than usual, a
charge that looks doubled, a subscription that started on its own, a bill that hasn't shown up, and an envelope that is on pace
to run out. Each one is a **flag** with a one-sentence reason ("This is 3.1x the usual at Graveside Grocer: $112.40, where the
usual is $36.67."), how much it matters in words, and **two answers**: **It's fine** and **Remind me in a week**.

**There is no AI in this.** Every flag is a plain comparison against the household's own history, the same on every run: the same
numbers give the same flags with the same ids. The rules are in `packages/core/src/flags/`, one file each, and the money rules
list is MR-240 to MR-247 ([Money rules](./money-rules#warning-flags)).

## Where they show

- **The dashboard's Flags card** (both people, on by default; it can be moved, resized or hidden like any card). It lists the
  flags highest first: "Check soon", "Worth a look" or "Just so you know" in words (an icon repeats it, colour never carries it
  alone), the title, the reason, the amount and the two answers. With nothing raised it says "Nothing looks off." and when it was checked.
  More than 25 raised shows the highest 25 and "And N more."
- **A Lynx Ledger line.** A flag that is about one charge (bigger than usual, a double charge, a new subscription) also sits
  under that line as "Flag: bigger than usual" (and so on). It is a native disclosure: open it for the reason and the two answers. The
  flags about a bill that is missing or an envelope are on the card only, because no single line is theirs.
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

| Rule                                       | What it looks for                                                                       | Raised when                                                                                                                                                                                                              | Left alone                                                                                                                    |
| ------------------------------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| **Bigger than usual** (MR-240)             | A charge much larger than that store's usual                                            | 2.5 times the usual (median of the store's earlier charges in the last 90 days, at least 3 of them) or more, and at least $20.00, and from the last 14 days                                                              | A store with fewer than 3 earlier charges; refunds, plans, transfers; payment apps' own words                                 |
| **Possible double charge** (MR-241)        | The same amount at the same store twice                                                 | Same amount, same store, 0 to 3 days apart, both money out, a charge from the last 14 days                                                                                                                               | A charge under $10.00; a split across envelopes; a recurring item posting on its schedule                                     |
| **Looks like a new subscription** (MR-242) | A store charging the same amount every week, month or year that is not a Recurring item | Last 2 or more charges (3 for a weekly one) the same amount a week (6 to 8 days), month (26 to 35) or year (360 to 370) apart; first charge in the record within 60 days; the record reaches back 30 days before it      | Under $3.00; a store that is a Recurring item; a run that went quiet; a record too short to call it new                       |
| **A bill hasn't shown up** (MR-243)        | A Recurring bill with no charge for its latest day                                      | The day was more than 5 days ago (and not more than 26) and no charge stands for it: none that names it, none at a store with its name, none within 15% of its amount (a transfer or another item's charge never counts) | Paychecks, income, transfers, the old mortgage set-aside, an item the household said varies, an ended or not-yet-started item |
| **Envelope may run out** (MR-244)          | A budget envelope heading past its amount                                               | After 3 days of the period, spending carried on in a straight line ends more than 10% over what it holds, or the planned charges are more than what is left                                                              | An envelope already over (its card says so), under $20.00, a fund, a closed one, a period under a week                        |

A **sixth** flag is not about money: **A canary token was caught** (MR-246). It is always high, has no amount and is raised by Bob's canary
guard ([Bob](./bob#the-canary-guard)), not by the household's entries: one flag per day on which a model call was stopped, kept for 30 days. An answer ("It's fine" or a reminder) hides what was caught so far: another catch that day is a new flag.
It says how many calls were stopped and the first 3 characters of each different token, never more.

### Severity

| Rule                   | High ("Check soon") | Medium ("Worth a look") | Low ("Just so you know") |
| ---------------------- | ------------------- | ----------------------- | ------------------------ |
| Bigger than usual      | 5 times or more     | 3.5 times or more       | below that               |
| Possible double charge | $100.00 or more     | below that              | none                     |
| New subscription       | none                | $50.00 or more          | below that               |
| Missing bill           | $300.00 or more     | below that              | none                     |
| Envelope may run out   | more than 25% over  | more than 10% over      | none                     |
| Canary token caught    | always              | none                    | none                     |

### The limits

They are constants in core (`FLAG_LIMITS`, `packages/core/src/flags/types.ts`), not Settings: a new Setting would change every "of N" count
on the Settings editor. Changing a number is a code change with its tests. Flags are looked for in the **last 120 days** of entries
(the longest look-back any rule has is 90 days), and "recent" means the last 14 days.

| Limit                                                                                    | Value                       |
| ---------------------------------------------------------------------------------------- | --------------------------- |
| A charge counts as recent                                                                | 14 days                     |
| Bigger than usual: earlier charges needed / look-back / times the usual / minimum charge | 3 / 90 days / 2.5 / $20.00  |
| Double charge: days apart / minimum charge                                               | 3 / $10.00                  |
| New subscription: first charge no older than / record must reach back / minimum charge   | 60 days / 30 days / $3.00   |
| Missing bill: grace / look-back / amount tolerance                                       | 5 days / 21 days more / 15% |
| Envelope pace: days into the period / smallest envelope / margin                         | 3 / $20.00 / 10%            |
| Flags shown at once                                                                      | 25                          |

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

- **A reminder is always a week.** The route takes any last day within a year, but the app offers one length. There is no "pick a day".
- A **yearly** subscription can't be seen: the look-back is 120 days, shorter than a year. The rule is written for it and is tested
  with a wider window.
- A flag **doesn't refresh itself** while a page is open; it reads when the page opens, after Undo, and on a reload. Editing a flagged
  Ledger line does not re-read the flags until the next visit.
- A **custom envelope** that began more than 120 days ago is not judged (the spending before the look-back is not read).
- **Missing bills** count any charge within 15% of the bill's amount, at any store, as the bill (the Recurring name and the bank's
  name often differ); that can hide a late bill when an ordinary charge happens to be close in size.
- **Missing bills** read the Recurring list as it is; an item whose amount varies can be marked so (`varies`) once the Recurring page
  has that choice, and until then a late variable bill can be flagged.
- The public demo plants one flag of each kind on the demo Thursday and does not move them as the date moves, so a reminded flag in
  the demo stays away (its "comes back on" day is a week after the demo Thursday and never arrives).
