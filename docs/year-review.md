# Year in review

"Where did the year's money go?" in one view: the year so far (or a past year), what each envelope took, the stores you
spent most at, what the funds saved, and seven short insights. This page is the core of it (`packages/core`,
`year-review/`): the numbers and the sentences. The screen that draws them comes in a later change.

There is **no AI** in it. Every figure and every sentence is made by plain, tested rules from the household's own entries.
The rules are MR-280 to MR-289 in [Money rules](./money-rules#year-in-review).

## What it covers

- **The period** is the calendar year in the household's time zone: this year from January 1 up to today, or a past
  year whole.
- **History that starts part-way** is said out loud. If the first entry is from March 14, every figure covers "since Mar 14,
  2026" and says so. It never stretches a few months into a "year", and a pace ("a year at this pace") is only shown once
  28 days are covered.
- **No history yet** reads as empty, and each insight says there is nothing to show, never a made-up number.

## What counts

The same as [Insights](./insights): money out, on the day it was spent, up to today. Paychecks and other money in,
transfers and money movements (the trust, savings, family-loan lines, the mortgage set-aside) and money a fund gives back are
not spending. A fund's own spending is. A purchase is counted in the envelopes it was split across, and what no envelope
took is the **No envelope** row. A store is the name the [Aliases](./aliases-page) table gives the bank line.

## The three totals

- **By envelope:** each envelope's total, its share of all spending in whole percent, and how many purchases.
- **Top stores:** the ten biggest, with the total and the number of purchases.
- **What the funds saved:** per fund, what was put in (its starting amount, if it began this period), spent, given back,
  and the net. Money paid back into checking against a fund is shown, but never counted as saved.

## The seven insights

Each is one of three states: **figures**, **needs setting** or **not enough history**, and each has a plain sentence.

| Insight                   | What it says                                                                                                                                             | Needs                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| True hourly cost          | What spending cost in hours of work, in total and for the five biggest envelopes                                                                         | The household's hours a week (1 to 80); paychecks |
| Leak finder               | Purchases under $15.00 at stores you went to 4 or more times, and a year at this pace                                                                    | 28 days for the pace                              |
| Subscriptions over a year | What each running subscription costs in a year, biggest first. It does not say whether you use them                                                      | Subscriptions on the Recurring page               |
| Runway                    | How many weeks the spendable money lasts at the last 13 weeks' average, if income stopped today                                                          | The balances; a week of spending                  |
| Paycheck drift            | Whether paycheck money rose by 3% or more between the first and last half of the whole months, and how much of the raise went to savings and to spending | Four whole months                                 |
| Envelope honesty          | A weekly envelope that ran over in 3 or more whole months and 60% of them: "the budget looks too small, not you", with a typical month                   | Three whole months                                |
| Best and worst weeks      | The three cheapest and costliest weeks side by side: purchases, small purchases and the envelope that differed most                                      | Six whole weeks with spending                     |

The sentences are facts. They do not say why a week cost more.

## Privacy

The figures are the same for both people; what is named is not. Another person's private envelope shows its amount and the
name **Private**, and nothing else about it. A purchase the viewer may not read (someone else ticked it Private, or it is in
another person's private envelope) is counted in the totals and never named: it adds to a "private" total instead of a
store row, and the leak finder counts small private purchases without a store.

## Limits

- Weeks follow the envelope weeks: Tuesday to Monday (Monday to Sunday before Nov 24, 2026). A week belongs to the month it
  starts in, and only weeks wholly inside the period and the history are used.
- The runway can look back before the year starts, so a caller gives it the 13 weeks before January 1.
- A fund counts a starting amount as "put in" in the period the fund began; a fund from last year has nothing put in this
  year.
- It reads no clock and no database: the Worker or a test passes in the moment, the time zone, the entries and the settings.

See also [Insights widgets](./insights) and [Money rules](./money-rules#year-in-review).
